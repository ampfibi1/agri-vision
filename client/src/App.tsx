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
import { DiagnosisCard, MedicineInteractiveList } from './components/DiagnosisCard';
import { SettingsModal } from './components/SettingsModal';
import { speakText, stopSpeaking } from './lib/audio';
import { resizeImage, toJpegDataUrl } from './lib/image';
import { askAgriQuestion, checkServerHealth, diagnosePlantSnapshot } from './lib/diagnoseApi';
import { GeminiLiveController, type ToolActivity } from './lib/geminiLive';
import { BANGLADESH_COMMON_MEDICINES, BANGLADESH_CROPS, COPY, getSeverityMeta } from './lib/i18n';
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

const PHOTO_MAX_WIDTH = 960;
const THUMBNAIL_MAX_WIDTH = 480;

function videoConstraints(facing: 'environment' | 'user'): MediaTrackConstraints {
  return { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } };
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

function describeCameraError(err: unknown, language: Language): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError') {
    return language === 'bn'
      ? 'ক্যামেরা ও মাইকের অনুমতি দেওয়া হয়নি। ফোনের সেটিংস থেকে অনুমতি দিয়ে আবার চেষ্টা করুন'
      : 'Camera and microphone access was not allowed. Allow it in your phone settings and try again';
  }
  if (err instanceof Error && !name) return err.message;
  return language === 'bn' ? 'ক্যামেরা চালু করা যায়নি' : 'Could not start the camera';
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
        if (r.disease_name === 'healthy') {
          return bn ? `✅ ${n}টি পাতা দেখে গাছটি সুস্থ মনে হচ্ছে` : `✅ The plant looks healthy (${n} leaves checked)`;
        }
        const pct = Math.round((r.confidence ?? 0) * 100);
        return bn
          ? `✅ রোগ নিশ্চিত: ${r.disease_name} (${n}টি পাতা দেখে, ${pct}% নিশ্চিত)`
          : `✅ Confirmed: ${r.disease_name} (${n} leaves, ${pct}% confident)`;
      }
      case 'inconclusive':
        return bn ? '⚠️ পাতাগুলো দেখে নিশ্চিত হওয়া যায়নি, কৃষি অফিসারকে দেখান বা ১৬১২৩ এ কল করুন' : '⚠️ Leaves did not agree: show the plant to an officer or call 16123';
      case 'low_confidence':
        return bn ? '🔍 ছবি পরিষ্কার নয়, পাতাটা আরও কাছে ও আলোতে ধরুন' : '🔍 Image unclear: hold the leaf closer, in good light';
      case 'no_image':
        return bn ? '📷 ক্যামেরার ছবি পাওয়া যায়নি, পাতার দিকে ক্যামেরা ধরুন' : '📷 No camera picture: point the camera at the leaf';
      case 'error':
        return bn ? '⚠️ পাতাটা পরীক্ষা করা যায়নি, আবার চেষ্টা করুন' : '⚠️ Could not check this leaf, please try again';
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
  /** Changes on every start and stop, so a start that was cancelled can tell. */
  const sessionSeqRef = useRef(0);
  const flippingRef = useRef(false);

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
      stopTracks(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const stopEverything = async () => {
    sessionSeqRef.current += 1;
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
        video: videoConstraints(preferredFacing),
        audio: audioConstraints
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') throw err;
      // Fallback if exact facing mode fails (e.g. desktop webcam)
      return await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: audioConstraints
      });
    }
  };

  const handleStartLive = async () => {
    const seq = ++sessionSeqRef.current;
    const cancelled = () => seq !== sessionSeqRef.current;
    setStatusError('');
    setMuted(false);
    setLeafExam(null);
    stopSpeaking();

    let cameraOpened = false;
    try {
      setLiveStatus('connecting');
      const stream = streamRef.current?.active ? streamRef.current : await openMediaStream(facingMode);
      if (cancelled()) {
        // The farmer pressed stop while the permission prompt was open.
        stopTracks(stream);
        return;
      }
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      if (cancelled()) return;
      setCameraActive(true);
      cameraOpened = true;

      const controller = new GeminiLiveController({
        onStatusChange: (status, message) => {
          if (cancelled()) return;
          if (status === 'error') {
            setLiveStatus('idle');
            setDraftFarmerText('');
            setDraftAssistantText('');
            setStatusError(message ? `${t.liveFallbackNote} (${message})` : t.liveFallbackNote);
            return;
          }
          setLiveStatus(status);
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
            // A failed check carries no count: keep the progress shown so far.
            const checked = r.leaves_checked;
            if (checked !== undefined) {
              setLeafExam({
                checked,
                needed: r.leaves_needed ?? 5,
                done: r.status === 'ok' || r.status === 'inconclusive'
              });
            }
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
      if (cancelled()) return;
      if (cameraOpened) {
        setLiveStatus('idle');
        setStatusError(t.liveFallbackNote);
      } else {
        setStatusError(describeCameraError(err, language));
        setLiveStatus('error');
        stopCameraStream();
      }
    }
  };

  /** Swap only the video track, so a live conversation and its leaf count carry on. */
  const handleFlipCamera = async () => {
    const stream = streamRef.current;
    if (!stream || flippingRef.current) return;
    flippingRef.current = true;

    const openCamera = async (facing: 'environment' | 'user') => {
      const fresh = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(facing) });
      if (streamRef.current !== stream) {
        stopTracks(fresh);
        return;
      }
      for (const track of fresh.getVideoTracks()) stream.addTrack(track);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setFacingMode(facing);
    };

    // Most phones cannot open two cameras at once: release the current one first.
    for (const track of stream.getVideoTracks()) {
      track.stop();
      stream.removeTrack(track);
    }
    try {
      await openCamera(facingMode === 'environment' ? 'user' : 'environment');
    } catch {
      await openCamera(facingMode).catch((err) => setStatusError(describeCameraError(err, language)));
    } finally {
      flippingRef.current = false;
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    liveCtrlRef.current?.setMuted(next);
  };

  const captureCurrentVideoFrame = (): string | null =>
    videoRef.current ? toJpegDataUrl(videoRef.current, PHOTO_MAX_WIDTH, 0.85) : null;

  const runDiagnosisOnImage = async (dataUrl: string) => {
    setDiagnosing(true);
    setStatusError('');
    setLatestPreview(dataUrl);

    try {
      const noteParts = [selectedCrop.hint, questionInput.trim()].filter(Boolean).join('. ');
      const diagnosis = await diagnosePlantSnapshot({
        imageDataUrl: dataUrl,
        language,
        note: noteParts,
        settings
      });
      setLatestDiagnosis(diagnosis);
      setActiveTab('diagnosis');
      setMobileScreen('diagnosis');

      // Full photos fill the phone's 5 MB of storage after about 20 reports.
      const thumbnailDataUrl = await resizeImage(dataUrl, THUMBNAIL_MAX_WIDTH, 0.7).catch(() => dataUrl);
      const updatedHistory = saveScanRecord({
        id: createId(),
        createdAt: new Date().toISOString(),
        thumbnailDataUrl,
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

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    e.target.value = '';

    const url = URL.createObjectURL(file);
    try {
      await runDiagnosisOnImage(await resizeImage(url, PHOTO_MAX_WIDTH, 0.85));
    } catch {
      setStatusError(
        language === 'bn' ? 'ছবিটি খোলা যায়নি। অন্য একটি ছবি দিন' : 'Could not open that picture. Please try another one'
      );
    } finally {
      URL.revokeObjectURL(url);
    }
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
      const answer = await askAgriQuestion({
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
    idle: { text: t.statusIdle, dot: 'bg-[#5F7B68]' },
    connecting: { text: t.statusConnecting, dot: 'bg-[#D97706]' },
    live: { text: t.statusLive, dot: 'bg-[#16A34A]' },
    error: { text: t.statusError, dot: 'bg-[#DC2626]' }
  }[liveStatus];

  const liveSubtitle = draftAssistantText || draftFarmerText;

  return (
    <div className="flex min-h-[100dvh] w-full flex-col overflow-x-hidden bg-[#F4F8F5] text-[#0F2417]">
      <header className="sticky top-0 z-30 border-b border-[#15803D]/12 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
        <div className="mx-auto flex h-13 max-w-6xl items-center justify-between gap-2 px-2.5 sm:h-14 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <img src="/icon.svg" alt="" className="h-8 w-8 shrink-0 rounded-lg shadow-xs" />
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-semibold leading-none tracking-tight text-[#0F2417] sm:text-base">
                {t.appName}
              </h1>
              <p className="mt-0.5 hidden truncate text-[11px] text-[#3F5D4A] sm:block">
                {t.appSubtitle}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#15803D]/15 bg-[#F4F8F5] px-2 py-1 text-[11px] font-medium text-[#0F2417] sm:px-2.5 sm:text-xs">
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusBadge.dot}`} />
              <span className="max-[359px]:hidden">{statusBadge.text}</span>
            </span>

            <button
              type="button"
              onClick={() => setLanguage((prev) => (prev === 'bn' ? 'en' : 'bn'))}
              className="rounded-lg border border-[#15803D]/15 bg-white px-2 py-1.5 text-[11px] font-medium text-[#166534] transition-colors hover:bg-[#F4F8F5] sm:px-2.5 sm:text-xs"
            >
              {language === 'bn' ? 'EN' : 'বাংলা'}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label={t.settingsTitle}
              className="rounded-lg border border-[#15803D]/15 bg-white p-1.5 text-[#3F5D4A] transition-colors hover:bg-[#F4F8F5] hover:text-[#0F2417] sm:p-2"
            >
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-2.5 py-2.5 sm:px-6 sm:py-6">
        {(statusError || serverHint) && (
          <div className="mb-3 break-words rounded-xl border border-[#B45309]/25 bg-[#FFFBEB] px-3 py-2 text-xs leading-[1.5] text-[#78350F] sm:mb-4 sm:px-4">
            {statusError || serverHint}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start lg:gap-6">
          {/* Left Column / Mobile Camera Screen: Live Crop Camera Viewfinder & Farmer Controls */}
          <section className={`min-w-0 lg:col-span-6 ${mobileScreen === 'camera' ? 'block' : 'hidden lg:block'}`}>
            <div className="overflow-hidden rounded-2xl border border-[#15803D]/15 bg-[#0E1D13] shadow-[0_4px_14px_rgba(15,36,23,0.08)]">
              <div className="relative h-[40dvh] min-h-[210px] max-h-[420px] w-full overflow-hidden bg-[#0E1D13] sm:h-[46dvh] lg:h-auto lg:min-h-0 lg:max-h-none lg:aspect-[4/3]">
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
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0E1D13]/75 px-4 text-center text-white sm:px-6">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/25 bg-[#15803D]/35 sm:h-12 sm:w-12">
                      <Camera className="h-5 w-5 text-white sm:h-6 sm:w-6" strokeWidth={1.75} />
                    </div>
                    <h2 className="mt-3 text-base font-semibold leading-[1.45] sm:mt-4 sm:text-lg">
                      {t.cameraPromptTitle}
                    </h2>
                    <p className="mt-1.5 max-w-xs text-xs leading-[1.6] text-white/85 sm:max-w-sm">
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
                  <div className="absolute right-2.5 top-2.5 flex items-center gap-2 sm:right-3 sm:top-3">
                    <button
                      type="button"
                      onClick={handleFlipCamera}
                      aria-label={t.flipCamera}
                      className="rounded-xl border border-white/25 bg-[#0E1D13]/70 p-2 text-white backdrop-blur-sm transition-colors hover:bg-[#0E1D13]/90"
                    >
                      <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                )}

                {liveStatus === 'live' && (
                  <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 rounded-xl border border-white/20 bg-[#0E1D13]/80 px-3 py-2 text-xs text-white backdrop-blur-sm sm:bottom-3 sm:left-3 sm:right-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[#4ADE80]" />
                      <span className="truncate">
                        {aiSpeaking
                          ? t.speakingBadge
                          : muted
                            ? t.micMute
                            : t.listeningBadge}
                      </span>
                    </div>
                    <div className="flex h-4 shrink-0 items-end gap-1" aria-hidden="true">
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
                <div className="break-words border-t border-white/10 bg-[#13291A] px-3.5 py-2.5 text-sm leading-[1.6] text-[#F4F8F5] sm:px-4">
                  {liveSubtitle}
                </div>
              )}
            </div>

            {/* Crop Focus Strip */}
            <div className="no-scrollbar mt-2.5 flex gap-1.5 overflow-x-auto pb-1 sm:mt-3 sm:gap-2">
              {BANGLADESH_CROPS.map((crop) => {
                const active = crop.id === selectedCropId;
                return (
                  <button
                    key={crop.id}
                    type="button"
                    onClick={() => setSelectedCropId(crop.id)}
                    className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors sm:px-3.5 sm:py-2 ${
                      active
                        ? 'border-[#15803D] bg-[#15803D] text-white shadow-xs'
                        : 'border-[#15803D]/15 bg-white text-[#2F4B39] hover:bg-[#EAF3EC]'
                    }`}
                  >
                    {language === 'en' ? crop.labelEn : crop.labelBn}
                  </button>
                );
              })}
            </div>

            {/* Primary Action Bar */}
            <div className="mt-2 grid grid-cols-1 gap-2 sm:mt-2.5 sm:grid-cols-2 sm:gap-2.5">
              {liveStatus === 'idle' || liveStatus === 'error' ? (
                cameraActive ? (
                  <>
                    <button
                      type="button"
                      onClick={handleSnapDiagnose}
                      disabled={diagnosing}
                      className="inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-xl bg-[#15803D] px-3.5 text-sm font-medium text-white shadow-xs transition-[background-color,transform] hover:bg-[#166534] active:scale-[0.99] disabled:opacity-60 sm:h-13 sm:px-4"
                    >
                      <Camera className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{diagnosing ? t.diagnosing : t.snapDiagnose}</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleStartLive}
                        className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#15803D]/20 bg-white px-2.5 text-xs font-medium text-[#15803D] transition-colors hover:bg-[#EAF3EC] sm:h-13 sm:px-3"
                      >
                        <Video className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{t.startLive}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void stopEverything()}
                        className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#B91C1C]/25 bg-[#FEF2F2] px-2.5 text-xs font-medium text-[#991B1B] transition-colors hover:bg-[#FEE2E2] sm:h-13 sm:px-3"
                      >
                        <PhoneOff className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{t.stopLive}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleStartLive}
                      className="inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-xl bg-[#15803D] px-3.5 text-sm font-medium text-white shadow-xs transition-[background-color,transform] hover:bg-[#166534] active:scale-[0.99] sm:h-13 sm:px-4"
                    >
                      <Video className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{t.startLive}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={diagnosing}
                      className="inline-flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl border border-[#15803D]/20 bg-white px-3.5 text-sm font-medium text-[#0F2417] transition-[background-color,transform] hover:bg-[#EAF3EC] active:scale-[0.99] disabled:opacity-60 sm:h-13 sm:px-4"
                    >
                      <ImagePlus className="h-4 w-4 shrink-0 text-[#15803D]" strokeWidth={1.75} />
                      <span className="truncate">{diagnosing ? t.diagnosing : t.uploadPhoto}</span>
                    </button>
                  </>
                )
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleSnapDiagnose}
                    disabled={diagnosing}
                    className="inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-xl bg-[#15803D] px-3.5 text-sm font-medium text-white shadow-xs transition-[background-color,transform] hover:bg-[#166534] active:scale-[0.99] disabled:opacity-60 sm:h-13 sm:px-4"
                  >
                    <Camera className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{diagnosing ? t.diagnosing : t.snapDiagnose}</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#15803D]/20 bg-white px-2.5 text-xs font-medium text-[#0F2417] transition-colors hover:bg-[#EAF3EC] sm:h-13 sm:px-3"
                    >
                      {muted ? (
                        <>
                          <MicOff className="h-4 w-4 shrink-0 text-[#B91C1C]" strokeWidth={1.75} />
                          <span className="truncate">{t.micUnmute}</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-4 w-4 shrink-0 text-[#15803D]" strokeWidth={1.75} />
                          <span className="truncate">{t.micMute}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void stopEverything()}
                      className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#B91C1C]/25 bg-[#FEF2F2] px-2.5 text-xs font-medium text-[#991B1B] transition-colors hover:bg-[#FEE2E2] sm:h-13 sm:px-3"
                    >
                      <PhoneOff className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{t.stopLive}</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="hidden"
            />
          </section>

          {/* Right Column / Mobile Sub-screens: Field Notebook (Diagnosis Card, Conversation, Saved History) */}
          <section className={`min-w-0 lg:col-span-6 ${mobileScreen !== 'camera' ? 'block' : 'hidden lg:block'}`}>
            <div className="hidden items-center gap-1 rounded-xl border border-[#15803D]/14 bg-white p-1 lg:flex">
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
                        ? 'bg-[#15803D] text-white'
                        : 'text-[#3F5D4A] hover:bg-[#F4F8F5] hover:text-[#0F2417]'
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
                    <div className="space-y-4">
                      <div className="rounded-2xl border border-[#15803D]/14 bg-white p-5 text-center shadow-[0_2px_10px_rgba(15,36,23,0.03)] sm:p-6">
                        <p className="text-sm leading-[1.65] text-[#3F5D4A]">{t.emptyDiagnosis}</p>
                      </div>
                      <MedicineInteractiveList
                        medicines={BANGLADESH_COMMON_MEDICINES}
                        language={language}
                        title={t.commonMedicinesTitle}
                        hint={t.medicinesHint}
                      />
                    </div>
                  )}
                </>
              ) : null}

              {activeTab === 'chat' ? (
                <div className="rounded-2xl border border-[#15803D]/14 bg-white p-3.5 shadow-[0_2px_10px_rgba(15,36,23,0.03)] sm:p-4">
                  <div className="h-[calc(100dvh-250px)] min-h-[240px] space-y-3 overflow-y-auto pr-1 lg:h-auto lg:max-h-96 lg:min-h-[220px]">
                    {turns.length === 0 && !draftFarmerText && !draftAssistantText && (
                      <p className="py-8 text-center text-sm leading-[1.6] text-[#3F5D4A]">{t.emptyChat}</p>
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
                        <span className="mb-1 text-[11px] font-medium text-[#5F7B68]">
                          {turn.role === 'farmer' ? t.youLabel : t.aiLabel}
                        </span>
                        <div
                          className={`max-w-[88%] break-words rounded-2xl px-3.5 py-2.5 text-sm leading-[1.6] ${
                            turn.role === 'farmer'
                              ? 'bg-[#15803D] text-white'
                              : 'border border-[#15803D]/12 bg-[#F4F8F5] text-[#0F2417]'
                          }`}
                        >
                          {turn.text}
                        </div>
                      </div>
                      )
                    )}

                    {draftFarmerText && (
                      <div className="flex flex-col items-end">
                        <span className="mb-1 text-[11px] font-medium text-[#5F7B68]">
                          {t.youLabel}
                        </span>
                        <div className="max-w-[88%] break-words rounded-2xl bg-[#15803D]/85 px-3.5 py-2.5 text-sm leading-[1.6] text-white">
                          {draftFarmerText}
                        </div>
                      </div>
                    )}

                    {draftAssistantText && (
                      <div className="flex flex-col items-start">
                        <span className="mb-1 text-[11px] font-medium text-[#5F7B68]">
                          {t.aiLabel}
                        </span>
                        <div className="max-w-[88%] break-words rounded-2xl border border-[#15803D]/12 bg-[#F4F8F5] px-3.5 py-2.5 text-sm leading-[1.6] text-[#0F2417]">
                          {draftAssistantText}
                        </div>
                      </div>
                    )}
                  </div>

                  <form onSubmit={handleSendQuestion} className="mt-3 flex items-center gap-2 sm:mt-4">
                    <input
                      type="text"
                      value={questionInput}
                      onChange={(e) => setQuestionInput(e.target.value)}
                      placeholder={t.askPlaceholder}
                      className="h-11 min-w-0 flex-1 rounded-xl border border-[#15803D]/18 bg-[#F4F8F5] px-3 text-base text-[#0F2417] outline-none focus:border-[#15803D] sm:px-3.5 sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={askingText || !questionInput.trim()}
                      aria-label={t.send}
                      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#15803D] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#166534] disabled:opacity-50 sm:px-4"
                    >
                      <Send className="h-4 w-4" strokeWidth={1.75} />
                      <span>{t.send}</span>
                    </button>
                  </form>
                </div>
              ) : null}

              {activeTab === 'history' ? (
                <div className="rounded-2xl border border-[#15803D]/14 bg-white p-3.5 shadow-[0_2px_10px_rgba(15,36,23,0.03)] sm:p-4">
                  {history.length === 0 ? (
                    <p className="py-8 text-center text-sm leading-[1.6] text-[#3F5D4A]">{t.emptyHistory}</p>
                  ) : (
                    <>
                      <div className="mb-3 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            clearHistory();
                            setHistory([]);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#15803D]/15 px-2.5 py-1.5 text-xs font-medium text-[#3F5D4A] hover:bg-[#F4F8F5]"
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
                                className="flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-[#15803D]/12 bg-[#F4F8F5] p-2.5 text-left transition-colors hover:bg-[#EAF3EC] sm:gap-3 sm:p-3"
                              >
                                <img
                                  src={item.thumbnailDataUrl}
                                  alt={item.diagnosis.cropNameBn}
                                  className="h-12 w-12 shrink-0 rounded-lg object-cover"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-[#0F2417]">
                                    {language === 'en'
                                      ? item.diagnosis.conditionEn
                                      : item.diagnosis.conditionBn}
                                  </p>
                                  <p className="mt-0.5 truncate text-xs text-[#3F5D4A]">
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
        className="sticky bottom-0 z-30 border-t border-[#15803D]/12 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
      >
        <div className="grid grid-cols-4 gap-1 px-1.5 pt-1.5 pb-1">
          <button
            type="button"
            onClick={() => setMobileScreen('camera')}
            className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
              mobileScreen === 'camera'
                ? 'bg-[#15803D]/12 text-[#15803D]'
                : 'text-[#3F5D4A] hover:bg-[#F4F8F5]'
            }`}
          >
            <Camera className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="max-w-full truncate px-1">{t.navCamera}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('diagnosis');
              setMobileScreen('diagnosis');
            }}
            className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
              mobileScreen === 'diagnosis'
                ? 'bg-[#15803D]/12 text-[#15803D]'
                : 'text-[#3F5D4A] hover:bg-[#F4F8F5]'
            }`}
          >
            <FileText className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="max-w-full truncate px-1">{t.navDiagnosis}</span>
            {latestDiagnosis && (
              <span className="absolute right-3 top-1.5 h-2 w-2 rounded-full bg-[#15803D]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('chat');
              setMobileScreen('chat');
            }}
            className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
              mobileScreen === 'chat'
                ? 'bg-[#15803D]/12 text-[#15803D]'
                : 'text-[#3F5D4A] hover:bg-[#F4F8F5]'
            }`}
          >
            <MessageSquare className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="max-w-full truncate px-1">{t.navChat}</span>
            {turns.length > 0 && (
              <span className="tabular-nums absolute right-2 top-1 rounded-full bg-[#15803D] px-1.5 text-[10px] leading-4 text-white">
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
            className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
              mobileScreen === 'history'
                ? 'bg-[#15803D]/12 text-[#15803D]'
                : 'text-[#3F5D4A] hover:bg-[#F4F8F5]'
            }`}
          >
            <History className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="max-w-full truncate px-1">{t.navHistory}</span>
          </button>
        </div>

        <p className="border-t border-[#15803D]/10 px-2 py-1.5 text-center text-[10px] leading-[1.35] text-[#3F5D4A] sm:text-[11px]">
          {t.rightsNotice}
        </p>
      </nav>

      {/* Desktop Persistent Footer Attribution */}
      <footer className="hidden border-t border-[#15803D]/12 bg-white px-6 py-3 text-center text-xs text-[#3F5D4A] lg:block">
        {t.rightsNotice}
      </footer>

      {/* Mounted only while open, so the form always starts from the saved settings. */}
      {settingsOpen && (
        <SettingsModal
          language={language}
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={(next) => {
            saveSettings(next);
            setSettings(loadSettings());
          }}
          onReset={() => setSettings(resetSettings())}
        />
      )}
    </div>
  );
}
