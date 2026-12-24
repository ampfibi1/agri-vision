import { arrayBufferToBase64, PcmAudioPlayer } from './audio';
import { toJpegDataUrl } from './image';
import type { ExhibitionSettings, Language, LiveStatus } from '../types';

/**
 * Live voice + camera session through the Agri-Vision server's WebSocket proxy
 * (`/api/live`). The phone never holds a Gemini key: the server talks to
 * gemini-4-live, runs the RAG + vision tools, and streams audio back.
 *
 * Phone -> server: 16 kHz PCM16 audio, <= 1 FPS low-res JPEG, full-res JPEG on request.
 * Server -> phone: 24 kHz PCM16 audio, transcripts, barge-in, tool activity.
 */

export type ToolName = 'diagnose_crop_disease' | 'query_agricultural_knowledge_base' | string;

export interface ToolActivity {
  name: ToolName;
  phase: 'start' | 'done';
  result?: {
    status?: string;
    leaves_checked?: number;
    leaves_needed?: number;
    disease_name?: string;
    confidence?: number;
    severity?: string;
    treatment_status?: string;
    sources?: string[];
  } | null;
}

export interface LiveSessionCallbacks {
  onStatusChange: (status: LiveStatus, message?: string) => void;
  onFarmerTranscript: (text: string, isFinal: boolean) => void;
  onAssistantTranscript: (text: string, isFinal: boolean) => void;
  onMicLevel: (level: number) => void;
  onAiSpeakingChange: (speaking: boolean) => void;
  onToolActivity?: (activity: ToolActivity) => void;
}

type ServerMessage =
  | { type: 'status'; status: 'connecting' | 'live' | 'reconnecting' | 'closed' }
  | { type: 'session'; handle: string }
  | { type: 'audio'; data: string; mimeType: string }
  | { type: 'inputTranscript'; text: string }
  | { type: 'outputTranscript'; text: string }
  | { type: 'interrupted' }
  | { type: 'turnComplete' }
  | { type: 'requestHiRes'; requestId: string }
  | ({ type: 'tool' } & ToolActivity)
  | { type: 'error'; code?: string; message?: string };

const MAX_CLIENT_RECONNECTS = 5;
const LOW_RES_WIDTH = 640;
const HI_RES_MAX_WIDTH = 1600;

export function liveSocketUrl(apiBaseUrl: string): string {
  const base = apiBaseUrl || window.location.origin;
  const url = new URL('/api/live', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

export class GeminiLiveController {
  private ws: WebSocket | null = null;
  private player: PcmAudioPlayer;
  private audioCtx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackProcessor: ScriptProcessorNode | null = null;
  private videoTimer: number | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private muted = false;
  private farmerBuffer = '';
  private assistantBuffer = '';
  private callbacks: LiveSessionCallbacks;
  private stopped = false;
  private resumeHandle: string | null = null;
  private reconnects = 0;
  private greeted = false;
  private startOpts: { language: Language; cropHint: string; settings: ExhibitionSettings } | null = null;

  constructor(callbacks: LiveSessionCallbacks) {
    this.callbacks = callbacks;
    this.player = new PcmAudioPlayer(callbacks.onAiSpeakingChange);
  }

  async start(opts: {
    stream: MediaStream;
    videoElement: HTMLVideoElement;
    language: Language;
    cropHint: string;
    settings: ExhibitionSettings;
  }) {
    const { stream, videoElement, language, cropHint, settings } = opts;
    this.stopped = false;
    this.greeted = false;
    this.startOpts = { language, cropHint, settings };
    this.videoElement = videoElement;
    this.callbacks.onStatusChange('connecting');

    try {
      await this.openSocket();
      if (!this.stopped) await this.startAudioCapture(stream);
      // The farmer may have ended the session while the above was still opening.
      if (this.stopped) {
        this.cleanupMedia();
        return;
      }
      this.startVideoFrameLoop();
    } catch (err) {
      if (this.stopped) return;
      await this.stop();
      const message = err instanceof Error ? err.message : 'Failed to start live session';
      this.callbacks.onStatusChange('error', message);
      throw err;
    }
  }

  private openSocket(): Promise<void> {
    const { language, cropHint, settings } = this.startOpts!;
    return new Promise((resolve, reject) => {
      let opened = false;
      const ws = new WebSocket(liveSocketUrl(settings.apiBaseUrl));
      this.ws = ws;

      ws.onopen = () => {
        opened = true;
        ws.send(
          JSON.stringify({ type: 'start', language, cropHint, resumeHandle: this.resumeHandle || undefined })
        );
        resolve();
      };
      ws.onmessage = (ev) => {
        try {
          this.handleServerMessage(JSON.parse(String(ev.data)) as ServerMessage);
        } catch (err) {
          console.error('[live] bad server message', err);
        }
      };
      ws.onerror = () => {
        if (!opened) {
          reject(
            new Error(
              language === 'bn'
                ? 'সার্ভারের লাইভ সংযোগ পাওয়া যায়নি'
                : 'Could not reach the live server'
            )
          );
        }
      };
      ws.onclose = (ev) => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.stopped || ev.code === 1000) {
          if (!this.stopped) void this.stop();
          return;
        }
        if (opened) this.scheduleReconnect(ev.reason);
      };
    });
  }

  /** Weak rural networks: reopen the phone<->server socket and resume the Gemini session. */
  private scheduleReconnect(reason?: string) {
    if (this.stopped) return;
    if (this.reconnects >= MAX_CLIENT_RECONNECTS) {
      this.callbacks.onStatusChange('error', reason || 'Live connection lost');
      void this.stop();
      return;
    }
    this.reconnects += 1;
    this.callbacks.onStatusChange('connecting');
    const delay = Math.min(8000, 500 * 2 ** (this.reconnects - 1));
    window.setTimeout(() => {
      if (this.stopped) return;
      this.openSocket().catch(() => this.scheduleReconnect(reason));
    }, delay);
  }

  private send(payload: object) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private flushFarmer() {
    if (this.farmerBuffer.trim()) {
      this.callbacks.onFarmerTranscript(this.farmerBuffer.trim(), true);
      this.farmerBuffer = '';
    }
  }

  private flushAssistant() {
    if (this.assistantBuffer.trim()) {
      this.callbacks.onAssistantTranscript(this.assistantBuffer.trim(), true);
      this.assistantBuffer = '';
    }
  }

  private handleServerMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'status':
        if (msg.status === 'live') {
          this.reconnects = 0;
          this.callbacks.onStatusChange('live');
          if (!this.greeted) {
            this.greeted = true;
            this.sendGreeting();
          }
        } else if (msg.status === 'connecting' || msg.status === 'reconnecting') {
          this.callbacks.onStatusChange('connecting');
        }
        return;
      case 'session':
        this.resumeHandle = msg.handle;
        return;
      case 'audio':
        this.player.enqueueBase64Pcm(msg.data, msg.mimeType);
        return;
      case 'inputTranscript':
        this.farmerBuffer += msg.text;
        this.callbacks.onFarmerTranscript(this.farmerBuffer.trim(), false);
        return;
      case 'outputTranscript':
        this.assistantBuffer += msg.text;
        this.callbacks.onAssistantTranscript(this.assistantBuffer.trim(), false);
        return;
      case 'interrupted':
        // Barge-in: the farmer started talking, stop playback immediately.
        this.player.interrupt();
        // The question goes above the answer that was cut off.
        this.flushFarmer();
        this.flushAssistant();
        return;
      case 'turnComplete':
        this.flushFarmer();
        this.flushAssistant();
        return;
      case 'requestHiRes':
        this.sendHiResFrame(msg.requestId);
        return;
      case 'tool':
        this.callbacks.onToolActivity?.({ name: msg.name, phase: msg.phase, result: msg.result });
        return;
      case 'error':
        if (msg.code === 'BAD_MESSAGE') {
          console.warn('[live] server rejected a message:', msg.message);
          return;
        }
        // Everything else is final: the server has given up, so do not reconnect.
        this.callbacks.onStatusChange('error', msg.message || msg.code || 'Live session error');
        void this.stop();
        return;
    }
  }

  private sendGreeting() {
    const language = this.startOpts?.language || 'bn';
    this.send({
      type: 'text',
      text:
        language === 'en'
          ? 'I have turned on my camera to show you my plant. Please greet me briefly and let me know you are ready to listen and inspect.'
          : 'আমি আমার ফসলের ভিডিও চালু করেছি। সংক্ষেপে শুভেচ্ছা জানিয়ে বলুন যে আপনি গাছটি দেখতে ও আমার কথা শুনতে প্রস্তুত।'
    });
  }

  private captureJpeg(maxWidth: number, quality: number): string | null {
    if (!this.videoElement) return null;
    return toJpegDataUrl(this.videoElement, maxWidth, quality)?.split(',')[1] || null;
  }

  /** Full-resolution still for the server-side disease classifier. */
  private sendHiResFrame(requestId: string) {
    const data = this.captureJpeg(HI_RES_MAX_WIDTH, 0.9);
    if (data) this.send({ type: 'hires', requestId, data });
  }

  private async startAudioCapture(stream: MediaStream) {
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    const audioStream = new MediaStream(audioTracks);
    const ctx = new AudioContext({ sampleRate: 16000 });
    this.audioCtx = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(audioStream);
    this.micSource = source;

    try {
      await ctx.audioWorklet.addModule('/audio-worklet-processor.js');
      if (this.stopped) return;
      const node = new AudioWorkletNode(ctx, 'pcm16-capture-processor');
      node.port.onmessage = (event: MessageEvent<{ pcmBuffer: ArrayBuffer; rms: number }>) => {
        if (this.muted || !this.ws) {
          this.callbacks.onMicLevel(0);
          return;
        }
        this.callbacks.onMicLevel(Math.min(1, event.data.rms * 5));
        this.send({ type: 'audio', data: arrayBufferToBase64(event.data.pcmBuffer), rate: 16000 });
      };
      source.connect(node);
      this.workletNode = node;
    } catch {
      if (this.stopped) return;
      // Fallback for older WebViews where AudioWorklet may not be supported
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (ev) => {
        if (this.muted || !this.ws) {
          this.callbacks.onMicLevel(0);
          return;
        }
        const channel = ev.inputBuffer.getChannelData(0);
        const pcm16 = new Int16Array(channel.length);
        let sumSq = 0;
        for (let i = 0; i < channel.length; i++) {
          const clamped = Math.max(-1, Math.min(1, channel[i]));
          sumSq += clamped * clamped;
          pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        }
        this.callbacks.onMicLevel(Math.min(1, Math.sqrt(sumSq / channel.length) * 5));
        this.send({ type: 'audio', data: arrayBufferToBase64(pcm16.buffer), rate: ctx.sampleRate });
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      this.fallbackProcessor = processor;
    }
  }

  private startVideoFrameLoop() {
    const sendFrame = () => {
      const data = this.captureJpeg(LOW_RES_WIDTH, 0.65);
      if (data) this.send({ type: 'video', data });
    };
    this.videoTimer = window.setInterval(sendFrame, 1000);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.callbacks.onMicLevel(0);
      this.send({ type: 'audioStreamEnd' });
    }
  }

  sendTextTurn(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.send({ type: 'text', text: trimmed });
  }

  private cleanupMedia() {
    if (this.videoTimer !== null) {
      window.clearInterval(this.videoTimer);
      this.videoTimer = null;
    }
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.fallbackProcessor) {
      this.fallbackProcessor.disconnect();
      this.fallbackProcessor = null;
    }
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.callbacks.onMicLevel(0);
    this.player.interrupt();
  }

  async stop() {
    this.stopped = true;
    this.cleanupMedia();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
        ws.close(1000);
      } catch {
        // ignore close errors
      }
    }
    this.resumeHandle = null;
    await this.player.close();
    this.callbacks.onStatusChange('idle');
  }
}
