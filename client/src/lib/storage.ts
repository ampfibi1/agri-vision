import type { CropDiagnosis, CropMedicine, ExhibitionSettings, ScanRecord } from '../types';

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

/**
 * Fill gaps in a diagnosis so the card can always render it. Returns null when
 * there is no finding to show.
 */
export function normalizeDiagnosis(value: unknown): CropDiagnosis | null {
  if (!value || typeof value !== 'object') return null;
  const d = value as Partial<CropDiagnosis>;
  const conditionBn = d.conditionBn || d.conditionEn;
  if (!conditionBn) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    cropNameBn: d.cropNameBn || d.cropNameEn || '',
    cropNameEn: d.cropNameEn || d.cropNameBn || '',
    conditionBn,
    conditionEn: d.conditionEn || conditionBn,
    severity: d.severity || 'unclear',
    confidence: d.confidence || 'low',
    summaryBn: d.summaryBn || d.summaryEn || '',
    summaryEn: d.summaryEn || d.summaryBn || '',
    symptomsBn: list(d.symptomsBn),
    immediateStepsBn: list(d.immediateStepsBn),
    organicRemediesBn: list(d.organicRemediesBn),
    medicines: Array.isArray(d.medicines) ? d.medicines.filter((m): m is CropMedicine => Boolean(m?.nameBn)) : [],
    preventionBn: list(d.preventionBn),
    needOfficerVisit: Boolean(d.needOfficerVisit),
    followUpQuestionBn: d.followUpQuestionBn || ''
  };
}

export function loadHistory(): ScanRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item: Partial<ScanRecord> | null) => {
      const diagnosis = normalizeDiagnosis(item?.diagnosis);
      return item?.id && diagnosis
        ? [{ ...item, thumbnailDataUrl: item.thumbnailDataUrl || '', diagnosis } as ScanRecord]
        : [];
    });
  } catch {
    return [];
  }
}

export function saveScanRecord(record: ScanRecord): ScanRecord[] {
  const existing = loadHistory();
  const next = [record, ...existing].slice(0, MAX_HISTORY);
  // When storage is full, drop the oldest records until the rest fits. Never
  // throw: the farmer must still see the report that was just made.
  for (let count = next.length; count > 0; count = Math.floor(count / 2)) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(0, count)));
      return next.slice(0, count);
    } catch {
      // still too big, try fewer
    }
  }
  return next;
}

export function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
}
