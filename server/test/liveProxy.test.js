import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { attachLiveProxy } from '../src/live_api/liveProxy.js';
import { LIVE_SYSTEM_PROMPT } from '../src/prompts.js';

const PCM_16K = Buffer.alloc(3200).toString('base64'); // 100 ms of 16 kHz PCM16 silence
const PCM_24K = Buffer.alloc(4800).toString('base64'); // 100 ms of 24 kHz PCM16 silence
const JPEG_LOW = '/9j/low';
const JPEG_HI = '/9j/HIGHRES';

/** Fake Gemini Live upstream that records everything the proxy does. */
function createFakeGemini() {
  const fake = { connects: [], sessions: [] };
  fake.createAiClient = (apiKey, apiVersion) => ({
    live: {
      connect: async ({ model, config, callbacks }) => {
        const session = {
          model,
          config,
          apiKey,
          apiVersion,
          callbacks,
          realtime: [],
          toolResponses: [],
          closed: false,
          sendRealtimeInput(x) {
            this.realtime.push(x);
          },
          sendToolResponse(x) {
            this.toolResponses.push(x);
          },
          close() {
            this.closed = true;
          }
        };
        fake.connects.push({ model, config, apiVersion });
        fake.sessions.push(session);
        callbacks.onopen?.();
        return session;
      }
    }
  });
  fake.last = () => fake.sessions[fake.sessions.length - 1];
  return fake;
}

async function withProxy(deps, fn) {
  const server = http.createServer();
  attachLiveProxy(server, deps);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${server.address().port}/api/live`;
  const ws = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    const w = waiters.find((x) => x.pred(m));
    if (w) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(m);
    } else {
      inbox.push(m);
    }
  });
  const next = (pred, ms = 2000) => {
    const found = inbox.find(pred);
    if (found) {
      inbox.splice(inbox.indexOf(found), 1);
      return Promise.resolve(found);
    }
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      waiters.push(w);
      setTimeout(() => reject(new Error('timed out waiting for message')), ms);
    });
  };
  await new Promise((r) => ws.on('open', r));
  const send = (m) => ws.send(JSON.stringify(m));
  try {
    await fn({ ws, send, next, inbox });
  } finally {
    ws.close();
    await new Promise((r) => server.close(r));
  }
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function baseDeps(fake, overrides = {}) {
  return {
    config: { geminiApiKey: 'server-only-key', liveModel: 'gemini-4-live', visionConfidenceThreshold: 0.75 },
    createAiClient: fake.createAiClient,
    knowledgeBase: {
      size: 1,
      async query({ crop, topic }) {
        return { status: 'ok', results: [{ source_title: 'Fixture', text: `${crop}/${topic}` }] };
      }
    },
    classify: async ({ imageBase64 }) =>
      imageBase64.startsWith(JPEG_HI)
        ? { disease_name: 'blast', confidence: 0.9, severity: 'moderate', image_quality: 'good' }
        : { disease_name: 'blast', confidence: 0.3, severity: 'unclear' },
    hiResWaitMs: 1000,
    ...overrides
  };
}

describe('Gemini Live WebSocket proxy (Section 8 check 2: Live API loop)', () => {
  it('connects to gemini-4-live on v1beta with tools, transcription and session resumption', async () => {
    const fake = createFakeGemini();
    await withProxy(baseDeps(fake), async ({ send, next }) => {
      send({ type: 'start', language: 'bn', cropHint: 'rice' });
      await next((m) => m.type === 'status' && m.status === 'live');
      const { model, config, apiVersion } = fake.connects[0];
      assert.equal(model, 'gemini-4-live');
      assert.equal(apiVersion, 'v1beta');
      assert.deepEqual(config.responseModalities, ['AUDIO']);
      assert.ok(config.systemInstruction.startsWith(LIVE_SYSTEM_PROMPT), 'spec prompt embedded verbatim');
      assert.deepEqual(config.outputAudioTranscription, {});
      assert.deepEqual(config.inputAudioTranscription, {});
      assert.deepEqual(config.sessionResumption, {});
      assert.equal(config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Charon', 'male voice');
      assert.match(config.systemInstruction, /Your name is Tamjid/);
      assert.deepEqual(
        config.tools[0].functionDeclarations.map((d) => d.name),
        ['diagnose_crop_disease', 'query_agricultural_knowledge_base']
      );
    });
  });

  it('forwards 16 kHz PCM and <= 1 FPS JPEG, returns 24 kHz audio + transcript, and relays barge-in', async () => {
    const fake = createFakeGemini();
    await withProxy(baseDeps(fake), async ({ send, next }) => {
      send({ type: 'start', language: 'en' });
      await next((m) => m.status === 'live');

      send({ type: 'audio', data: PCM_16K });
      send({ type: 'video', data: JPEG_LOW });
      send({ type: 'video', data: JPEG_LOW }); // second frame inside 1 s is dropped
      await tick();
      const up = fake.last().realtime;
      assert.deepEqual(up[0], { audio: { data: PCM_16K, mimeType: 'audio/pcm;rate=16000' } });
      assert.equal(up.filter((x) => x.video).length, 1);
      assert.equal(up.find((x) => x.video).video.mimeType, 'image/jpeg');

      const cb = fake.last().callbacks;
      cb.onmessage({ serverContent: { outputTranscription: { text: 'Hello farmer' } } });
      cb.onmessage({
        serverContent: { modelTurn: { parts: [{ inlineData: { data: PCM_24K, mimeType: 'audio/pcm;rate=24000' } }] } }
      });
      const transcript = await next((m) => m.type === 'outputTranscript');
      assert.equal(transcript.text, 'Hello farmer');
      const audio = await next((m) => m.type === 'audio');
      assert.equal(audio.mimeType, 'audio/pcm;rate=24000');
      assert.equal(audio.data, PCM_24K);

      // Farmer talks over the model: Gemini's VAD sends interrupted, phone must stop playback.
      cb.onmessage({ serverContent: { interrupted: true } });
      await next((m) => m.type === 'interrupted');
    });
  });

  it('examines 5 leaves on fresh hi-res frames before confirming, then answers with send_tool_response', async () => {
    const fake = createFakeGemini();
    await withProxy(baseDeps(fake), async ({ send, next }) => {
      send({ type: 'start' });
      await next((m) => m.status === 'live');
      for (let leaf = 1; leaf <= 5; leaf++) {
        fake.last().callbacks.onmessage({
          toolCall: { functionCalls: [{ id: `fc${leaf}`, name: 'diagnose_crop_disease', args: { crop_type: 'rice' } }] }
        });
        const req = await next((m) => m.type === 'requestHiRes');
        send({ type: 'hires', requestId: req.requestId, data: `${JPEG_HI}-leaf${leaf}` });
        const done = await next((m) => m.type === 'tool' && m.phase === 'done');
        assert.equal(done.result.leaves_checked, leaf);
        assert.equal(done.result.status, leaf < 5 ? 'need_more_leaves' : 'ok');
      }
      await tick();
      const responses = fake.last().toolResponses.map((r) => r.functionResponses[0]);
      assert.deepEqual(responses.map((r) => r.id), ['fc1', 'fc2', 'fc3', 'fc4', 'fc5']);
      const final = responses[4].response;
      assert.equal(final.confirmed, true);
      assert.equal(final.disease_name, 'blast');
      assert.equal(final.leaves_agreeing, 5);
      assert.equal(final.confidence, 0.9);
      assert.equal(final.verified_treatment.status, 'ok');
      assert.equal(responses[0].response.disease_name, undefined, 'no disease named before confirmation');
    });
  });

  it('falls back to the buffered frame when the phone does not send a hi-res still', async () => {
    const fake = createFakeGemini();
    await withProxy(baseDeps(fake, { hiResWaitMs: 50 }), async ({ send, next }) => {
      send({ type: 'start' });
      await next((m) => m.status === 'live');
      send({ type: 'video', data: JPEG_LOW });
      await tick();
      fake.last().callbacks.onmessage({
        toolCall: { functionCalls: [{ id: 'fc2', name: 'diagnose_crop_disease', args: { crop_type: 'rice' } }] }
      });
      await next((m) => m.type === 'tool' && m.phase === 'done');
      await tick();
      const fr = fake.last().toolResponses[0].functionResponses[0];
      assert.equal(fr.response.status, 'leaf_rejected');
    });
  });

  it('resumes the Gemini session with the latest handle after an upstream drop', async () => {
    const fake = createFakeGemini();
    await withProxy(baseDeps(fake), async ({ send, next }) => {
      send({ type: 'start' });
      await next((m) => m.status === 'live');
      fake.last().callbacks.onmessage({ sessionResumptionUpdate: { resumable: true, newHandle: 'h-123' } });
      const s = await next((m) => m.type === 'session');
      assert.equal(s.handle, 'h-123');

      fake.last().callbacks.onclose({ code: 1006, reason: 'network' });
      await next((m) => m.status === 'reconnecting');
      await next((m) => m.status === 'live', 3000);
      assert.equal(fake.connects.length, 2);
      assert.deepEqual(fake.connects[1].config.sessionResumption, { handle: 'h-123' });
    });
  });

  it('reconnects proactively on GoAway', async () => {
    const fake = createFakeGemini();
    await withProxy(baseDeps(fake), async ({ send, next }) => {
      send({ type: 'start' });
      await next((m) => m.status === 'live');
      const first = fake.last();
      first.callbacks.onmessage({ goAway: { timeLeft: '10s' } });
      assert.equal(first.closed, true);
      first.callbacks.onclose({ code: 1000, reason: 'going away' });
      await next((m) => m.status === 'live', 3000);
      assert.equal(fake.connects.length, 2);
    });
  });

  it('refuses to start without a server-side GEMINI_API_KEY', async () => {
    const fake = createFakeGemini();
    const deps = baseDeps(fake);
    deps.config = { ...deps.config, geminiApiKey: '' };
    await withProxy(deps, async ({ send, next }) => {
      send({ type: 'start' });
      const err = await next((m) => m.type === 'error');
      assert.equal(err.code, 'MISSING_API_KEY');
      assert.equal(fake.connects.length, 0);
    });
  });
});
