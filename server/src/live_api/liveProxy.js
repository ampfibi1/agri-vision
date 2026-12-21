/**
 * Server-to-server Gemini Live WebSocket proxy (Section 4).
 *
 *   phone  <--ws /api/live-->  this server  <--Gemini Live (v1beta)-->  gemini-4-live
 *
 * The phone streams 16 kHz PCM audio and <= 1 FPS JPEG frames. The server holds
 * GEMINI_API_KEY, runs the RAG and vision tools, forwards 24 kHz PCM audio,
 * transcripts and barge-in (`interrupted`) back, and transparently reconnects
 * to Gemini with session resumption when the upstream drops or sends GoAway.
 *
 * Client -> server messages (JSON):
 *   { type: 'start', language, cropHint, resumeHandle? }
 *   { type: 'audio', data }                 base64 PCM16 LE, 16 kHz
 *   { type: 'video', data }                 base64 JPEG, low-res, <= 1 FPS
 *   { type: 'hires', data, requestId? }     base64 JPEG, full-res still for diagnosis
 *   { type: 'text', text }
 *   { type: 'audioStreamEnd' }
 *   { type: 'stop' }
 *
 * Server -> client messages (JSON):
 *   { type: 'status', status: 'connecting'|'live'|'reconnecting'|'closed' }
 *   { type: 'session', handle }              resumption handle (send back on reconnect)
 *   { type: 'audio', data, mimeType }        base64 PCM16 LE, 24 kHz
 *   { type: 'inputTranscript', text }  { type: 'outputTranscript', text }
 *   { type: 'interrupted' }  { type: 'turnComplete' }
 *   { type: 'requestHiRes', requestId }
 *   { type: 'tool', phase: 'start'|'done', name, result? }
 *   { type: 'error', code, message }
 */

import { WebSocketServer } from 'ws';
import { Modality, FunctionResponseScheduling } from '@google/genai';
import { buildLiveSystemInstruction } from '../prompts.js';
import { AGRICULTURAL_TOOLS, createToolRouter } from './tools.js';

const MAX_RECONNECTS = 5;
const MIN_FRAME_INTERVAL_MS = 900; // enforce <= ~1 FPS upstream
const HIRES_WAIT_MS = 3000;
const ALLOWED_AUDIO_RATES = new Set([8000, 16000]);

function safeSend(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/** Short summary of a tool result for the on-screen activity chip. */
function summarizeToolResult(name, result) {
  if (!result) return null;
  if (name === 'diagnose_crop_disease') {
    return {
      status: result.status,
      leaves_checked: result.leaves_checked,
      leaves_needed: result.leaves_needed,
      disease_name: result.disease_name,
      confidence: result.confidence,
      severity: result.severity,
      treatment_status: result.verified_treatment?.status
    };
  }
  return {
    status: result.status,
    sources: (result.results || []).map((r) => r.source_title)
  };
}

export function buildLiveConnectConfig({ language, cropHint, resumeHandle, voiceName = 'Charon' }) {
  return {
    responseModalities: [Modality.AUDIO],
    systemInstruction: buildLiveSystemInstruction({ language, cropHint }),
    tools: AGRICULTURAL_TOOLS,
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
    // Audio+video sessions are short without compression; keep them alive.
    contextWindowCompression: { slidingWindow: {} },
    // Male voice for Tamjid (override with GEMINI_LIVE_VOICE).
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }
  };
}

class LiveProxySession {
  constructor(ws, deps) {
    this.ws = ws;
    this.deps = deps;
    this.upstream = null;
    this.resumeHandle = null;
    this.language = 'bn';
    this.cropHint = '';
    this.closing = false;
    this.reconnects = 0;
    this.lastFrameAt = 0;
    this.latestFrame = null;
    this.latestHiRes = null;
    this.hiResWaiters = new Map();
    this.cancelledCalls = new Set();
    this.requestSeq = 0;

    this.executeFunctionCall = createToolRouter({
      knowledgeBase: deps.knowledgeBase,
      classify: deps.classify,
      threshold: deps.config.visionConfidenceThreshold ?? 0.75,
      examOptions: deps.examOptions,
      getHiResFrame: () => this.getHiResFrame()
    });
  }

  async handleClientMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return safeSend(this.ws, { type: 'error', code: 'BAD_MESSAGE', message: 'Messages must be JSON.' });
    }

    switch (msg.type) {
      case 'start':
        this.language = msg.language === 'en' ? 'en' : 'bn';
        this.cropHint = typeof msg.cropHint === 'string' ? msg.cropHint.slice(0, 80).trim() : '';
        this.resumeHandle = typeof msg.resumeHandle === 'string' && msg.resumeHandle ? msg.resumeHandle : null;
        return this.connectUpstream();
      case 'audio': {
        if (!this.upstream || typeof msg.data !== 'string') return;
        const rate = ALLOWED_AUDIO_RATES.has(Number(msg.rate)) ? Number(msg.rate) : 16000;
        return this.upstream.sendRealtimeInput({ audio: { data: msg.data, mimeType: `audio/pcm;rate=${rate}` } });
      }
      case 'video': {
        if (typeof msg.data !== 'string') return;
        this.latestFrame = { data: msg.data, mimeType: 'image/jpeg' };
        const now = Date.now();
        if (!this.upstream || now - this.lastFrameAt < MIN_FRAME_INTERVAL_MS) return;
        this.lastFrameAt = now;
        return this.upstream.sendRealtimeInput({ video: { data: msg.data, mimeType: 'image/jpeg' } });
      }
      case 'hires': {
        if (typeof msg.data !== 'string') return;
        this.latestHiRes = { data: msg.data, mimeType: 'image/jpeg', at: Date.now() };
        const waiter = this.hiResWaiters.get(msg.requestId);
        if (waiter) {
          this.hiResWaiters.delete(msg.requestId);
          waiter(this.latestHiRes);
        }
        return;
      }
      case 'text':
        if (!this.upstream || typeof msg.text !== 'string' || !msg.text.trim()) return;
        return this.upstream.sendRealtimeInput({ text: msg.text.trim().slice(0, 2000) });
      case 'audioStreamEnd':
        return this.upstream?.sendRealtimeInput({ audioStreamEnd: true });
      case 'stop':
        return this.close();
      default:
        return safeSend(this.ws, { type: 'error', code: 'BAD_MESSAGE', message: `Unknown type ${msg.type}` });
    }
  }

  /** Ask the phone for a full-resolution still; fall back to the buffered frame. */
  getHiResFrame() {
    const requestId = `hr${++this.requestSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.hiResWaiters.delete(requestId);
        resolve(this.latestHiRes || this.latestFrame);
      }, this.deps.hiResWaitMs ?? HIRES_WAIT_MS);
      this.hiResWaiters.set(requestId, (frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
      safeSend(this.ws, { type: 'requestHiRes', requestId });
    });
  }

  async connectUpstream() {
    const { config, createAiClient } = this.deps;
    if (!config.geminiApiKey) {
      safeSend(this.ws, {
        type: 'error',
        code: 'MISSING_API_KEY',
        message: 'GEMINI_API_KEY is not configured on the server.'
      });
      return this.ws.close(1011, 'missing api key');
    }

    safeSend(this.ws, { type: 'status', status: this.reconnects ? 'reconnecting' : 'connecting' });
    const ai = createAiClient(config.geminiApiKey, 'v1beta');
    const gen = (this.generation = (this.generation || 0) + 1);

    try {
      const session = await ai.live.connect({
        model: config.liveModel,
        config: buildLiveConnectConfig({
          language: this.language,
          cropHint: this.cropHint,
          resumeHandle: this.resumeHandle,
          voiceName: config.liveVoice || 'Charon'
        }),
        callbacks: {
          onopen: () => {},
          // Ignore late events from a superseded upstream connection.
          onmessage: (m) => gen === this.generation && this.handleUpstreamMessage(m),
          onerror: (e) => console.error('[live-proxy] upstream error:', e?.message || e),
          onclose: (e) => gen === this.generation && this.handleUpstreamClose(e)
        }
      });
      if (this.closing) {
        session.close();
        return;
      }
      this.upstream = session;
      this.reconnects = 0;
      safeSend(this.ws, { type: 'status', status: 'live' });
    } catch (err) {
      console.error('[live-proxy] connect failed:', err);
      this.scheduleReconnect(err?.message || 'connect failed');
    }
  }

  handleUpstreamClose(ev) {
    this.upstream = null;
    if (this.closing) return;
    this.scheduleReconnect(ev?.reason || `code ${ev?.code}`);
  }

  scheduleReconnect(reason) {
    if (this.closing || this.reconnecting) return;
    if (this.reconnects >= MAX_RECONNECTS) {
      safeSend(this.ws, { type: 'error', code: 'UPSTREAM_CLOSED', message: `Live session ended: ${reason}` });
      return this.close();
    }
    this.reconnects += 1;
    this.reconnecting = true;
    const delay = Math.min(4000, 250 * 2 ** (this.reconnects - 1));
    safeSend(this.ws, { type: 'status', status: 'reconnecting' });
    setTimeout(() => {
      this.reconnecting = false;
      if (!this.closing) void this.connectUpstream();
    }, delay);
  }

  handleUpstreamMessage(msg) {
    if (msg.sessionResumptionUpdate?.resumable && msg.sessionResumptionUpdate.newHandle) {
      this.resumeHandle = msg.sessionResumptionUpdate.newHandle;
      safeSend(this.ws, { type: 'session', handle: this.resumeHandle });
    }

    if (msg.goAway) {
      // Server will drop us soon: reconnect now using the latest handle.
      const old = this.upstream;
      this.upstream = null;
      try {
        old?.close();
      } catch {
        /* ignore */
      }
      return;
    }

    if (msg.toolCall?.functionCalls?.length) {
      void this.runToolCalls(msg.toolCall.functionCalls);
    }
    if (msg.toolCallCancellation?.ids) {
      for (const id of msg.toolCallCancellation.ids) this.cancelledCalls.add(id);
    }

    const content = msg.serverContent;
    if (!content) return;
    if (content.interrupted) safeSend(this.ws, { type: 'interrupted' });
    if (content.inputTranscription?.text) {
      safeSend(this.ws, { type: 'inputTranscript', text: content.inputTranscription.text });
    }
    if (content.outputTranscription?.text) {
      safeSend(this.ws, { type: 'outputTranscript', text: content.outputTranscription.text });
    }
    for (const part of content.modelTurn?.parts || []) {
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/')) {
        safeSend(this.ws, { type: 'audio', data: part.inlineData.data, mimeType: part.inlineData.mimeType });
      }
    }
    if (content.turnComplete) safeSend(this.ws, { type: 'turnComplete' });
  }

  async runToolCalls(functionCalls) {
    const responses = await Promise.all(
      functionCalls.map(async (call) => {
        safeSend(this.ws, { type: 'tool', phase: 'start', name: call.name });
        const res = await this.executeFunctionCall(call);
        safeSend(this.ws, {
          type: 'tool',
          phase: 'done',
          name: call.name,
          result: summarizeToolResult(call.name, res.response)
        });
        return res;
      })
    );
    const live = responses.filter((r) => !this.cancelledCalls.has(r.id));
    if (!live.length || !this.upstream) return;
    this.upstream.sendToolResponse({
      functionResponses: live.map((r) => ({
        id: r.id,
        name: r.name,
        response: r.response,
        scheduling: FunctionResponseScheduling.WHEN_IDLE
      }))
    });
  }

  close() {
    if (this.closing) return;
    this.closing = true;
    for (const resolve of this.hiResWaiters.values()) resolve(this.latestFrame);
    this.hiResWaiters.clear();
    try {
      this.upstream?.close();
    } catch {
      /* ignore */
    }
    this.upstream = null;
    safeSend(this.ws, { type: 'status', status: 'closed' });
    if (this.ws.readyState === this.ws.OPEN) this.ws.close(1000, 'bye');
  }
}

/**
 * Attach the /api/live WebSocket endpoint to an http.Server.
 * @returns {WebSocketServer}
 */
export function attachLiveProxy(server, deps, { path = '/api/live' } = {}) {
  const wss = new WebSocketServer({ server, path, maxPayload: 4 * 1024 * 1024 });
  wss.on('connection', (ws) => {
    const session = new LiveProxySession(ws, deps);
    ws.on('message', (data) => {
      Promise.resolve(session.handleClientMessage(data)).catch((err) => {
        console.error('[live-proxy] message error:', err);
      });
    });
    ws.on('close', () => session.close());
    ws.on('error', () => session.close());
  });
  return wss;
}
