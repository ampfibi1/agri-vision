import type { Language, Severity } from '../types';

export interface CropPreset {
  id: string;
  labelBn: string;
  labelEn: string;
  hint: string;
}

export const BANGLADESH_CROPS: CropPreset[] = [
  { id: 'all', labelBn: 'সব ফসল', labelEn: 'Any crop', hint: '' },
  { id: 'rice', labelBn: 'ধান', labelEn: 'Rice', hint: 'Rice (ধান - Aman/Boro/Aus)' },
  { id: 'tomato', labelBn: 'টমেটো', labelEn: 'Tomato', hint: 'Tomato (টমেটো)' },
  { id: 'potato', labelBn: 'আলু', labelEn: 'Potato', hint: 'Potato (আলু)' },
  { id: 'brinjal', labelBn: 'বেগুন', labelEn: 'Brinjal', hint: 'Brinjal / Eggplant (বেগুন)' },
  { id: 'chili', labelBn: 'মরিচ', labelEn: 'Chili', hint: 'Chili pepper (মরিচ)' },
  { id: 'gourd', labelBn: 'লাউ ও শসা', labelEn: 'Gourd / Cucumber', hint: 'Bottle gourd / Cucumber (লাউ/শসা)' },
  { id: 'mango', labelBn: 'আম', labelEn: 'Mango', hint: 'Mango (আম)' },
  { id: 'jute', labelBn: 'পাট', labelEn: 'Jute', hint: 'Jute (পাট)' }
];

export const COPY = {
  bn: {
    appName: 'কৃষি ভিশন',
    appSubtitle: 'ফসলের সরাসরি ভিডিও ও কথা পরামর্শ',
    statusIdle: 'প্রস্তুত',
    statusConnecting: 'সংযুক্ত হচ্ছে...',
    statusLive: 'সরাসরি সংযুক্ত',
    statusError: 'সংযোগ বিচ্ছিন্ন',
    cameraPromptTitle: 'আপনার ফসলের দিকে ক্যামেরা ধরুন',
    cameraPromptDesc: 'কোনো লগইন লাগবে না। ভিডিও চালু করে গাছের পাতা বা ডাঁটা দেখান এবং বাংলায় কথা বলুন',
    startLive: 'ভিডিও ও কথা শুরু করুন',
    stopLive: 'সেশন বন্ধ করুন',
    uploadPhoto: 'ছবি থেকে পরীক্ষা',
    snapDiagnose: 'ছবি তুলে রিপোর্ট দেখুন',
    diagnosing: 'পরীক্ষা চলছে...',
    micMute: 'মাইক বন্ধ',
    micUnmute: 'মাইক চালু',
    flipCamera: 'ক্যামেরা ঘোরান',
    tabDiagnosis: 'রোগ নির্ণয় পত্র',
    tabChat: 'কথোপকথন',
    tabHistory: 'সংরক্ষিত রেকর্ড',
    navCamera: 'ক্যামেরা',
    navDiagnosis: 'রিপোর্ট',
    navChat: 'কথা',
    navHistory: 'রেকর্ড',
    rightsNotice: 'কৃষি ভিশন (Agri-Vision) · সর্বস্বত্ব সংরক্ষিত: APK নির্মাতা আব্দুল্লাহ আল তামজিদ (Abdullah Al Tamjid)',
    emptyDiagnosis: 'এখনও কোনো ফসলের রিপোর্ট তৈরি হয়নি। সরাসরি ভিডিও চালু করে কথা বলুন অথবা ছবি তুলে রিপোর্ট দেখুন',
    symptomsTitle: 'লক্ষণসমূহ',
    immediateTitle: 'আজই করণীয়',
    organicTitle: 'জৈব ও স্থানীয় সমাধান',
    preventionTitle: 'ভবিষ্যতে প্রতিরোধ',
    followUpTitle: 'আরও নিশ্চিত হতে',
    callHelpline: 'কৃষি কল সেন্টার ১৬১২৩',
    helplineNote: 'তীব্র রোগ বা রাসায়নিক মাত্রা নিশ্চিত করতে উপজেলা কৃষি অফিসে পরামর্শ নিন',
    readAloud: 'শুনুন',
    stopReading: 'থামান',
    askPlaceholder: 'গাছের সমস্যা লিখুন বা মাইকে বলুন',
    send: 'পাঠান',
    voiceAsk: 'ভয়েস প্রশ্ন',
    emptyChat: 'ভিডিও চালু করলে আপনার ও কৃষি ভিশনের কথোপকথন এখানে দেখা যাবে',
    emptyHistory: 'সংরক্ষিত কোনো পরীক্ষা এখনও নেই',
    clearHistory: 'সব মুছুন',
    settingsTitle: 'এক্সিবিশন ও সার্ভার সেটিংস',
    settingsDesc: 'সাধারণ কৃষকের জন্য কিছু পরিবর্তনের দরকার নেই। শুধুমাত্র ডেমো বা সার্ভার সংযোগের জন্য',
    apiUrlLabel: 'ব্যাকএন্ড সার্ভার ঠিকানা',
    directKeyLabel: 'সরাসরি Gemini API Key (ঐচ্ছিক ডেমো)',
    liveModelLabel: 'লাইভ মডেল',
    saveSettings: 'সংরক্ষণ করুন',
    resetSettings: 'রিসেট',
    youLabel: 'আপনি',
    aiLabel: 'কৃষি ভিশন',
    listeningBadge: 'শুনছি',
    speakingBadge: 'বলছে'
  },
  en: {
    appName: 'Agri-Vision',
    appSubtitle: 'Live crop video & voice advisor',
    statusIdle: 'Ready',
    statusConnecting: 'Connecting...',
    statusLive: 'Live session',
    statusError: 'Disconnected',
    cameraPromptTitle: 'Point your camera at the crop',
    cameraPromptDesc: 'No login required. Turn on video, show the leaf or stem, and speak naturally',
    startLive: 'Start live video & talk',
    stopLive: 'End session',
    uploadPhoto: 'Upload photo',
    snapDiagnose: 'Snap & diagnose',
    diagnosing: 'Analyzing...',
    micMute: 'Mute mic',
    micUnmute: 'Unmute mic',
    flipCamera: 'Flip camera',
    tabDiagnosis: 'Diagnosis Card',
    tabChat: 'Conversation',
    tabHistory: 'Saved History',
    navCamera: 'Camera',
    navDiagnosis: 'Report',
    navChat: 'Talk',
    navHistory: 'History',
    rightsNotice: 'Agri-Vision · All rights reserved © Abdullah Al Tamjid (APK Creator)',
    emptyDiagnosis: 'No diagnosis report yet. Start live video to talk or capture a photo for a full advisory card',
    symptomsTitle: 'Observed symptoms',
    immediateTitle: 'Immediate steps today',
    organicTitle: 'Organic & local remedies',
    preventionTitle: 'Prevention tips',
    followUpTitle: 'To confirm further',
    callHelpline: 'Krishi Call Center 16123',
    helplineNote: 'For severe outbreaks or pesticide dosage, consult your Upazila Agriculture Office',
    readAloud: 'Listen',
    stopReading: 'Stop',
    askPlaceholder: 'Describe the plant problem or ask a question',
    send: 'Send',
    voiceAsk: 'Voice ask',
    emptyChat: 'Your live voice conversation with Agri-Vision will appear here',
    emptyHistory: 'No saved scans yet',
    clearHistory: 'Clear all',
    settingsTitle: 'Exhibition & Server Settings',
    settingsDesc: 'Farmers do not need to change these. Only for exhibition demo or custom backend URL',
    apiUrlLabel: 'Backend server URL',
    directKeyLabel: 'Direct Gemini API Key (optional demo)',
    liveModelLabel: 'Live model',
    saveSettings: 'Save settings',
    resetSettings: 'Reset',
    youLabel: 'Farmer',
    aiLabel: 'Agri-Vision',
    listeningBadge: 'Listening',
    speakingBadge: 'Speaking'
  }
} as const;

export function getSeverityMeta(severity: Severity, lang: Language) {
  const labels: Record<Severity, { bn: string; en: string; badgeClass: string }> = {
    healthy: {
      bn: 'সুস্থ গাছ',
      en: 'Healthy',
      badgeClass: 'bg-[#1F6B3B]/10 text-[#1F6B3B] border-[#1F6B3B]/20'
    },
    mild: {
      bn: 'হালকা সমস্যা',
      en: 'Mild',
      badgeClass: 'bg-[#B45309]/10 text-[#92400E] border-[#B45309]/25'
    },
    moderate: {
      bn: 'মাঝারি সমস্যা',
      en: 'Moderate',
      badgeClass: 'bg-[#C2410C]/10 text-[#9A3412] border-[#C2410C]/25'
    },
    severe: {
      bn: 'জরুরি / তীব্র',
      en: 'Severe',
      badgeClass: 'bg-[#B91C1C]/10 text-[#991B1B] border-[#B91C1C]/25'
    },
    unclear: {
      bn: 'স্পষ্ট ছবি প্রয়োজন',
      en: 'Needs clearer view',
      badgeClass: 'bg-[#4F5B4B]/10 text-[#4F5B4B] border-[#4F5B4B]/20'
    }
  };

  const entry = labels[severity] || labels.unclear;
  return {
    label: lang === 'en' ? entry.en : entry.bn,
    badgeClass: entry.badgeClass
  };
}
