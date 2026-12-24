import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Modality } from '@google/genai';
import {
  AGRI_VISION_SYSTEM_INSTRUCTION,
  DIAGNOSIS_JSON_SCHEMA,
  buildSnapshotPrompt
} from './prompts.js';
import { allowedOrigins } from './config.js';
import { parseDiagnosis } from './diagnosis.js';
import { loadKnowledgeBase } from './rag/knowledgeBase.js';
import { createEmbedder } from './rag/embeddings.js';
import { classifyWithEndpoint, classifyWithGemini, diagnoseCropDisease } from './vision_tools/diagnoseCropDisease.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

function stripDataUrlPrefix(base64OrDataUrl = '') {
  const trimmed = String(base64OrDataUrl).trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1);
  }
  return trimmed;
}

function defaultCreateAiClient(apiKey, apiVersion) {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { httpOptions: { apiVersion } } : {})
  });
}

function isModelNotFoundError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('not found') || msg.includes('is not supported') || err?.status === 404;
}

/** Overloaded, rate limited or briefly broken: another model may still answer. */
function isTransientError(err) {
  return [429, 500, 502, 503, 504].includes(Number(err?.status));
}

/** Tried in order after the configured model. */
const FALLBACK_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const GENERATE_TIMEOUT_MS = 45000;
const IMAGE_MIME_RE = /^image\/(jpeg|png|webp|heic|heif)$/;

function imageMimeType(value) {
  return typeof value === 'string' && IMAGE_MIME_RE.test(value) ? value : 'image/jpeg';
}

/**
 * Ask the configured model, moving on to a fallback when a model is missing,
 * busy, or returns something `parse` rejects.
 */
async function generateWithFallback({ ai, model: preferred, contents, config, parse }) {
  let lastError = null;
  for (const model of new Set([preferred, ...FALLBACK_MODELS])) {
    let response;
    try {
      response = await ai.models.generateContent({
        model,
        contents,
        config: { ...config, httpOptions: { timeout: GENERATE_TIMEOUT_MS } }
      });
    } catch (err) {
      lastError = err;
      if (isModelNotFoundError(err) || isTransientError(err)) continue;
      break;
    }
    try {
      return { value: parse(response.text || ''), modelUsed: model };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/** Log the upstream details, but send the phone only a short message and a code. */
function sendAiError(res, tag, err, message, code) {
  console.error(`[${tag}] error:`, err);
  if ([429, 503].includes(Number(err?.status))) {
    return res.status(503).json({ error: 'The AI service is busy. Please try again in a minute.', code: 'AI_BUSY' });
  }
  return res.status(502).json({ error: message, code });
}

/** Build the shared AI services (RAG knowledge base + vision classifier). */
export function createServices({ config, createAiClient = defaultCreateAiClient, knowledgeBase } = {}) {
  const kb =
    knowledgeBase ||
    loadKnowledgeBase(config.ragIndexPath, {
      embedQuery: config.geminiApiKey
        ? (text, model) => createEmbedder(createAiClient(config.geminiApiKey), model).embedQuery(text)
        : null
    });

  const classify = (args) =>
    config.visionModelUrl
      ? classifyWithEndpoint({ url: config.visionModelUrl, apiKey: config.visionModelApiKey, ...args })
      : classifyWithGemini({ ai: createAiClient(config.geminiApiKey), model: config.visionModel, ...args });

  return { knowledgeBase: kb, classify };
}

export function createApp({
  config,
  createAiClient = defaultCreateAiClient,
  clientDistPath = DEFAULT_CLIENT_DIST,
  services = createServices({ config, createAiClient })
}) {
  const app = express();
  app.locals.services = services;

  app.use(
    cors({
      origin: allowedOrigins(config.allowedOrigin) || true,
      methods: ['GET', 'POST', 'OPTIONS']
    })
  );
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'agri-vision-server',
      geminiConfigured: Boolean(config.geminiApiKey),
      liveModel: config.liveModel,
      diagnoseModel: config.diagnoseModel,
      liveProxy: '/api/live',
      knowledgeBaseChunks: services.knowledgeBase.size,
      visionBackend: config.visionModelUrl ? 'endpoint' : 'gemini',
      timestamp: new Date().toISOString()
    });
  });

  app.post('/api/live-token', async (req, res) => {
    if (!config.geminiApiKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
        code: 'MISSING_API_KEY'
      });
    }

    try {
      const language = req.body?.language === 'en' ? 'en' : 'bn';
      const cropHint = typeof req.body?.cropHint === 'string' ? req.body.cropHint.slice(0, 80).trim() : '';
      const requestedModel =
        typeof req.body?.model === 'string' && req.body.model.trim()
          ? req.body.model.trim()
          : config.liveModel;

      // Legacy path for APKs <= v1.0.4 that connect to Gemini directly. New
      // clients use the /api/live WebSocket proxy so tools run on the server.
      // Ephemeral tokens only work with v1beta:
      // https://ai.google.dev/gemini-api/docs/live-api/ephemeral-tokens
      const ai = createAiClient(config.geminiApiKey, 'v1beta');
      const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

      const extraContext = [
        language === 'en'
          ? 'The farmer prefers English responses unless they speak Bangla.'
          : 'The farmer prefers Bangladeshi Bangla responses unless they speak English.',
        cropHint ? `Selected crop focus: ${cropHint}.` : ''
      ]
        .filter(Boolean)
        .join(' ');

      const candidateLiveModels = [
        ...new Set([requestedModel, 'gemini-3.8-live', 'gemini-2.5-flash-native-audio-preview-12-2025'])
      ];

      let lastLiveError = null;
      for (const model of candidateLiveModels) {
        try {
          const tokenResponse = await ai.authTokens.create({
            config: {
              uses: 1,
              expireTime,
              newSessionExpireTime,
              liveConnectConstraints: {
                model: `models/${model}`,
                config: {
                  responseModalities: [Modality.AUDIO],
                  systemInstruction: `${AGRI_VISION_SYSTEM_INSTRUCTION}\n\n${extraContext}`,
                  inputAudioTranscription: {},
                  outputAudioTranscription: {},
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: {
                        voiceName: config.liveVoice || 'Charon'
                      }
                    }
                  }
                }
              }
            }
          });

          return res.json({
            token: tokenResponse.name,
            model,
            apiVersion: 'v1beta',
            expiresAt: expireTime
          });
        } catch (err) {
          lastLiveError = err;
          if (isModelNotFoundError(err)) {
            continue;
          }
          break;
        }
      }

      throw lastLiveError || new Error('Failed to mint ephemeral Gemini Live token.');
    } catch (err) {
      return sendAiError(res, 'live-token', err, 'Could not start a live session.', 'LIVE_TOKEN_ERROR');
    }
  });

  app.post('/api/diagnose', async (req, res) => {
    if (!config.geminiApiKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
        code: 'MISSING_API_KEY'
      });
    }

    const rawImage = req.body?.imageBase64;
    const mimeType = imageMimeType(req.body?.mimeType);
    const language = req.body?.language === 'en' ? 'en' : 'bn';
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 600) : '';

    if (!rawImage || typeof rawImage !== 'string') {
      return res.status(400).json({
        error: 'imageBase64 is required for crop diagnosis.',
        code: 'INVALID_INPUT'
      });
    }

    const imageData = stripDataUrlPrefix(rawImage);
    if (!imageData) {
      return res.status(400).json({
        error: 'imageBase64 cannot be empty.',
        code: 'INVALID_INPUT'
      });
    }

    try {
      const { value: diagnosis, modelUsed } = await generateWithFallback({
        ai: createAiClient(config.geminiApiKey),
        model: config.diagnoseModel,
        contents: [
          {
            role: 'user',
            parts: [{ inlineData: { mimeType, data: imageData } }, { text: buildSnapshotPrompt(language, note) }]
          }
        ],
        config: {
          systemInstruction: AGRI_VISION_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: DIAGNOSIS_JSON_SCHEMA,
          temperature: 0.2
        },
        parse: parseDiagnosis
      });
      return res.json({ diagnosis, modelUsed });
    } catch (err) {
      return sendAiError(res, 'diagnose', err, 'Crop diagnosis failed.', 'DIAGNOSIS_ERROR');
    }
  });

  app.post('/api/ask', async (req, res) => {
    if (!config.geminiApiKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
        code: 'MISSING_API_KEY'
      });
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 2000) : '';
    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? stripDataUrlPrefix(req.body.imageBase64) : '';
    const mimeType = imageMimeType(req.body?.mimeType);
    const language = req.body?.language === 'en' ? 'en' : 'bn';

    if (!question && !imageBase64) {
      return res.status(400).json({
        error: 'Provide a question or an image.',
        code: 'INVALID_INPUT'
      });
    }

    const parts = [];
    if (imageBase64) {
      parts.push({ inlineData: { mimeType, data: imageBase64 } });
    }
    parts.push({
      text:
        question ||
        (language === 'en'
          ? 'Please inspect this plant and explain what issue you see and how to treat it.'
          : 'এই গাছটি দেখে কী সমস্যা হয়েছে এবং করণীয় কী তা সহজ বাংলায় বলুন।')
    });

    try {
      const { value: answer, modelUsed } = await generateWithFallback({
        ai: createAiClient(config.geminiApiKey),
        model: config.diagnoseModel,
        contents: [{ role: 'user', parts }],
        config: { systemInstruction: AGRI_VISION_SYSTEM_INSTRUCTION, temperature: 0.3 },
        parse: (text) => {
          if (!text.trim()) throw new Error('The model returned an empty answer.');
          return text;
        }
      });
      return res.json({ answer, modelUsed });
    } catch (err) {
      return sendAiError(res, 'ask', err, 'Failed to answer farmer question.', 'ASK_ERROR');
    }
  });

  // Section 5: direct access to the verified knowledge base (same gate as the live tool).
  app.post('/api/knowledge/query', async (req, res) => {
    const crop = typeof req.body?.crop === 'string' ? req.body.crop.slice(0, 60) : '';
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.slice(0, 300) : '';
    if (!topic.trim()) {
      return res.status(400).json({ error: 'topic is required.', code: 'INVALID_INPUT' });
    }
    try {
      return res.json(await services.knowledgeBase.query({ crop, topic }));
    } catch (err) {
      console.error('[knowledge] error:', err);
      return res.status(500).json({ error: 'Knowledge base query failed.', code: 'RAG_ERROR' });
    }
  });

  // Section 6: run the vision tool on an uploaded still (same confidence gate as the live tool).
  app.post('/api/vision/diagnose', async (req, res) => {
    if (!config.geminiApiKey && !config.visionModelUrl) {
      return res.status(503).json({ error: 'No vision model is configured on the server.', code: 'MISSING_API_KEY' });
    }
    const imageData = stripDataUrlPrefix(typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '');
    if (!imageData) {
      return res.status(400).json({ error: 'imageBase64 is required.', code: 'INVALID_INPUT' });
    }
    try {
      const result = await diagnoseCropDisease(
        { crop_type: req.body?.cropType, symptom_notes: req.body?.symptomNotes },
        {
          getImage: async () => ({ data: imageData, mimeType: imageMimeType(req.body?.mimeType) }),
          classify: services.classify,
          knowledgeBase: services.knowledgeBase,
          threshold: config.visionConfidenceThreshold ?? 0.75
        }
      );
      return res.json(result);
    } catch (err) {
      return sendAiError(res, 'vision', err, 'Leaf check failed.', 'VISION_ERROR');
    }
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route.', code: 'NOT_FOUND' }));

  if (clientDistPath && fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (_req, res) => res.sendFile(path.join(clientDistPath, 'index.html')));
  }

  // Bad JSON and oversized photos: answer in JSON instead of Express's HTML error page.
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error('[server] error:', err);
    return res.status(status).json({
      error: status === 413 ? 'The photo is too large.' : status === 500 ? 'Server error.' : 'Invalid request.',
      code: status === 413 ? 'IMAGE_TOO_LARGE' : status === 500 ? 'SERVER_ERROR' : 'INVALID_INPUT'
    });
  });

  return app;
}
