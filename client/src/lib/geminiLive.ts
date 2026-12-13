import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import { arrayBufferToBase64, PcmAudioPlayer } from './audio';
import type { ExhibitionSettings, Language, LiveStatus } from '../types';

const SYSTEM_INSTRUCTION = `You are "Agri-Vision (কৃষি ভিশন)", a warm, practical Bangladeshi agricultural field advisor assisting farmers in real time via live camera video and voice.
- Speak natural, everyday Bangladeshi Bangla (বাংলা) by default. If the farmer speaks English, respond in clear English.
- Keep spoken answers concise (2 to 4 short sentences per turn) so a farmer holding a phone in the field can easily listen and act.
- Inspect the live video frames carefully for leaf spots, yellowing, curling, fungal growth, stem borer damage, or insects.
- If the leaf is blurry or too far, politely ask them in Bangla to bring it closer or show the underside of the leaf.
- Prioritize safe, locally available organic remedies in Bangladesh (নিম তেল, আক্রান্ত পাতা অপসারণ, পানি নিষ্কাশন) and remind them to confirm chemical doses with their Upazila Agriculture Office or Bangladesh Krishi Call Center 16123.`;

export interface LiveSessionCallbacks {
  onStatusChange: (status: LiveStatus, message?: string) => void;
  onFarmerTranscript: (text: string, isFinal: boolean) => void;
  onAssistantTranscript: (text: string, isFinal: boolean) => void;
  onMicLevel: (level: number) => void;
  onAiSpeakingChange: (speaking: boolean) => void;
}

export class GeminiLiveController {
  private session: Session | null = null;
  private player: PcmAudioPlayer;
  private audioCtx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackProcessor: ScriptProcessorNode | null = null;
  private videoTimer: number | null = null;
  private muted = false;
  private farmerBuffer = '';
  private assistantBuffer = '';
  private callbacks: LiveSessionCallbacks;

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
    this.callbacks.onStatusChange('connecting');

    try {
      let apiKey = '';
      let apiVersion: 'v1alpha' | 'v1beta' = 'v1alpha';
      let model = settings.liveModel || 'gemini-4-live';
      let usedTokenEndpoint = false;

      if (settings.directApiKey) {
        apiKey = settings.directApiKey;
        apiVersion = 'v1beta';
      } else {
        const endpoint = `${settings.apiBaseUrl}/api/live-token`;
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language, cropHint, model })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.token) {
          throw new Error(
            data.error ||
              (language === 'bn'
                ? 'সার্ভার থেকে লাইভ সংযোগ টোকেন পাওয়া যায়নি'
                : 'Could not get live session token from server')
          );
        }
        apiKey = data.token;
        apiVersion = data.apiVersion || 'v1alpha';
        model = data.model || model;
        usedTokenEndpoint = true;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { apiVersion }
      });

      const extraHint = [
        language === 'en'
          ? 'Prefer clear English unless the farmer speaks Bangla.'
          : 'Prefer natural Bangladeshi Bangla unless the farmer speaks English.',
        cropHint ? `Crop focus: ${cropHint}.` : ''
      ]
        .filter(Boolean)
        .join(' ');

      const sessionConfig = usedTokenEndpoint
        ? {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {}
          }
        : {
            responseModalities: [Modality.AUDIO],
            systemInstruction: `${SYSTEM_INSTRUCTION}\n${extraHint}`,
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Aoede'
                }
              }
            }
          };

      this.session = await ai.live.connect({
        model,
        config: sessionConfig,
        callbacks: {
          onopen: () => {
            this.callbacks.onStatusChange('live');
          },
          onmessage: (msg: LiveServerMessage) => {
            this.handleServerMessage(msg);
          },
          onerror: (err: ErrorEvent) => {
            console.error('[GeminiLive] socket error:', err);
            this.callbacks.onStatusChange('error', err.message || 'Live connection error');
          },
          onclose: (ev: CloseEvent) => {
            if (ev.code !== 1000 && ev.reason) {
              this.callbacks.onStatusChange('error', ev.reason);
            } else {
              this.callbacks.onStatusChange('idle');
            }
            this.cleanupMedia();
          }
        }
      });

      await this.startAudioCapture(stream);
      this.startVideoFrameLoop(videoElement);

      // Greet softly with visual check prompt
      this.session.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [
              {
                text:
                  language === 'en'
                    ? 'I have turned on my camera to show you my plant. Please greet me briefly and let me know you are ready to listen and inspect.'
                    : 'আমি আমার ফসলের ভিডিও চালু করেছি। সংক্ষেপে শুভেচ্ছা জানিয়ে বলুন যে আপনি গাছটি দেখতে ও আমার কথা শুনতে প্রস্তুত।'
              }
            ]
          }
        ],
        turnComplete: true
      });
    } catch (err) {
      await this.stop();
      const message = err instanceof Error ? err.message : 'Failed to start live session';
      this.callbacks.onStatusChange('error', message);
      throw err;
    }
  }

  private handleServerMessage(msg: LiveServerMessage) {
    const content = msg.serverContent;
    if (!content) return;

    if (content.interrupted) {
      this.player.interrupt();
      if (this.assistantBuffer.trim()) {
        this.callbacks.onAssistantTranscript(this.assistantBuffer.trim(), true);
        this.assistantBuffer = '';
      }
    }

    if (content.inputTranscription?.text) {
      this.farmerBuffer += content.inputTranscription.text;
      this.callbacks.onFarmerTranscript(this.farmerBuffer.trim(), false);
    }

    if (content.outputTranscription?.text) {
      this.assistantBuffer += content.outputTranscription.text;
      this.callbacks.onAssistantTranscript(this.assistantBuffer.trim(), false);
    }

    if (content.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/')) {
          this.player.enqueueBase64Pcm(part.inlineData.data, part.inlineData.mimeType);
        } else if (part.text && !content.outputTranscription?.text) {
          this.assistantBuffer += part.text;
          this.callbacks.onAssistantTranscript(this.assistantBuffer.trim(), false);
        }
      }
    }

    if (content.turnComplete) {
      if (this.farmerBuffer.trim()) {
        this.callbacks.onFarmerTranscript(this.farmerBuffer.trim(), true);
        this.farmerBuffer = '';
      }
      if (this.assistantBuffer.trim()) {
        this.callbacks.onAssistantTranscript(this.assistantBuffer.trim(), true);
        this.assistantBuffer = '';
      }
    }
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
      const node = new AudioWorkletNode(ctx, 'pcm16-capture-processor');
      node.port.onmessage = (event: MessageEvent<{ pcmBuffer: ArrayBuffer; rms: number }>) => {
        if (this.muted || !this.session) {
          this.callbacks.onMicLevel(0);
          return;
        }
        this.callbacks.onMicLevel(Math.min(1, event.data.rms * 5));
        const base64 = arrayBufferToBase64(event.data.pcmBuffer);
        this.session.sendRealtimeInput({
          audio: {
            data: base64,
            mimeType: 'audio/pcm;rate=16000'
          }
        });
      };
      source.connect(node);
      this.workletNode = node;
    } catch {
      // Fallback for older WebViews where AudioWorklet may not be supported
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (ev) => {
        if (this.muted || !this.session) {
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
        const base64 = arrayBufferToBase64(pcm16.buffer);
        this.session.sendRealtimeInput({
          audio: {
            data: base64,
            mimeType: `audio/pcm;rate=${ctx.sampleRate}`
          }
        });
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      this.fallbackProcessor = processor;
    }
  }

  private startVideoFrameLoop(videoElement: HTMLVideoElement) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const sendFrame = () => {
      if (!this.session || !ctx || videoElement.readyState < 2) return;
      const vw = videoElement.videoWidth || 640;
      const vh = videoElement.videoHeight || 480;
      const targetW = 640;
      const targetH = Math.max(240, Math.round((vh / vw) * targetW));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.drawImage(videoElement, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
      const base64 = dataUrl.split(',')[1];
      if (base64) {
        this.session.sendRealtimeInput({
          video: {
            data: base64,
            mimeType: 'image/jpeg'
          }
        });
      }
    };

    this.videoTimer = window.setInterval(sendFrame, 1000);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted && this.session) {
      this.callbacks.onMicLevel(0);
      this.session.sendRealtimeInput({ audioStreamEnd: true });
    }
  }

  sendTextTurn(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !this.session) return;
    this.session.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: trimmed }] }],
      turnComplete: true
    });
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
    this.cleanupMedia();
    if (this.session) {
      try {
        this.session.close();
      } catch {
        // ignore close errors
      }
      this.session = null;
    }
    await this.player.close();
    this.callbacks.onStatusChange('idle');
  }
}
