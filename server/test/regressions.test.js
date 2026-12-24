import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { allowedOrigins, getConfig } from '../src/config.js';
import { parseDiagnosis } from '../src/diagnosis.js';
import { createGenerator } from '../src/generate.js';
import { attachLiveProxy } from '../src/live_api/liveProxy.js';
import { parseDocument } from '../src/rag/chunker.js';
import { createEmbedder } from '../src/rag/embeddings.js';
import { KnowledgeBase, normalizeCrop } from '../src/rag/knowledgeBase.js';
import { classifyWithGemini, diagnoseCropDisease } from '../src/vision_tools/diagnoseCropDisease.js';
import { LeafExamination, isHealthyFinding, normalizeFinding } from '../src/vision_tools/examination.js';

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 5));
  }
};

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const post = (url, body) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });

describe('config', () => {
  it('falls back to 0.75 when the confidence threshold is not a 0..1 number', () => {
    for (const bad of ['abc', '75', '75%', '-1', '0', '']) {
      assert.equal(getConfig({ VISION_CONFIDENCE_THRESHOLD: bad }).visionConfidenceThreshold, 0.75, bad);
    }
    assert.equal(getConfig({ VISION_CONFIDENCE_THRESHOLD: '0.6' }).visionConfidenceThreshold, 0.6);
  });

  it('resolves RAG_INDEX_PATH from the repo root, as .env.example documents it', () => {
    const { ragIndexPath } = getConfig({ RAG_INDEX_PATH: 'server/data/rag/index.json' });
    assert.ok(path.isAbsolute(ragIndexPath));
    assert.equal(ragIndexPath, getConfig({}).ragIndexPath);
  });

  it('parses ALLOWED_ORIGIN', () => {
    assert.equal(allowedOrigins('*'), null);
    assert.deepEqual(allowedOrigins('https://a.bd/, https://localhost'), ['https://a.bd', 'https://localhost']);
  });
});

describe('embeddings', () => {
  const fakeAi = (calls, perContent = true) => ({
    models: {
      embedContent: async (req) => {
        calls.push(req);
        return { embeddings: (perContent ? req.contents : [0]).map((_, i) => ({ values: [i + 1] })) };
      }
    }
  });

  it('gemini-embedding-2: one Content per text, task as a prefix, no taskType', async () => {
    const calls = [];
    const e = createEmbedder(fakeAi(calls), 'gemini-embedding-2');
    assert.equal((await e.embedDocuments([{ text: 'A', title: 'blast' }, 'B'])).length, 2);
    await e.embedQuery('rice blast');
    assert.deepEqual(
      calls[0].contents.map((c) => c.parts[0].text),
      ['title: blast | text: A', 'title: none | text: B']
    );
    assert.equal(calls[0].config, undefined);
    assert.equal(calls[1].contents[0].parts[0].text, 'task: search result | query: rice blast');
  });

  it('gemini-embedding-001 keeps taskType', async () => {
    const calls = [];
    await createEmbedder(fakeAi(calls), 'gemini-embedding-001').embedDocuments(['A']);
    assert.equal(calls[0].config.taskType, 'RETRIEVAL_DOCUMENT');
    assert.equal(calls[0].contents[0].parts[0].text, 'A');
  });

  it('fails loudly when the vector count does not match', async () => {
    const e = createEmbedder(fakeAi([], false), 'gemini-embedding-2');
    await assert.rejects(e.embedDocuments(['A', 'B']), /1 vectors for 2 texts/);
  });
});

describe('knowledge base', () => {
  it('normalises crop names by whole word', () => {
    const cases = {
      'আমন ধান': 'rice', আমন: 'rice', আমের: 'mango', ধানের: 'rice', 'আলু গাছ': 'potato', tomatoes: 'tomato',
      'Rice (ধান - Aman/Boro/Aus)': 'rice', 'sweet potato': 'sweet potato', 'মিষ্টি আলু': 'sweet potato',
      'Chili pepper (মরিচ)': 'chili', licorice: 'licorice', আমড়া: 'আমড়া'.normalize('NFC')
    };
    for (const [input, expected] of Object.entries(cases)) assert.equal(normalizeCrop(input), expected, input);
  });

  it('finds a crop even when 50+ chunks of other crops rank higher', async () => {
    const chunks = Array.from({ length: 80 }, (_, i) => ({
      id: `r${i}`, text: 'blight blight blight', metadata: { crop: 'rice', source_title: 'R' }
    }));
    chunks.push({
      id: 'p', text: `blight ${'filler words here '.repeat(60)}`, metadata: { crop: 'potato', source_title: 'P' }
    });
    const res = await new KnowledgeBase({ chunks }).query({ crop: 'potato', topic: 'blight' });
    assert.equal(res.results[0]?.source_title, 'P');
  });

  it('reads front matter from files saved with a BOM', () => {
    assert.equal(parseDocument('\uFEFF---\r\ncrop: rice\r\n---\r\nbody').metadata.crop, 'rice');
  });
});

describe('leaf examination', () => {
  const run = async (answers, args = []) => {
    const examination = new LeafExamination();
    let i = 0;
    let last;
    for (const answer of answers) {
      last = await diagnoseCropDisease(args[i] || { crop_type: 'rice' }, {
        getImage: async () => ({ data: `img-${i}`, mimeType: 'image/jpeg' }),
        classify: async () => ({ confidence: 0.9, severity: 'healthy', image_quality: 'good', ...answer }),
        knowledgeBase: { query: async () => ({ status: 'ok' }) },
        examination
      });
      i += 1;
    }
    return last;
  };

  it('keeps Bangla vowel signs, so "রোগ" is dropped and names stay whole', () => {
    assert.equal(normalizeFinding('ব্লাস্ট রোগ'), 'ব্লাস্ট');
  });

  it('recognises healthy wordings', () => {
    for (const s of ['healthy', 'Healthy leaf', 'Rice healthy', 'No disease', 'healthy plant']) {
      assert.ok(isHealthyFinding(s, 'rice'), s);
    }
    for (const s of ['unhealthy leaf', 'blast', 'Not healthy', 'unclear']) assert.ok(!isHealthyFinding(s, 'rice'), s);
  });

  it('a healthy plant is reported as healthy, with no treatment lookup', async () => {
    const names = ['Healthy', 'healthy leaf', 'healthy', 'No disease', 'Healthy plant'];
    const r = await run(names.map((disease_name) => ({ disease_name })));
    assert.equal(r.disease_name, 'healthy');
    assert.equal(r.severity, 'healthy');
    assert.equal(r.verified_treatment, undefined);
  });

  it('does not restart when the model words the same crop differently', async () => {
    const args = ['rice', 'paddy', 'ধান', 'Rice plant', 'rice'].map((crop_type) => ({ crop_type }));
    const r = await run(args.map(() => ({ disease_name: 'blast', severity: 'mild' })), args);
    assert.equal(r.status, 'ok');
    assert.equal(r.leaves_checked, 5);
  });

  it('an invalid threshold rejects instead of passing everything', async () => {
    const r = await diagnoseCropDisease({ crop_type: 'rice' }, {
      getImage: async () => ({ data: 'x' }),
      classify: async () => ({ disease_name: 'blast', confidence: 0.1 }),
      threshold: NaN
    });
    assert.equal(r.status, 'low_confidence');
  });
});

describe('REST error handling', () => {
  const good = { conditionBn: 'ব্লাস্ট', summaryBn: 'পাতায় দাগ', severity: 'mild' };
  const app = (generateContent) =>
    createApp({
      config: { geminiApiKey: 'k', allowedOrigin: '*', diagnoseModel: 'gemini-3.8-flash' },
      createAiClient: () => ({ models: { generateContent } }),
      clientDistPath: null
    });
  const image = { imageBase64: 'data:image/jpeg;base64,abcd' };

  it('fills missing lists so the card can always render', () => {
    const d = parseDiagnosis(JSON.stringify({ ...good, severity: 'bad', symptomsBn: ['a', 3, ''], medicines: [{}, { nameEn: 'X' }] }));
    assert.deepEqual(d.symptomsBn, ['a']);
    assert.deepEqual(d.preventionBn, []);
    assert.equal(d.severity, 'unclear');
    assert.equal(d.medicines.length, 1);
    assert.equal(d.medicines[0].nameBn, 'X');
    assert.throws(() => parseDiagnosis('{}'), /incomplete/);
  });

  it('moves to the next model when one is busy or answers with an empty diagnosis', async () => {
    const used = [];
    const generate = async ({ model }) => {
      used.push(model);
      if (used.length === 1) throw Object.assign(new Error('overloaded'), { status: 503 });
      return { text: used.length === 2 ? '{}' : JSON.stringify(good) };
    };
    await withServer(app(generate), async (base) => {
      const res = await post(`${base}/api/diagnose`, image);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).diagnosis.conditionBn, 'ব্লাস্ট');
    });
    assert.equal(used.length, 3);
    assert.ok(!used.includes('gemini-2.0-flash'), 'model was shut down in June 2026');
  });

  it('does not send upstream error details to the phone', async () => {
    const generate = async () => {
      throw Object.assign(new Error('{"project":"secret-project"}'), { status: 429 });
    };
    await withServer(app(generate), async (base) => {
      const res = await post(`${base}/api/ask`, { question: 'কেন?' });
      const text = await res.text();
      assert.equal(res.status, 503);
      assert.equal(JSON.parse(text).code, 'AI_BUSY');
      assert.ok(!text.includes('secret-project'));
    });
  });

  it('answers in JSON for bad JSON, oversized bodies and unknown routes', async () => {
    await withServer(app(async () => ({ text: '' })), async (base) => {
      const bad = await post(`${base}/api/ask`, '{oops');
      assert.equal(bad.status, 400);
      assert.equal((await bad.json()).code, 'INVALID_INPUT');
      const big = await post(`${base}/api/ask`, { question: 'x'.repeat(13 * 1024 * 1024) });
      assert.equal(big.status, 413);
      assert.equal((await big.json()).code, 'IMAGE_TOO_LARGE');
      const missing = await fetch(`${base}/api/nope`);
      assert.equal(missing.status, 404);
      assert.equal((await missing.json()).code, 'NOT_FOUND');
    });
  });
});

describe('model fallback', () => {
  const fakeAi = (used, fail) => ({
    models: {
      generateContent: async ({ model, config }) => {
        used.push(model);
        const err = fail(model, config);
        if (err) throw err;
        return { text: '{"disease_name":"blast","confidence":0.9}' };
      }
    }
  });
  const ask = (generate, ai) => generate({ ai, model: 'main', contents: [], parse: JSON.parse });

  it('moves on when a model times out, then skips it until the cooldown ends', async () => {
    let time = 0;
    const used = [];
    const generate = createGenerator({ cooldownMs: 1000, now: () => time });
    const ai = fakeAi(used, (m) => m === 'main' && new DOMException('timed out', 'TimeoutError'));
    assert.equal((await ask(generate, ai)).modelUsed, 'gemini-3.6-flash');
    await ask(generate, ai);
    assert.deepEqual(used, ['main', 'gemini-3.6-flash', 'gemini-3.6-flash']);
    time = 1001;
    await ask(generate, ai);
    assert.equal(used[3], 'main', 'tried again after the cooldown');
  });

  it('still tries every model when all of them are cooling down', async () => {
    const used = [];
    const generate = createGenerator();
    let down = true;
    const ai = fakeAi(used, () => down && Object.assign(new Error('busy'), { status: 503 }));
    await assert.rejects(ask(generate, ai), /busy/);
    down = false;
    assert.equal((await ask(generate, ai)).modelUsed, 'main');
  });

  it('does not retry a bad request or key on other models', async () => {
    const used = [];
    const ai = fakeAi(used, () => Object.assign(new Error('bad key'), { status: 403 }));
    await assert.rejects(ask(createGenerator(), ai), /bad key/);
    assert.deepEqual(used, ['main']);
  });

  it('the leaf check falls back too, with a time limit on each model', async () => {
    const used = [];
    const ai = fakeAi(used, (m, config) => {
      assert.ok(config.httpOptions.timeout <= 12000);
      return m === 'main' && Object.assign(new Error('busy'), { status: 503 });
    });
    const r = await classifyWithGemini({ ai, model: 'main', imageBase64: 'x' });
    assert.equal(r.disease_name, 'blast');
    assert.equal(r.backend, 'gemini:gemini-3.6-flash');
  });
});

describe('live proxy resilience', () => {
  /** `connect` decides what each attempt does; returns the sessions it opened. */
  async function withProxy({ connect, deps = {}, config = {}, wsOptions, wsAutoPong }, fn) {
    const sessions = [];
    const configs = [];
    const server = http.createServer();
    attachLiveProxy(server, {
      config: { geminiApiKey: 'k', liveModel: 'm', ...config },
      createAiClient: () => ({
        live: {
          connect: async ({ config: c, callbacks }) => {
            configs.push(c);
            await connect?.(configs.length, c);
            const s = {
              callbacks, closed: false, toolResponses: [],
              sendRealtimeInput() {}, sendToolResponse(r) { this.toolResponses.push(r); }, close() { this.closed = true; }
            };
            sessions.push(s);
            return s;
          }
        }
      }),
      knowledgeBase: { query: async () => ({ status: 'ok' }) },
      classify: async () => ({ disease_name: 'blast', confidence: 0.9, image_quality: 'good' }),
      reconnectBaseMs: 1,
      ...deps
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/live`, { autoPong: wsAutoPong ?? true, ...wsOptions });
    const inbox = [];
    let closed = false;
    let refused = false;
    ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
    ws.on('close', () => (closed = true));
    ws.on('error', () => (refused = true));
    try {
      await until(() => ws.readyState !== WebSocket.CONNECTING);
      await fn({
        ws, inbox, sessions, configs,
        send: (m) => ws.send(JSON.stringify(m)),
        isClosed: () => closed, isRefused: () => refused,
        lives: () => inbox.filter((m) => m.status === 'live').length
      });
    } finally {
      ws.terminate();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  }

  it('stops retrying when Gemini keeps closing right after connecting', async () => {
    await withProxy({}, async ({ send, sessions, inbox, isClosed }) => {
      send({ type: 'start' });
      for (let i = 1; i <= 6; i++) {
        await until(() => sessions.length === i && inbox.filter((m) => m.status === 'live').length === i);
        sessions[i - 1].callbacks.onclose({ code: 1011, reason: 'quota' });
      }
      await until(isClosed);
      assert.equal(sessions.length, 6);
      const err = inbox.find((m) => m.type === 'error');
      assert.equal(err.code, 'UPSTREAM_CLOSED');
      assert.ok(!err.message.includes('quota'));
    });
  });

  it('drops an expired resume handle and starts a fresh session', async () => {
    const connect = async (_n, c) => {
      if (c.sessionResumption.handle) throw new Error('handle expired');
    };
    await withProxy({ connect }, async ({ send, configs, lives }) => {
      send({ type: 'start', resumeHandle: 'old' });
      await until(() => lives() === 1);
      assert.deepEqual(configs.map((c) => c.sessionResumption.handle), ['old', 'old', undefined]);
    });
  });

  it('a second start closes the first Gemini session', async () => {
    await withProxy({}, async ({ send, sessions, lives }) => {
      send({ type: 'start' });
      await until(() => lives() === 1);
      send({ type: 'start' });
      await until(() => lives() === 2);
      assert.deepEqual(sessions.map((s) => s.closed), [true, false]);
    });
  });

  it('closes a session that finishes connecting after the farmer hung up', async () => {
    let release;
    const connect = () => new Promise((r) => (release = r));
    await withProxy({ connect }, async ({ ws, send, sessions }) => {
      send({ type: 'start' });
      await until(() => release);
      ws.close();
      await new Promise((r) => setTimeout(r, 50));
      release();
      await until(() => sessions[0]?.closed);
    });
  });

  it('uses the newest picture, not the previous leaf, when no fresh still arrives', async () => {
    const seen = [];
    const deps = {
      hiResWaitMs: 40,
      classify: async ({ imageBase64 }) => (seen.push(imageBase64), { disease_name: 'blast', confidence: 0.9 })
    };
    await withProxy({ deps }, async ({ send, sessions, lives, inbox }) => {
      send({ type: 'start' });
      await until(() => lives() === 1);
      const call = (id) =>
        sessions[0].callbacks.onmessage({
          toolCall: { functionCalls: [{ id, name: 'diagnose_crop_disease', args: { crop_type: 'rice' } }] }
        });
      call('1');
      await until(() => inbox.some((m) => m.type === 'requestHiRes'));
      send({ type: 'hires', requestId: 'hr1', data: 'leaf-1' });
      await until(() => seen.length === 1);
      await new Promise((r) => setTimeout(r, 10));
      send({ type: 'video', data: 'leaf-2-lowres' });
      await new Promise((r) => setTimeout(r, 10));
      call('2');
      await until(() => seen.length === 2);
      assert.deepEqual(seen, ['leaf-1', 'leaf-2-lowres']);
    });
  });

  it('enforces ALLOWED_ORIGIN on the WebSocket', async () => {
    const config = { allowedOrigin: 'https://localhost' };
    await withProxy({ config, wsOptions: { origin: 'https://evil.example' } }, async ({ isRefused }) => {
      await until(isRefused);
    });
    await withProxy({ config, wsOptions: { origin: 'https://localhost' } }, async ({ ws }) => {
      assert.equal(ws.readyState, WebSocket.OPEN);
    });
  });

  it('ends the Gemini session when the phone stops answering pings', async () => {
    await withProxy({ wsAutoPong: false, deps: { heartbeatMs: 60 } }, async ({ send, sessions, isClosed }) => {
      send({ type: 'start' });
      await until(() => sessions.length === 1);
      await until(isClosed);
      await until(() => sessions[0].closed);
    });
  });
});
