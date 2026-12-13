import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileText,
  History,
  ImagePlus,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Send,
  Settings,
  Trash2,
  Video
} from 'lucide-react';
import { DiagnosisCard } from './components/DiagnosisCard';
import { SettingsModal } from './components/SettingsModal';
import { speakText, stopSpeaking } from './lib/audio';
import { askAgriQuestion, checkServerHealth, diagnosePlantSnapshot } from './lib/diagnoseApi';
import { GeminiLiveController } from './lib/geminiLive';
import { BANGLADESH_CROPS, COPY, getSeverityMeta } from './lib/i18n';
import {
  clearHistory,
  loadHistory,
  loadSettings,
  resetSettings,
  saveScanRecord,
  saveSettings
} from './lib/storage';
import type {
  ChatTurn,
  CropDiagnosis,
  ExhibitionSettings,
  Language,
  LiveStatus,
  ScanRecord
} from './types';

type ActiveTab = 'diagnosis' | 'chat' | 'history';

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [language, setLanguage] = useState<Language>('bn');
  const [selectedCropId, setSelectedCropId] = useState<string>('all');
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('idle');
  const [statusError, setStatusError] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [aiSpeaking, setAiSpeaking] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('diagnosis');
  const [diagnosing, setDiagnosing] = useState(false);
  const [latestDiagnosis, setLatestDiagnosis] = useState<CropDiagnosis | null>(null);
  const [latestPreview, setLatestPreview] = useState<string>('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draftFarmerText, setDraftFarmerText] = useState('');
  const [draftAssistantText, setDraftAssistantText] = useState('');
  const [history, setHistory] = useState<ScanRecord[]>(() => loadHistory());

  const [questionInput, setQuestionInput] = useState('');
  const [askingText, setAskingText] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<ExhibitionSettings>(() => loadSettings());
  const [serverHint, setServerHint] = useState<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const liveCtrlRef = useRef<GeminiLiveController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const t = COPY[language];
  const selectedCrop = BANGLADESH_CROPS.find((c) => c.id === selectedCropId) || BANGLADESH_CROPS[0];

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    let active = true;
    checkServerHealth(settings).then((res) => {
      if (!active) return;
      if (!res.reachable && !settings.directApiKey) {
        setServerHint(
          language === 'bn'
            ? 'ব্যাকএন্ড সার্ভারের সাথে সংযোগ পাওয়া যায়নি। সেটিংস থেকে সার্ভার বা কী যাচাই করুন'
            : 'Backend server unreachable. Check server URL or demo key in Settings'
        );
      } else if (res.reachable && !res.geminiConfigured) {
        setServerHint(
          language === 'bn'
            ? 'সার্ভারে GEMINI_API_KEY সেট করা নেই (.env বা সেটিংস দেখুন)'
            : 'GEMINI_API_KEY is not configured on the server yet'
        );
      } else {
        setServerHint('');
      }
    });
    return () => {
      active = false;
    };
  }, [settings, language]);

  useEffect(() => {
    return () => {
      void stopEverything();
    };
  }, []);

  const stopCameraStream = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const stopEverything = async () => {
    stopSpeaking();
    if (liveCtrlRef.current) {
      await liveCtrlRef.current.stop();
      liveCtrlRef.current = null;
    }
    stopCameraStream();
    setLiveStatus('idle');
    setMuted(false);
    setDraftFarmerText('');
    setDraftAssistantText('');
  };

  const openMediaStream = async (preferredFacing: 'environment' | 'user') => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        language === 'bn'
          ? 'এই ব্রাউজার বা ডিভাইসে ক্যামেরা সমর্থিত নয়'
          : 'Camera is not supported on this device or browser'
      );
    }

    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    };

    try {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: preferredFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: audioConstraints
      });
    } catch {
      // Fallback if exact facing mode fails (e.g. desktop webcam)
      return await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: audioConstraints
      });
    }
  };

  const handleStartLive = async () => {
    setStatusError('');
    stopSpeaking();

    try {
      setLiveStatus('connecting');
      const stream = await openMediaStream(facingMode);
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);

      const controller = new GeminiLiveController({
        onStatusChange: (status, message) => {
          setLiveStatus(status);
          if (status === 'error' && message) {
            setStatusError(message);
          }
        },
        onFarmerTranscript: (text, isFinal) => {
          if (isFinal) {
            setDraftFarmerText('');
            setTurns((prev) => [
              ...prev,
              { id: createId(), role: 'farmer', text, timestamp: new Date().toISOString() }
            ]);
          } else {
            setDraftFarmerText(text);
          }
        },
        onAssistantTranscript: (text, isFinal) => {
          if (isFinal) {
            setDraftAssistantText('');
            setTurns((prev) => [
              ...prev,
              { id: createId(), role: 'assistant', text, timestamp: new Date().toISOString() }
            ]);
          } else {
            setDraftAssistantText(text);
          }
        },
        onMicLevel: (lvl) => setMicLevel(lvl),
        onAiSpeakingChange: (speaking) => setAiSpeaking(speaking)
      });

      liveCtrlRef.current = controller;
      if (!videoRef.current) {
        throw new Error('Video element not ready');
      }

      await controller.start({
        stream,
        videoElement: videoRef.current,
        language,
        cropHint: selectedCrop.hint,
        settings
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : language === 'bn'
            ? 'ক্যামেরা বা লাইভ সংযোগ চালু করা যায়নি'
            : 'Could not start camera or live connection';
      setStatusError(msg);
      setLiveStatus('error');
      stopCameraStream();
    }
  };

  const handleFlipCamera = async () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    if (!cameraActive) return;

    const wasLive = liveStatus === 'live' || liveStatus === 'connecting';
    await stopEverything();
    if (wasLive) {
      // Restart with flipped camera
      setTimeout(() => {
        void handleStartLive();
      }, 150);
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    liveCtrlRef.current?.setMuted(next);
  };

  const captureCurrentVideoFrame = (): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;
    const canvas = document.createElement('canvas');
    const vw = video.videoWidth || 800;
    const vh = video.videoHeight || 600;
    const targetW = Math.min(960, vw);
    const targetH = Math.round((vh / vw) * targetW);
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', 0.85);
  };

  const runDiagnosisOnImage = async (dataUrl: string) => {
    setDiagnosing(true);
    setStatusError('');
    setLatestPreview(dataUrl);

    try {
      const noteParts = [selectedCrop.hint, questionInput.trim()].filter(Boolean).join('. ');
      const { diagnosis } = await diagnosePlantSnapshot({
        imageDataUrl: dataUrl,
        language,
        note: noteParts,
        settings
      });
      setLatestDiagnosis(diagnosis);
      setActiveTab('diagnosis');

      const updatedHistory = saveScanRecord({
        id: createId(),
        createdAt: new Date().toISOString(),
        thumbnailDataUrl: dataUrl,
        diagnosis
      });
      setHistory(updatedHistory);

      if (liveStatus !== 'live') {
        const spokenSummary =
          language === 'en'
            ? `${diagnosis.cropNameEn}. ${diagnosis.conditionEn}. ${diagnosis.summaryEn}`
            : `${diagnosis.cropNameBn}। ${diagnosis.conditionBn}। ${diagnosis.summaryBn}`;
        speakText(spokenSummary, language);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Diagnosis failed';
      setStatusError(msg);
    } finally {
      setDiagnosing(false);
    }
  };

  const handleSnapDiagnose = async () => {
    const frame = captureCurrentVideoFrame();
    if (!frame) {
      fileInputRef.current?.click();
      return;
    }
    await runDiagnosisOnImage(frame);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxW = 960;
        const scale = img.width > maxW ? maxW / img.width : 1;
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.85);
        void runDiagnosisOnImage(compressed);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSendQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = questionInput.trim();
    if (!text) return;

    setQuestionInput('');
    setTurns((prev) => [
      ...prev,
      { id: createId(), role: 'farmer', text, timestamp: new Date().toISOString() }
    ]);
    setActiveTab('chat');

    if (liveStatus === 'live' && liveCtrlRef.current) {
      liveCtrlRef.current.sendTextTurn(text);
      return;
    }

    setAskingText(true);
    try {
      const snapshot = captureCurrentVideoFrame() || latestPreview || undefined;
      const { answer } = await askAgriQuestion({
        question: text,
        imageDataUrl: snapshot,
        language,
        settings
      });
      setTurns((prev) => [
        ...prev,
        { id: createId(), role: 'assistant', text: answer, timestamp: new Date().toISOString() }
      ]);
      speakText(answer, language);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setAskingText(false);
    }
  };

  const statusBadge = {
    idle: { text: t.statusIdle, dot: 'bg-[#727E6D]' },
    connecting: { text: t.statusConnecting, dot: 'bg-[#B45309]' },
    live: { text: t.statusLive, dot: 'bg-[#1F6B3B]' },
    error: { text: t.statusError, dot: 'bg-[#B91C1C]' }
  }[liveStatus];

  const liveSubtitle = draftAssistantText || draftFarmerText;

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#1A2218]">
      <header className="sticky top-0 z-30 border-b border-[#1A2218]/10 bg-[#F7F6F2]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="" className="h-8 w-8 rounded-lg" />
            <div>
              <h1 className="text-base font-semibold leading-none tracking-tight text-[#1A2218]">
                {t.appName}
              </h1>
              <p className="mt-0.5 hidden text-[11px] text-[#4F5B4B] sm:block">{t.appSubtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#1A2218]/10 bg-white px-2.5 py-1 text-xs font-medium text-[#1A2218]">
              <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
              <span>{statusBadge.text}</span>
            </span>

            <button
              type="button"
              onClick={() => setLanguage((prev) => (prev === 'bn' ? 'en' : 'bn'))}
              className="rounded-lg border border-[#1A2218]/12 bg-white px-2.5 py-1 text-xs font-medium text-[#1A2218] transition-colors hover:bg-[#ECEAE2]"
            >
              {language === 'bn' ? 'EN' : 'বাংলা'}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label={t.settingsTitle}
              className="rounded-lg border border-[#1A2218]/10 bg-white p-1.5 text-[#4F5B4B] transition-colors hover:bg-[#ECEAE2] hover:text-[#1A2218]"
            >
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
        {(statusError || serverHint) && (
          <div className="mb-4 rounded-xl border border-[#B45309]/25 bg-[#B45309]/[0.07] px-4 py-2.5 text-xs text-[#78350F]">
            {statusError || serverHint}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Live Crop Camera Viewfinder & Farmer Controls */}
          <section className="lg:col-span-6">
            <div className="overflow-hidden rounded-2xl border border-[#1A2218]/12 bg-[#141A13] shadow-[0_2px_10px_rgba(26,34,24,0.08)]">
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#141A13]">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`h-full w-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                />

                {!cameraActive && latestPreview && (
                  <img
                    src={latestPreview}
                    alt={t.appName}
                    className="h-full w-full object-cover opacity-80"
                  />
                )}

                {/* Signature Field-Scan Corner Reticles */}
                <div className="pointer-events-none absolute inset-4">
                  <span className="absolute left-0 top-0 h-5 w-5 rounded-tl-md border-l-2 border-t-2 border-white/75" />
                  <span className="absolute right-0 top-0 h-5 w-5 rounded-tr-md border-r-2 border-t-2 border-white/75" />
                  <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-md border-b-2 border-l-2 border-white/75" />
                  <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-md border-b-2 border-r-2 border-white/75" />
                </div>

                {!cameraActive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#141A13]/75 px-6 text-center text-white">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/20 bg-white/10">
                      <Camera className="h-6 w-6 text-white" strokeWidth={1.75} />
                    </div>
                    <h2 className="mt-4 text-lg font-semibold leading-snug">
                      {t.cameraPromptTitle}
                    </h2>
                    <p className="mt-2 max-w-sm text-xs leading-relaxed text-white/80">
                      {t.cameraPromptDesc}
                    </p>
                  </div>
                )}

                {cameraActive && (
                  <div className="absolute right-3 top-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleFlipCamera}
                      aria-label={t.flipCamera}
                      className="rounded-lg border border-white/20 bg-[#141A13]/70 p-2 text-white backdrop-blur-sm transition-colors hover:bg-[#141A13]/90"
                    >
                      <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                )}

                {liveStatus === 'live' && (
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#141A13]/75 px-3 py-2 text-xs text-white backdrop-blur-sm">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-[#4ADE80]" />
                      <span>
                        {aiSpeaking
                          ? t.speakingBadge
                          : muted
                            ? t.micMute
                            : t.listeningBadge}
                      </span>
                    </div>
                    <div className="flex h-4 items-end gap-1" aria-hidden="true">
                      {[0.3, 0.55, 0.85, 0.6, 0.4].map((factor, idx) => {
                        const level = aiSpeaking ? 0.75 : muted ? 0.08 : Math.max(0.12, micLevel);
                        const h = Math.round(4 + 12 * level * factor);
                        return (
                          <span
                            key={idx}
                            style={{ height: `${h}px` }}
                            className="w-1 rounded-full bg-[#4ADE80] transition-[height] duration-75"
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {liveSubtitle && (
                <div className="border-t border-white/10 bg-[#1A2218] px-4 py-2.5 text-sm leading-relaxed text-[#F7F6F2]">
                  {liveSubtitle}
                </div>
              )}
            </div>

            {/* Crop Focus Strip */}
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {BANGLADESH_CROPS.map((crop) => {
                const active = crop.id === selectedCropId;
                return (
                  <button
                    key={crop.id}
                    type="button"
                    onClick={() => setSelectedCropId(crop.id)}
                    className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#1F6B3B] bg-[#1F6B3B] text-white'
                        : 'border-[#1A2218]/12 bg-white text-[#4F5B4B] hover:bg-[#ECEAE2]'
                    }`}
                  >
                    {language === 'en' ? crop.labelEn : crop.labelBn}
                  </button>
                );
              })}
            </div>

            {/* Primary Action Bar */}
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {liveStatus === 'idle' || liveStatus === 'error' ? (
                <>
                  <button
                    type="button"
                    onClick={handleStartLive}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#1F6B3B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#195830]"
                  >
                    <Video className="h-4 w-4" strokeWidth={1.75} />
                    <span>{t.startLive}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={diagnosing}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-[#1A2218]/15 bg-white px-4 text-sm font-medium text-[#1A2218] transition-colors hover:bg-[#ECEAE2] disabled:opacity-60"
                  >
                    <ImagePlus className="h-4 w-4 text-[#1F6B3B]" strokeWidth={1.75} />
                    <span>{diagnosing ? t.diagnosing : t.uploadPhoto}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleSnapDiagnose}
                    disabled={diagnosing}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#1F6B3B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#195830] disabled:opacity-60"
                  >
                    <Camera className="h-4 w-4" strokeWidth={1.75} />
                    <span>{diagnosing ? t.diagnosing : t.snapDiagnose}</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl border border-[#1A2218]/15 bg-white px-3 text-xs font-medium text-[#1A2218] transition-colors hover:bg-[#ECEAE2]"
                    >
                      {muted ? (
                        <>
                          <MicOff className="h-4 w-4 text-[#B91C1C]" strokeWidth={1.75} />
                          <span>{t.micUnmute}</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-4 w-4 text-[#1F6B3B]" strokeWidth={1.75} />
                          <span>{t.micMute}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void stopEverything()}
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl border border-[#B91C1C]/25 bg-[#B91C1C]/[0.06] px-3 text-xs font-medium text-[#991B1B] transition-colors hover:bg-[#B91C1C]/12"
                    >
                      <PhoneOff className="h-4 w-4" strokeWidth={1.75} />
                      <span>{t.stopLive}</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoUpload}
              className="hidden"
            />
          </section>

          {/* Right Column: Field Notebook (Diagnosis Card, Conversation, Saved History) */}
          <section className="lg:col-span-6">
            <div className="flex items-center gap-1 rounded-xl border border-[#1A2218]/10 bg-white p-1">
              {(
                [
                  { id: 'diagnosis', label: t.tabDiagnosis, Icon: FileText },
                  { id: 'chat', label: t.tabChat, Icon: MessageSquare },
                  { id: 'history', label: t.tabHistory, Icon: History }
                ] as const
              ).map(({ id, label, Icon }) => {
                const isActive = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-[#1F6B3B] text-white'
                        : 'text-[#4F5B4B] hover:bg-[#F7F6F2] hover:text-[#1A2218]'
                    }`}
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.75} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3">
              {activeTab === 'diagnosis' && (
                <>
                  {latestDiagnosis ? (
                    <DiagnosisCard
                      diagnosis={latestDiagnosis}
                      language={language}
                      previewImageUrl={latestPreview}
                    />
                  ) : (
                    <div className="rounded-2xl border border-[#1A2218]/10 bg-white p-6 text-center">
                      <p className="text-sm leading-relaxed text-[#4F5B4B]">{t.emptyDiagnosis}</p>
                    </div>
                  )}
                </>
              )}

              {activeTab === 'chat' && (
                <div className="rounded-2xl border border-[#1A2218]/10 bg-white p-4">
                  <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                    {turns.length === 0 && !draftFarmerText && !draftAssistantText && (
                      <p className="py-8 text-center text-sm text-[#4F5B4B]">{t.emptyChat}</p>
                    )}

                    {turns.map((turn) => (
                      <div
                        key={turn.id}
                        className={`flex flex-col ${
                          turn.role === 'farmer' ? 'items-end' : 'items-start'
                        }`}
                      >
                        <span className="mb-1 text-[11px] font-medium text-[#727E6D]">
                          {turn.role === 'farmer' ? t.youLabel : t.aiLabel}
                        </span>
                        <div
                          className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                            turn.role === 'farmer'
                              ? 'bg-[#1F6B3B] text-white'
                              : 'border border-[#1A2218]/10 bg-[#F7F6F2] text-[#1A2218]'
                          }`}
                        >
                          {turn.text}
                        </div>
                      </div>
                    ))}

                    {draftFarmerText && (
                      <div className="flex flex-col items-end">
                        <span className="mb-1 text-[11px] font-medium text-[#727E6D]">
                          {t.youLabel}
                        </span>
                        <div className="max-w-[85%] rounded-xl bg-[#1F6B3B]/80 px-3.5 py-2.5 text-sm text-white">
                          {draftFarmerText}
                        </div>
                      </div>
                    )}

                    {draftAssistantText && (
                      <div className="flex flex-col items-start">
                        <span className="mb-1 text-[11px] font-medium text-[#727E6D]">
                          {t.aiLabel}
                        </span>
                        <div className="max-w-[85%] rounded-xl border border-[#1A2218]/10 bg-[#F7F6F2] px-3.5 py-2.5 text-sm text-[#1A2218]">
                          {draftAssistantText}
                        </div>
                      </div>
                    )}
                  </div>

                  <form onSubmit={handleSendQuestion} className="mt-4 flex items-center gap-2">
                    <input
                      type="text"
                      value={questionInput}
                      onChange={(e) => setQuestionInput(e.target.value)}
                      placeholder={t.askPlaceholder}
                      className="h-11 flex-1 rounded-xl border border-[#1A2218]/15 bg-[#F7F6F2] px-3.5 text-sm text-[#1A2218] outline-none focus:border-[#1F6B3B]"
                    />
                    <button
                      type="submit"
                      disabled={askingText || !questionInput.trim()}
                      aria-label={t.send}
                      className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[#1F6B3B] px-4 text-xs font-medium text-white transition-colors hover:bg-[#195830] disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" strokeWidth={1.75} />
                      <span>{t.send}</span>
                    </button>
                  </form>
                </div>
              )}

              {activeTab === 'history' && (
                <div className="rounded-2xl border border-[#1A2218]/10 bg-white p-4">
                  {history.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#4F5B4B]">{t.emptyHistory}</p>
                  ) : (
                    <>
                      <div className="mb-3 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            clearHistory();
                            setHistory([]);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1A2218]/12 px-2.5 py-1 text-xs font-medium text-[#4F5B4B] hover:bg-[#F7F6F2]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>{t.clearHistory}</span>
                        </button>
                      </div>
                      <ul className="space-y-2.5">
                        {history.map((item) => {
                          const sev = getSeverityMeta(item.diagnosis.severity, language);
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setLatestDiagnosis(item.diagnosis);
                                  setLatestPreview(item.thumbnailDataUrl);
                                  setActiveTab('diagnosis');
                                }}
                                className="flex w-full items-center gap-3 rounded-xl border border-[#1A2218]/10 bg-[#F7F6F2]/70 p-3 text-left transition-colors hover:bg-[#ECEAE2]/70"
                              >
                                <img
                                  src={item.thumbnailDataUrl}
                                  alt={item.diagnosis.cropNameBn}
                                  className="h-12 w-12 shrink-0 rounded-lg object-cover"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-[#1A2218]">
                                    {language === 'en'
                                      ? item.diagnosis.conditionEn
                                      : item.diagnosis.conditionBn}
                                  </p>
                                  <p className="mt-0.5 text-xs text-[#4F5B4B]">
                                    {language === 'en'
                                      ? item.diagnosis.cropNameEn
                                      : item.diagnosis.cropNameBn}{' '}
                                    · {new Date(item.createdAt).toLocaleDateString()}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${sev.badgeClass}`}
                                >
                                  {sev.label}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      <SettingsModal
        open={settingsOpen}
        language={language}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          saveSettings(next);
          setSettings(loadSettings());
        }}
        onReset={() => {
          const restored = resetSettings();
          setSettings(restored);
        }}
      />
    </div>
  );
}
