import { normalizeDiagnosis } from './storage';
import type { CropDiagnosis, ExhibitionSettings, Language } from '../types';

const ERROR_TEXT: Record<string, { bn: string; en: string }> = {
  NETWORK: {
    bn: 'সার্ভারের সাথে সংযোগ হয়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন',
    en: 'Could not reach the server. Check your internet and try again'
  },
  AI_BUSY: {
    bn: 'এখন অনেক চাপ আছে। এক মিনিট পরে আবার চেষ্টা করুন',
    en: 'The service is busy. Please try again in a minute'
  },
  MISSING_API_KEY: {
    bn: 'সার্ভার এখনও প্রস্তুত নয় (GEMINI_API_KEY সেট করা নেই)',
    en: 'The server is not ready yet (GEMINI_API_KEY is not set)'
  },
  IMAGE_TOO_LARGE: {
    bn: 'ছবিটি অনেক বড়। অন্য একটি ছবি দিন',
    en: 'The photo is too large. Please use another one'
  },
  DEFAULT: {
    bn: 'কাজটি করা যায়নি। আবার চেষ্টা করুন, অথবা কৃষি কল সেন্টার ১৬১২৩ এ কল করুন',
    en: 'That did not work. Please try again, or call the Krishi Call Center on 16123'
  }
};

async function postJson(
  settings: ExhibitionSettings,
  path: string,
  language: Language,
  payload: object
): Promise<Record<string, unknown>> {
  const fail = (code: string) => new Error((ERROR_TEXT[code] || ERROR_TEXT.DEFAULT)[language]);

  let response: Response;
  try {
    response = await fetch(`${settings.apiBaseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, language })
    });
  } catch {
    throw fail('NETWORK');
  }

  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw fail(body?.code || 'DEFAULT');
  return body;
}

export async function diagnosePlantSnapshot(opts: {
  imageDataUrl: string;
  language: Language;
  note?: string;
  settings: ExhibitionSettings;
}): Promise<CropDiagnosis> {
  const { imageDataUrl, language, note, settings } = opts;
  const body = await postJson(settings, '/api/diagnose', language, {
    imageBase64: imageDataUrl,
    mimeType: 'image/jpeg',
    note
  });
  const diagnosis = normalizeDiagnosis(body.diagnosis);
  if (!diagnosis) throw new Error(ERROR_TEXT.DEFAULT[language]);
  return diagnosis;
}

export async function askAgriQuestion(opts: {
  question: string;
  imageDataUrl?: string;
  language: Language;
  settings: ExhibitionSettings;
}): Promise<string> {
  const { question, imageDataUrl, language, settings } = opts;
  const body = await postJson(settings, '/api/ask', language, {
    question,
    imageBase64: imageDataUrl,
    mimeType: 'image/jpeg'
  });
  if (typeof body.answer !== 'string' || !body.answer) throw new Error(ERROR_TEXT.DEFAULT[language]);
  return body.answer;
}

export async function checkServerHealth(settings: ExhibitionSettings): Promise<{
  reachable: boolean;
  geminiConfigured: boolean;
}> {
  try {
    const res = await fetch(`${settings.apiBaseUrl}/api/health`);
    if (!res.ok) return { reachable: false, geminiConfigured: false };
    const data = await res.json();
    return { reachable: true, geminiConfigured: Boolean(data.geminiConfigured) };
  } catch {
    return { reachable: false, geminiConfigured: false };
  }
}
