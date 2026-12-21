import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Agri-Vision Backend API', () => {
  it('GET /api/health reports configuration status', async () => {
    const app = createApp({
      config: {
        port: 0,
        allowedOrigin: '*',
        geminiApiKey: '',
        liveModel: 'gemini-4-live',
        diagnoseModel: 'gemini-3.8-flash'
      },
      clientDistPath: null
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.geminiConfigured, false);
      assert.equal(body.liveModel, 'gemini-4-live');
    });
  });

  it('POST /api/live-token returns 503 when GEMINI_API_KEY is missing', async () => {
    const app = createApp({
      config: {
        port: 0,
        allowedOrigin: '*',
        geminiApiKey: '',
        liveModel: 'gemini-4-live',
        diagnoseModel: 'gemini-3.8-flash'
      },
      clientDistPath: null
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/live-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: 'bn' })
      });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.code, 'MISSING_API_KEY');
    });
  });

  it('POST /api/live-token mints a v1beta (legacy direct-connect path) ephemeral token when configured', async () => {
    let capturedVersion = null;
    let capturedConfig = null;

    const app = createApp({
      config: {
        port: 0,
        allowedOrigin: '*',
        geminiApiKey: 'test-key-123',
        liveModel: 'gemini-4-live',
        diagnoseModel: 'gemini-3.8-flash'
      },
      createAiClient: (_apiKey, apiVersion) => {
        capturedVersion = apiVersion;
        return {
          authTokens: {
            create: async ({ config }) => {
              capturedConfig = config;
              return { name: 'auth_tokens/mock-ephemeral-token' };
            }
          }
        };
      },
      clientDistPath: null
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/live-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: 'bn', cropHint: 'ধান (Rice)' })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.token, 'auth_tokens/mock-ephemeral-token');
      assert.equal(body.apiVersion, 'v1alpha');
      assert.equal(capturedVersion, 'v1alpha');
      assert.equal(capturedConfig.liveConnectConstraints.model, 'models/gemini-4-live');
    });
  });

  it('POST /api/diagnose validates input and strips data URL prefix with model fallback', async () => {
    const calledModels = [];
    let capturedInlineData = null;

    const sampleDiagnosis = {
      cropNameBn: 'ধান',
      cropNameEn: 'Rice',
      conditionBn: 'পাতা পোড়া রোগ (লিফ ব্লাইট)',
      conditionEn: 'Bacterial Leaf Blight',
      severity: 'moderate',
      confidence: 'high',
      summaryBn: 'ধানের পাতায় হলদে-সাদা দাগ দেখা যাচ্ছে।',
      summaryEn: 'Yellow-white lesions observed on rice leaves.',
      symptomsBn: ['পাতার কিনারা শুকিয়ে যাওয়া'],
      immediateStepsBn: ['জমির অতিরিক্ত পানি সরিয়ে দিন'],
      organicRemediesBn: ['নিম তেল স্প্রে করুন'],
      preventionBn: ['সুষম পটাশ সার ব্যবহার করুন'],
      needOfficerVisit: true,
      followUpQuestionBn: 'নিচের দিকের পাতাগুলোতেও কি একই দাগ আছে?'
    };

    const app = createApp({
      config: {
        port: 0,
        allowedOrigin: '*',
        geminiApiKey: 'test-key-123',
        liveModel: 'gemini-4-live',
        diagnoseModel: 'gemini-3.8-flash'
      },
      createAiClient: () => ({
        models: {
          generateContent: async ({ model, contents }) => {
            calledModels.push(model);
            if (model === 'gemini-3.8-flash') {
              const err = new Error('Model not found');
              err.status = 404;
              throw err;
            }
            capturedInlineData = contents[0].parts[0].inlineData;
            return { text: JSON.stringify(sampleDiagnosis) };
          }
        }
      }),
      clientDistPath: null
    });

    await withServer(app, async (baseUrl) => {
      const badRes = await fetch(`${baseUrl}/api/diagnose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      assert.equal(badRes.status, 400);

      const goodRes = await fetch(`${baseUrl}/api/diagnose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: 'data:image/jpeg;base64,ZmFrZS1qcGVn',
          mimeType: 'image/jpeg',
          language: 'bn',
          note: 'পাতা লাল হয়ে যাচ্ছে'
        })
      });
      assert.equal(goodRes.status, 200);
      const body = await goodRes.json();
      assert.deepEqual(calledModels, ['gemini-3.8-flash', 'gemini-3.6-flash']);
      assert.equal(capturedInlineData.data, 'ZmFrZS1qcGVn');
      assert.equal(body.modelUsed, 'gemini-3.6-flash');
      assert.equal(body.diagnosis.cropNameBn, 'ধান');
    });
  });

  it('POST /api/ask answers farmer questions', async () => {
    const app = createApp({
      config: {
        port: 0,
        allowedOrigin: '*',
        geminiApiKey: 'test-key-123',
        liveModel: 'gemini-4-live',
        diagnoseModel: 'gemini-3.8-flash'
      },
      createAiClient: () => ({
        models: {
          generateContent: async () => ({
            text: 'আক্রান্ত পাতাগুলো তুলে ফেলুন এবং বিকেলে নিমের তেল স্প্রে করুন।'
          })
        }
      }),
      clientDistPath: null
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'টমেটো গাছের পাতা কুঁকড়ে যাচ্ছে কেন?' })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.match(body.answer, /নিমের তেল/);
    });
  });
});

describe('RAG and vision REST endpoints', () => {
  const config = {
    port: 0,
    allowedOrigin: '*',
    geminiApiKey: 'k',
    liveModel: 'gemini-4-live',
    diagnoseModel: 'gemini-3.8-flash',
    visionConfidenceThreshold: 0.75
  };
  const services = {
    knowledgeBase: {
      size: 0,
      query: async () => ({ status: 'no_verified_match', reason: 'corpus_empty', results: [] })
    },
    classify: async () => ({ disease_name: 'blast', confidence: 0.5, severity: 'unclear' })
  };

  it('GET /api/health reports live proxy and knowledge base size', async () => {
    const app = createApp({ config, services, clientDistPath: null });
    await withServer(app, async (baseUrl) => {
      const body = await (await fetch(`${baseUrl}/api/health`)).json();
      assert.equal(body.liveProxy, '/api/live');
      assert.equal(body.knowledgeBaseChunks, 0);
    });
  });

  it('POST /api/knowledge/query returns the safe fallback for an empty corpus', async () => {
    const app = createApp({ config, services, clientDistPath: null });
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/knowledge/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ crop: 'rice', topic: 'blast' })
      });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).status, 'no_verified_match');
    });
  });

  it('POST /api/vision/diagnose applies the confidence gate', async () => {
    const app = createApp({ config, services, clientDistPath: null });
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/vision/diagnose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: 'data:image/jpeg;base64,abcd', cropType: 'rice' })
      });
      const body = await res.json();
      assert.equal(body.status, 'low_confidence');
      assert.equal(body.confidence, 0.5);
    });
  });
});
