/**
 * `diagnose_crop_disease` tool (Section 6).
 *
 * Runs a crop-disease classifier on the latest high-resolution still frame and
 * applies the confidence gate:
 *   - confidence >= threshold (0.75): return { disease_name, confidence, severity }
 *     and immediately query the verified knowledge base for treatment.
 *   - confidence <  threshold: return { status: "low_confidence", confidence }
 *     so the assistant asks for a closer, sharper, better-lit view.
 *
 * In a live session an `examination` is passed: each call then examines ONE
 * leaf and the disease is only confirmed after 5-6 leaves agree (see
 * examination.js). The REST endpoint uses the single-image gate above.
 *
 * Classifier backends:
 *   1. VISION_MODEL_URL set -> POST to a dedicated CV model service
 *      (EfficientNet / ViT / YOLOv8). Expected response JSON:
 *      { disease_name: string, confidence: number 0..1, severity?: string }
 *   2. Otherwise -> Gemini vision with a structured, numeric-confidence schema.
 */

import { createGenerator } from '../generate.js';
import { normalizeCrop } from '../rag/knowledgeBase.js';
import { isHealthyFinding } from './examination.js';

/** A farmer is waiting on a live call: give up rather than hang the conversation. */
const CLASSIFY_TIMEOUT_MS = 20000;
/** Shorter per model, because a slow one is followed by a fallback. */
const GEMINI_ATTEMPT_TIMEOUT_MS = 12000;

export const VISION_RESULT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    crop_detected: { type: 'STRING', description: 'Crop visible in the image, in English' },
    disease_name: {
      type: 'STRING',
      description: 'Most likely disease, pest or deficiency in English, or "healthy", or "unclear"'
    },
    confidence: {
      type: 'NUMBER',
      description:
        'Calibrated probability 0.0-1.0 that disease_name is correct. Use below 0.5 for blurry, dark, distant or ambiguous images.'
    },
    severity: { type: 'STRING', enum: ['healthy', 'mild', 'moderate', 'severe', 'unclear'] },
    image_quality: { type: 'STRING', enum: ['good', 'blurry', 'too_dark', 'too_far', 'no_plant'] }
  },
  required: ['disease_name', 'confidence', 'severity', 'image_quality']
};

const VISION_PROMPT = (cropType, notes) =>
  `You are a plant pathology image classifier for Bangladeshi crops. Classify the single most likely disease, pest or nutrient deficiency on this ${
    cropType || 'crop'
  } plant.${notes ? ` Farmer-reported symptoms: ${notes}.` : ''}
Be strict about image quality: if the leaf is blurry, dark, far away or not visible, set image_quality accordingly and confidence below 0.5.
Return JSON only.`;

function clamp01(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

export async function classifyWithGemini({
  ai,
  model,
  generate = createGenerator(),
  imageBase64,
  mimeType,
  cropType,
  symptomNotes
}) {
  const { value, modelUsed } = await generate({
    ai,
    model,
    contents: [
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType: mimeType || 'image/jpeg', data: imageBase64 } },
          { text: VISION_PROMPT(cropType, symptomNotes) }
        ]
      }
    ],
    config: { responseMimeType: 'application/json', responseSchema: VISION_RESULT_SCHEMA, temperature: 0 },
    timeoutMs: GEMINI_ATTEMPT_TIMEOUT_MS,
    parse: (text) => {
      const parsed = JSON.parse(text);
      if (!parsed?.disease_name) throw new Error('The model returned an incomplete leaf result.');
      return parsed;
    }
  });
  return { ...value, backend: `gemini:${modelUsed}` };
}

export async function classifyWithEndpoint({ url, apiKey, imageBase64, mimeType, cropType, fetchImpl = fetch }) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify({ image_base64: imageBase64, mime_type: mimeType || 'image/jpeg', crop_type: cropType }),
    signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Vision model endpoint returned ${res.status}`);
  const data = await res.json();
  return { ...data, backend: 'endpoint' };
}

/**
 * @param {object} args          tool args from Gemini: { crop_type, symptom_notes }
 * @param {object} deps
 * @param {Function} deps.getImage    async () => { data: base64, mimeType } | null  (latest hi-res frame)
 * @param {Function} deps.classify    async ({ imageBase64, mimeType, cropType, symptomNotes }) => raw result
 * @param {object}   deps.knowledgeBase  KnowledgeBase instance (for the >= threshold RAG hand-off)
 * @param {number}   [deps.threshold=0.75]
 */
export async function diagnoseCropDisease(
  args = {},
  { getImage, classify, knowledgeBase, threshold = 0.75, examination = null }
) {
  const cropType = String(args.crop_type || '').trim();
  const symptomNotes = String(args.symptom_notes || '').trim();

  // Doctor-style flow: a new examination starts when asked, when the crop
  // changes, or after the previous one reached a conclusion.
  if (
    examination &&
    (args.start_new_examination === true ||
      examination.concluded ||
      // "rice", "paddy" and "ধান" are the same crop: do not throw away checked leaves.
      (cropType && examination.cropType && normalizeCrop(cropType) !== normalizeCrop(examination.cropType)))
  ) {
    examination.reset(cropType);
  }
  if (examination && !examination.cropType) examination.cropType = cropType;

  const image = await getImage();
  if (!image?.data) {
    return {
      status: 'no_image',
      message:
        'No camera frame is available. Ask the farmer to turn on the camera and point it at the affected leaf.'
    };
  }

  let raw;
  try {
    raw = await classify({ imageBase64: image.data, mimeType: image.mimeType, cropType, symptomNotes });
  } catch (err) {
    console.error('[vision] classifier error:', err);
    return {
      status: 'error',
      message:
        'The diagnosis model could not process the image. Do not guess a disease. Ask the farmer to try again or contact their Upazila Agriculture Officer / 16123.'
    };
  }

  if (examination) {
    const imageKey = `${image.data.length}:${image.data.slice(-64)}`;
    const step = examination.addLeaf(raw, imageKey);
    if (step.status !== 'ok') return step;
    const result = { ...step, model: raw.backend || 'unknown' };
    if (result.disease_name === 'healthy') return result;
    const treatment = knowledgeBase
      ? await knowledgeBase.query({ crop: cropType || raw.crop_detected || '', topic: result.disease_name })
      : null;
    return { ...result, verified_treatment: treatment };
  }

  const confidence = Number(clamp01(raw.confidence).toFixed(2));
  const healthy = isHealthyFinding(raw.disease_name, cropType);
  const diseaseName = healthy ? 'healthy' : String(raw.disease_name || 'unclear');

  // Written as !(>=) so an invalid threshold rejects instead of letting everything pass.
  if (!(confidence >= threshold) || diseaseName.toLowerCase() === 'unclear') {
    return {
      status: 'low_confidence',
      confidence,
      image_quality: raw.image_quality || 'unknown',
      instruction:
        'Do not name a disease or prescribe treatment. Ask the farmer to hold the camera steady in bright daylight, move closer to the affected leaf, and then try the diagnosis again.'
    };
  }

  const result = {
    status: 'ok',
    disease_name: diseaseName,
    confidence,
    severity: raw.severity || 'unclear',
    model: raw.backend || 'unknown'
  };

  if (healthy) return result;

  // Confidence passed: immediately fetch verified treatment from the RAG layer.
  const treatment = knowledgeBase
    ? await knowledgeBase.query({ crop: cropType || raw.crop_detected || '', topic: diseaseName })
    : null;
  return { ...result, verified_treatment: treatment };
}
