import { GoogleGenAI, Type } from '@google/genai';
import type { CropDiagnosis, ExhibitionSettings, Language } from '../types';

const DIRECT_SYSTEM_PROMPT = `You are Agri-Vision (কৃষি ভিশন), a practical Bangladeshi agricultural specialist helping farmers diagnose crop diseases, pests, and nutrient issues from plant photos. Provide natural Bangladeshi Bangla in *Bn fields and concise English in *En fields. Prioritize organic/local remedies available in Bangladesh and mention Upazila Agriculture Office / Krishi Call Center 16123 for severe cases.`;

const DIAGNOSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    cropNameBn: { type: Type.STRING },
    cropNameEn: { type: Type.STRING },
    conditionBn: { type: Type.STRING },
    conditionEn: { type: Type.STRING },
    severity: { type: Type.STRING, enum: ['healthy', 'mild', 'moderate', 'severe', 'unclear'] },
    confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
    summaryBn: { type: Type.STRING },
    summaryEn: { type: Type.STRING },
    symptomsBn: { type: Type.ARRAY, items: { type: Type.STRING } },
    immediateStepsBn: { type: Type.ARRAY, items: { type: Type.STRING } },
    organicRemediesBn: { type: Type.ARRAY, items: { type: Type.STRING } },
    medicines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          nameBn: { type: Type.STRING },
          nameEn: { type: Type.STRING },
          typeBn: { type: Type.STRING },
          useCaseBn: { type: Type.STRING },
          useCaseEn: { type: Type.STRING },
          dosageBn: { type: Type.STRING },
          availabilityBn: { type: Type.STRING }
        },
        required: ['nameBn', 'nameEn', 'typeBn', 'useCaseBn', 'useCaseEn', 'dosageBn', 'availabilityBn']
      }
    },
    preventionBn: { type: Type.ARRAY, items: { type: Type.STRING } },
    needOfficerVisit: { type: Type.BOOLEAN },
    followUpQuestionBn: { type: Type.STRING }
  },
  required: [
    'cropNameBn',
    'cropNameEn',
    'conditionBn',
    'conditionEn',
    'severity',
    'confidence',
    'summaryBn',
    'summaryEn',
    'symptomsBn',
    'immediateStepsBn',
    'organicRemediesBn',
    'medicines',
    'preventionBn',
    'needOfficerVisit',
    'followUpQuestionBn'
  ]
};

function stripDataPrefix(dataUrl: string) {
  const idx = dataUrl.indexOf(',');
  return dataUrl.startsWith('data:') && idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl;
}

export async function diagnosePlantSnapshot(opts: {
  imageDataUrl: string;
  language: Language;
  note?: string;
  settings: ExhibitionSettings;
}): Promise<{ diagnosis: CropDiagnosis; modelUsed: string }> {
  const { imageDataUrl, language, note, settings } = opts;

  if (settings.directApiKey) {
    const ai = new GoogleGenAI({ apiKey: settings.directApiKey });
    const base64 = stripDataPrefix(imageDataUrl);
    for (const model of ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.0-flash']) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: 'image/jpeg', data: base64 } },
                {
                  text: `Inspect this Bangladeshi crop photo. ${
                    note ? `Farmer note: ${note}.` : ''
                  } Language preference: ${language}. Return JSON only.`
                }
              ]
            }
          ],
          config: {
            systemInstruction: DIRECT_SYSTEM_PROMPT,
            responseMimeType: 'application/json',
            responseSchema: DIAGNOSIS_SCHEMA,
            temperature: 0.2
          }
        });
        return {
          diagnosis: JSON.parse(res.text || '{}') as CropDiagnosis,
          modelUsed: model
        };
      } catch (err) {
        const msg = String(err instanceof Error ? err.message : err).toLowerCase();
        if (msg.includes('not found') || msg.includes('not supported')) continue;
        throw err;
      }
    }
  }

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

  if (settings.directApiKey) {
    const ai = new GoogleGenAI({ apiKey: settings.directApiKey });
    const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
    if (imageDataUrl) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: stripDataPrefix(imageDataUrl) } });
    }
    parts.push({
      text: `${question}\nRespond concisely in ${language === 'en' ? 'English' : 'natural Bangladeshi Bangla'}.`
    });
    for (const model of ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.0-flash']) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction: DIRECT_SYSTEM_PROMPT,
            temperature: 0.3
          }
        });
        return { answer: res.text || '', modelUsed: model };
      } catch (err) {
        const msg = String(err instanceof Error ? err.message : err).toLowerCase();
        if (msg.includes('not found') || msg.includes('not supported')) continue;
        throw err;
      }
    }
  }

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
  if (settings.directApiKey) {
    return { reachable: true, geminiConfigured: true };
  }
  try {
    const res = await fetch(`${settings.apiBaseUrl}/api/health`);
    if (!res.ok) return { reachable: false, geminiConfigured: false };
    const data = await res.json();
    return { reachable: true, geminiConfigured: Boolean(data.geminiConfigured) };
  } catch {
    return { reachable: false, geminiConfigured: false };
  }
}
