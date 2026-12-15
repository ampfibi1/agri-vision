import type { ExhibitionSettings, ScanRecord } from '../types';

const HISTORY_KEY = 'agri_vision_history_v1';
const SETTINGS_KEY = 'agri_vision_settings_v1';
const MAX_HISTORY = 20;

export function getDefaultSettings(): ExhibitionSettings {
  return {
    apiBaseUrl: (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
  };
}

export function loadSettings(): ExhibitionSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ExhibitionSettings> & { directApiKey?: string };
    const settings = {
      apiBaseUrl:
        typeof parsed.apiBaseUrl === 'string' && parsed.apiBaseUrl.trim()
          ? parsed.apiBaseUrl.trim().replace(/\/+$/, '')
          : defaults.apiBaseUrl
    };
    // Older versions could store a Gemini API key on the phone: scrub it.
    if ('directApiKey' in parsed || 'liveModel' in parsed) saveSettings(settings);
    return settings;
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: ExhibitionSettings) {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ apiBaseUrl: settings.apiBaseUrl.trim().replace(/\/+$/, '') })
  );
}

export function resetSettings(): ExhibitionSettings {
  localStorage.removeItem(SETTINGS_KEY);
  return getDefaultSettings();
}

export function loadHistory(): ScanRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveScanRecord(record: ScanRecord): ScanRecord[] {
  const existing = loadHistory();
  const next = [record, ...existing].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // If localStorage quota is full, trim older thumbnails
    const compact = next.slice(0, 8);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(compact));
    return compact;
  }
  return next;
}

export function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
}
