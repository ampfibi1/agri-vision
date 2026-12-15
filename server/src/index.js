import http from 'node:http';
import { getConfig } from './config.js';
import { createApp, createServices } from './app.js';
import { attachLiveProxy } from './live_api/liveProxy.js';
import { GoogleGenAI } from '@google/genai';

const config = getConfig();
const createAiClient = (apiKey, apiVersion) =>
  new GoogleGenAI({ apiKey, ...(apiVersion ? { httpOptions: { apiVersion } } : {}) });
const services = createServices({ config, createAiClient });
const app = createApp({ config, createAiClient, services });
const server = http.createServer(app);

attachLiveProxy(server, { config, createAiClient, ...services });

server.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[Agri-Vision Server] Listening on http://0.0.0.0:${config.port} (Gemini configured: ${Boolean(
      config.geminiApiKey
    )}, live proxy: /api/live, knowledge base chunks: ${services.knowledgeBase.size})`
  );
});
