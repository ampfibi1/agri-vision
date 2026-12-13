import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(__dirname, '../../.env');
const localEnv = path.resolve(__dirname, '../.env');

dotenv.config({ path: rootEnv });
dotenv.config({ path: localEnv, override: true });

export function getConfig() {
  return {
    port: Number(process.env.PORT || 3001),
    allowedOrigin: process.env.ALLOWED_ORIGIN || '*',
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    liveModel: process.env.GEMINI_LIVE_MODEL || 'gemini-4-live',
    diagnoseModel: process.env.GEMINI_DIAGNOSE_MODEL || 'gemini-3.8-flash'
  };
}
