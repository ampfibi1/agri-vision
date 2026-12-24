import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

// dotenv never overwrites a variable that is already set, so the priority is:
// real environment (Render, Docker, shell) > server/.env > root .env.
dotenv.config({ path: path.join(REPO_ROOT, 'server/.env'), quiet: true });
dotenv.config({ path: path.join(REPO_ROOT, '.env'), quiet: true });

export const DEFAULT_RAG_INDEX_PATH = path.resolve(__dirname, '../data/rag/index.json');
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;

function str(value, fallback = '') {
  return (value || '').trim() || fallback;
}

/**
 * Parse the 0..1 confidence gate. Anything else (a typo, "75", "75%") falls back
 * to the default: a NaN threshold would let every low-confidence result through.
 */
export function parseThreshold(value) {
  const text = str(value);
  if (!text) return DEFAULT_CONFIDENCE_THRESHOLD;
  const n = Number(text);
  if (Number.isFinite(n) && n > 0 && n <= 1) return n;
  console.warn(
    `[config] VISION_CONFIDENCE_THRESHOLD="${text}" is not a number between 0 and 1; using ${DEFAULT_CONFIDENCE_THRESHOLD}.`
  );
  return DEFAULT_CONFIDENCE_THRESHOLD;
}

export function getConfig(env = process.env) {
  const diagnoseModel = str(env.GEMINI_DIAGNOSE_MODEL, 'gemini-3.8-flash');
  return {
    port: Number(env.PORT || 3001),
    allowedOrigin: str(env.ALLOWED_ORIGIN, '*'),
    geminiApiKey: str(env.GEMINI_API_KEY),
    liveModel: str(env.GEMINI_LIVE_MODEL, 'gemini-4-live'),
    // Male prebuilt voice for the "Tamjid" persona. Other male options: Puck, Fenrir, Orus.
    liveVoice: str(env.GEMINI_LIVE_VOICE, 'Charon'),
    diagnoseModel,
    // Section 5: RAG
    embeddingModel: str(env.GEMINI_EMBEDDING_MODEL, 'gemini-embedding-2'),
    // Relative paths are resolved from the repo root, whatever the working directory is.
    ragIndexPath: env.RAG_INDEX_PATH ? path.resolve(REPO_ROOT, env.RAG_INDEX_PATH.trim()) : DEFAULT_RAG_INDEX_PATH,
    // Section 6: vision tool. VISION_MODEL_URL points at a dedicated classifier
    // (EfficientNet / ViT / YOLOv8 service). Without it, Gemini vision is used.
    visionModelUrl: str(env.VISION_MODEL_URL),
    visionModelApiKey: str(env.VISION_MODEL_API_KEY),
    visionModel: str(env.GEMINI_VISION_MODEL, diagnoseModel),
    visionConfidenceThreshold: parseThreshold(env.VISION_CONFIDENCE_THRESHOLD)
  };
}

/** Split ALLOWED_ORIGIN into a list, or return null when every origin is allowed. */
export function allowedOrigins(allowedOrigin = '*') {
  const list = String(allowedOrigin)
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return !list.length || list.includes('*') ? null : list;
}
