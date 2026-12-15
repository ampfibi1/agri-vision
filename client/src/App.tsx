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
  Video,
  Leaf
} from 'lucide-react';
import { DiagnosisCard } from './components/DiagnosisCard';
import { SettingsModal } from './components/SettingsModal';
import { speakText, stopSpeaking } from './lib/audio';
import { askAgriQuestion, checkServerHealth, diagnosePlantSnapshot } from './lib/diagnoseApi';
import { GeminiLiveController, type ToolActivity } from './lib/geminiLive';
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
type MobileScreen = 'camera' | 'diagnosis' | 'chat' | 'history';

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}


/** Short on-screen note when the live assistant examines a leaf or checks the manuals. */
function describeToolActivity(activity: ToolActivity, language: Language): string | null {
  const bn = language === 'bn';
  if (activity.name === 'diagnose_crop_disease') {
    if (activity.phase === 'start') return null;
    const r = activity.result;
    const n = r?.leaves_checked ?? 0;
    switch (r?.status) {
      case 'need_more_leaves':
        return bn ? `🍃 ${n}টি পাতা দেখা হয়েছে, আরেকটি আক্রান্ত পাতা দেখান` : `🍃 ${n} leaves checked, show another affected leaf`;
      case 'leaf_rejected':
        return bn ? '🍃 পাতাটা পরিষ্কার দেখা যায়নি, আরও কাছে ও আলোতে ধরুন' : '🍃 Leaf unclear: hold it closer, in good light';
      case 'same_leaf':
        return bn ? '🍃 এটা আগের পাতা, অন্য একটি পাতা দেখান' : '🍃 Same leaf as before, show a different one';
      case 'ok': {
        if (!r.disease_name) return null;
        const pct = Math.round((r.confidence ?? 0) * 100);
        return bn
          ? `✅ রোগ নিশ্চিত: ${r.disease_name} (${n}টি পাতা দেখে, ${pct}% নিশ্চিত)`
          : `✅ Confirmed: ${r.disease_name} (${n} leaves, ${pct}% confident)`;
      }
      case 'inconclusive':
        return bn ? '⚠️ পাতাগুলো দেখে নিশ্চিত হওয়া যায়নি, কৃষি অফিসারকে দেখান বা ১৬১২৩ এ কল করুন' : '⚠️ Leaves did not agree: show the plant to an officer or call 16123';
      case 'low_confidence':
        return bn ? '🔍 ছবি পরিষ্কার নয়, পাতাটা আরও কাছে ও আলোতে ধরুন' : '🔍 Image unclear: hold the leaf closer, in good light';
      default:
        return null;
    }
  }
  if (activity.name === 'query_agricultural_knowledge_base' && activity.phase === 'done') {
    const r = activity.result;
    if (r?.status === 'ok' && r.sources?.length) {
      return bn ? `📘 যাচাইকৃত সূত্র: ${r.sources[0]}` : `📘 Verified source: ${r.sources[0]}`;
    }
    return bn ? '📘 সাধারণ পরামর্শ (প্যাকেটের মাত্রা মেনে চলুন)' : '📘 General guidance (follow the label dose)';
  }
  return null;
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
  const [mobileScreen, setMobileScreen] = useState<MobileScreen>('camera');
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
  const [leafExam, setLeafExam] = useState<{ checked: number; needed: number; done: boolean } | null>(null);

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
      if (!res.reachable) {
        setServerHint(
          language === 'bn'
            ? 'ব্যাকএন্ড সার্ভারের সাথে সংযোগ পাওয়া যায়নি। সেটিংস থেকে সার্ভারের ঠিকানা যাচাই করুন'
            : 'Backend server unreachable. Check the server URL in Settings'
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
    setLeafExam(null);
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
        onAiSpeakingChange: (speaking) => setAiSpeaking(speaking),
        onToolActivity: (activity) => {
          if (activity.name === 'diagnose_crop_disease' && activity.phase === 'done' && activity.result) {
            const r = activity.result;
            setLeafExam({
              checked: r.leaves_checked ?? 0,
              needed: r.leaves_needed ?? 5,
              done: r.status === 'ok' || r.status === 'inconclusive'
            });
          }
          const text = describeToolActivity(activity, language);
          if (!text) return;
          setTurns((prev) => [
            ...prev,
            { id: createId(), role: 'system', text, timestamp: new Date().toISOString() }
          ]);
        }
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
      setMobileScreen('diagnosis');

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
    setMobileScreen('chat');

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
    <div className="flex min-h-[100dvh] flex-col bg-[#F7F6F2] text-[#1A2218]">
      <header className="sticky top-0 z-30 border-b border-[#1A2218]/10 bg-[#F7F6F2]/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
        <div className="mx-auto flex h-13 max-w-6xl items-center justify-between gap-2 px-3 sm:h-14 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <img src="/icon.svg" alt="" className="h-8 w-8 shrink-0 rounded-lg" />
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold leading-none tracking-tight text-[#1A2218]">
                {t.appName}
              </h1>
              <p className="mt-0.5 hidden text-[11px] text-[#4F5B4B] sm:block">{t.appSubtitle}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#1A2218]/10 bg-white px-2 py-1 text-xs font-medium text-[#1A2218] sm:px-2.5">
              <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
              <span>{statusBadge.text}</span>
            </span>

            <button
              type="button"
              onClick={() => setLanguage((prev) => (prev === 'bn' ? 'en' : 'bn'))}
              className="rounded-lg border border-[#1A2218]/12 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1A2218] transition-colors hover:bg-[#ECEAE2]"
            >
              {language === 'bn' ? 'EN' : 'বাংলা'}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label={t.settingsTitle}
              className="rounded-lg border border-[#1A2218]/10 bg-white p-2 text-[#4F5B4B] transition-colors hover:bg-[#ECEAE2] hover:text-[#1A2218]"
            >
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-3 sm:px-6 sm:py-6">
        {(statusError || serverHint) && (
          <div className="mb-3 rounded-xl border border-[#B45309]/25 bg-[#B45309]/[0.07] px-3.5 py-2.5 text-xs text-[#78350F] sm:mb-4 sm:px-4">
            {statusError || serverHint}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start lg:gap-6">
          {/* Left Column / Mobile Camera Screen: Live Crop Camera Viewfinder & Farmer Controls */}
          <section className={`min-w-0 lg:col-span-6 ${mobileScreen === 'camera' ? 'block' : 'hidden lg:block'}`}>
            <div className="overflow-hidden rounded-2xl border border-[#1A2218]/12 bg-[#141A13] shadow-[0_2px_10px_rgba(26,34,24,0.08)]">
              <div className="relative h-[46dvh] min-h-[250px] max-h-[440px] w-full overflow-hidden bg-[#141A13] lg:h-auto lg:min-h-0 lg:max-h-none lg:aspect-[4/3]">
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

                {liveStatus === 'live' && (
                  <div className="absolute left-3 top-3 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        liveCtrlRef.current?.sendTextTurn(
                          language === 'bn'
                            ? 'এই পাতাটা এখন পরীক্ষা করুন।'
                            : 'Please examine this leaf now.'
                        )
                      }
                      className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[#1F6B3B] px-3.5 text-sm font-medium text-white shadow-md active:scale-[0.98]"
                    >
                      <Leaf className="h-4 w-4" strokeWidth={1.75} />
                      <span>{language === 'bn' ? 'এই পাতা দেখুন' : 'Check this leaf'}</span>
                    </button>
                    {leafExam && !leafExam.done && (
                      <div
                        className="flex items-center gap-1.5 rounded-lg bg-[#141A13]/75 px-2.5 py-1.5 text-xs text-white backdrop-blur-sm"
                        aria-label={`${leafExam.checked}/${leafExam.needed}`}
                      >
                        {Array.from({ length: leafExam.needed }, (_, i) => (
                          <span
                            key={i}
                            className={`h-2 w-2 rounded-full ${i < leafExam.checked ? 'bg-[#4ADE80]' : 'bg-white/30'}`}
                          />
                        ))}
                        <span className="ml-1 tabular-nums">
                          {language === 'bn' ? `পাতা ${leafExam.checked}/${leafExam.needed}` : `Leaf ${leafExam.checked}/${leafExam.needed}`}
                        </span>
                      </div>
                    )}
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
            <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
              {BANGLADESH_CROPS.map((crop) => {
                const active = crop.id === selectedCropId;
                return (
                  <button
                    key={crop.id}
                    type="button"
                    onClick={() => setSelectedCropId(crop.id)}
                    className={`shrink-0 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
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
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {liveStatus === 'idle' || liveStatus === 'error' ? (
                <>
                  <button
                    type="button"
                    onClick={handleStartLive}
                    className="inline-flex h-13 items-center justify-center gap-2 rounded-xl bg-[#1F6B3B] px-4 text-sm font-medium text-white transition-[background-color,transform] hover:bg-[#195830] active:scale-[0.99]"
                  >
                    <Video className="h-4 w-4" strokeWidth={1.75} />
                    <span>{t.startLive}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={diagnosing}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-[#1A2218]/15 bg-white px-4 text-sm font-medium text-[#1A2218] transition-[background-color,transform] hover:bg-[#ECEAE2] active:scale-[0.99] disabled:opacity-60 sm:h-13"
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
                    className="inline-flex h-13 items-center justify-center gap-2 rounded-xl bg-[#1F6B3B] px-4 text-sm font-medium text-white transition-[background-color,transform] hover:bg-[#195830] active:scale-[0.99] disabled:opacity-60"
                  >
                    <Camera className="h-4 w-4" strokeWidth={1.75} />
                    <span>{diagnosing ? t.diagnosing : t.snapDiagnose}</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl border border-[#1A2218]/15 bg-white px-3 text-xs font-medium text-[#1A2218] transition-colors hover:bg-[#ECEAE2] sm:h-13"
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
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl border border-[#B91C1C]/25 bg-[#B91C1C]/[0.06] px-3 text-xs font-medium text-[#991B1B] transition-colors hover:bg-[#B91C1C]/12 sm:h-13"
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

          {/* Right Column / Mobile Sub-screens: Field Notebook (Diagnosis Card, Conversation, Saved History) */}
          <section className={`min-w-0 lg:col-span-6 ${mobileScreen !== 'camera' ? 'block' : 'hidden lg:block'}`}>
            <div className="hidden items-center gap-1 rounded-xl border border-[#1A2218]/10 bg-white p-1 lg:flex">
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

            <div className="lg:mt-3">
              {activeTab === 'diagnosis' ? (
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
              ) : null}

              {activeTab === 'chat' ? (
                <div className="rounded-2xl border border-[#1A2218]/10 bg-white p-4">
                  <div className="h-[calc(100dvh-260px)] min-h-[260px] space-y-3 overflow-y-auto pr-1 lg:h-auto lg:max-h-96 lg:min-h-[220px]">
                    {turns.length === 0 && !draftFarmerText && !draftAssistantText && (
                      <p className="py-8 text-center text-sm text-[#4F5B4B]">{t.emptyChat}</p>
                    )}

                    {turns.map((turn) =>
                      turn.role === 'system' ? (
                        <p key={turn.id} className="text-center text-[11px] text-[#727E6D]">
                          {turn.text}
                        </p>
                      ) : (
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
                      )
                    )}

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
                      className="h-12 min-w-0 flex-1 rounded-xl border border-[#1A2218]/15 bg-[#F7F6F2] px-3.5 text-base text-[#1A2218] outline-none focus:border-[#1F6B3B] sm:h-11 sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={askingText || !questionInput.trim()}
                      aria-label={t.send}
                      className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-[#1F6B3B] px-4 text-xs font-medium text-white transition-colors hover:bg-[#195830] disabled:opacity-50 sm:h-11"
                    >
                      <Send className="h-4 w-4" strokeWidth={1.75} />
                      <span>{t.send}</span>
                    </button>
                  </form>
                </div>
              ) : null}

              {activeTab === 'history' ? (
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
                                  setMobileScreen('diagnosis');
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
              ) : null}
            </div>
          </section>
        </div>
      </main>

      {/* Mobile Bottom Navigation + Always-Visible Rights Attribution */}
      <nav
        aria-label="Mobile Navigation"
        className="sticky bottom-0 z-30 border-t border-[#1A2218]/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
      >
        <div className="grid grid-cols-4 gap-1 px-2 pt-1.5 pb-1">
          <button
            type="button"
            onClick={() => setMobileScreen('camera')}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition-colors ${
              mobileScreen === 'camera'
                ? 'bg-[#1F6B3B]/10 text-[#1F6B3B]'
                : 'text-[#4F5B4B] hover:bg-[#F7F6F2]'
            }`}
          >
            <Camera className="h-4 w-4" strokeWidth={1.75} />
            <span>{t.navCamera}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('diagnosis');
              setMobileScreen('diagnosis');
            }}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition-colors ${
              mobileScreen === 'diagnosis'
                ? 'bg-[#1F6B3B]/10 text-[#1F6B3B]'
                : 'text-[#4F5B4B] hover:bg-[#F7F6F2]'
            }`}
          >
            <FileText className="h-4 w-4" strokeWidth={1.75} />
            <span>{t.navDiagnosis}</span>
            {latestDiagnosis && (
              <span className="absolute right-4 top-1.5 h-2 w-2 rounded-full bg-[#1F6B3B]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('chat');
              setMobileScreen('chat');
            }}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition-colors ${
              mobileScreen === 'chat'
                ? 'bg-[#1F6B3B]/10 text-[#1F6B3B]'
                : 'text-[#4F5B4B] hover:bg-[#F7F6F2]'
            }`}
          >
            <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
            <span>{t.navChat}</span>
            {turns.length > 0 && (
              <span className="tabular-nums absolute right-3 top-1 rounded-full bg-[#1F6B3B] px-1.5 text-[10px] leading-4 text-white">
                {turns.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setMobileScreen('history');
            }}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition-colors ${
              mobileScreen === 'history'
                ? 'bg-[#1F6B3B]/10 text-[#1F6B3B]'
                : 'text-[#4F5B4B] hover:bg-[#F7F6F2]'
            }`}
          >
            <History className="h-4 w-4" strokeWidth={1.75} />
            <span>{t.navHistory}</span>
          </button>
        </div>

        <p className="border-t border-[#1A2218]/6 px-3 py-1.5 text-center text-[11px] leading-tight text-[#4F5B4B]">
          {t.rightsNotice}
        </p>
      </nav>

      {/* Desktop Persistent Footer Attribution */}
      <footer className="hidden border-t border-[#1A2218]/10 bg-[#F7F6F2] px-6 py-3 text-center text-xs text-[#4F5B4B] lg:block">
        {t.rightsNotice}
      </footer>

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
