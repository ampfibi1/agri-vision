import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(__dirname, '../../.env');
const localEnv = path.resolve(__dirname, '../.env');

dotenv.config({ path: rootEnv, quiet: true });
dotenv.config({ path: localEnv, override: true, quiet: true });

export const DEFAULT_RAG_INDEX_PATH = path.resolve(__dirname, '../data/rag/index.json');

export function getConfig() {
  return {
    port: Number(process.env.PORT || 3001),
    allowedOrigin: process.env.ALLOWED_ORIGIN || '*',
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    liveModel: process.env.GEMINI_LIVE_MODEL || 'gemini-4-live',
    // Male prebuilt voice for the "Tamjid" persona. Other male options: Puck, Fenrir, Orus.
    liveVoice: (process.env.GEMINI_LIVE_VOICE || 'Charon').trim(),
    diagnoseModel: process.env.GEMINI_DIAGNOSE_MODEL || 'gemini-3.8-flash',
    // Section 5: RAG
    embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
    ragIndexPath: process.env.RAG_INDEX_PATH || DEFAULT_RAG_INDEX_PATH,
    // Section 6: vision tool. VISION_MODEL_URL points at a dedicated classifier
    // (EfficientNet / ViT / YOLOv8 service). Without it, Gemini vision is used.
    visionModelUrl: (process.env.VISION_MODEL_URL || '').trim(),
    visionModelApiKey: (process.env.VISION_MODEL_API_KEY || '').trim(),
    visionModel: process.env.GEMINI_VISION_MODEL || process.env.GEMINI_DIAGNOSE_MODEL || 'gemini-3.8-flash',
    visionConfidenceThreshold: Number(process.env.VISION_CONFIDENCE_THRESHOLD || 0.75)
  };
}
