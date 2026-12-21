import type { CropDiagnosis, ExhibitionSettings, Language } from '../types';


export async function diagnosePlantSnapshot(opts: {
  imageDataUrl: string;
  language: Language;
  note?: string;
  settings: ExhibitionSettings;
}): Promise<{ diagnosis: CropDiagnosis; modelUsed: string }> {
  const { imageDataUrl, language, note, settings } = opts;


  const response = await fetch(`${settings.apiBaseUrl}/api/diagnose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: imageDataUrl,
      mimeType: 'image/jpeg',
      language,
      note
    })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.diagnosis) {
    throw new Error(body.error || 'Diagnosis request failed');
  }

  return body as { diagnosis: CropDiagnosis; modelUsed: string };
}

export async function askAgriQuestion(opts: {
  question: string;
  imageDataUrl?: string;
  language: Language;
  settings: ExhibitionSettings;
}): Promise<{ answer: string; modelUsed: string }> {
  const { question, imageDataUrl, language, settings } = opts;


  const response = await fetch(`${settings.apiBaseUrl}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question,
      imageBase64: imageDataUrl,
      mimeType: 'image/jpeg',
      language
    })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.answer) {
    throw new Error(body.error || 'Question request failed');
  }

  return body as { answer: string; modelUsed: string };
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
