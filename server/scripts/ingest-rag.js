#!/usr/bin/env node
/**
 * Build the agricultural RAG index from verified source documents.
 *
 *   npm --prefix server run rag:ingest
 *   npm --prefix server run rag:ingest -- --corpus path/to/corpus --out path/to/index.json --no-embed
 *
 * Each corpus file is a .md or .txt with a front-matter header (see
 * server/data/rag/README.md). Only add text taken from official, verified
 * sources (BARI, BRRI, DAE manuals, approved pesticide labels).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { getConfig } from '../src/config.js';
import { chunkDocument } from '../src/rag/chunker.js';
import { createEmbedder } from '../src/rag/embeddings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const config = getConfig();
const corpusDir = path.resolve(arg('corpus', path.resolve(__dirname, '../data/rag/corpus')));
const outPath = path.resolve(arg('out', config.ragIndexPath));
const noEmbed = process.argv.includes('--no-embed');

const files = fs.existsSync(corpusDir)
  ? fs.readdirSync(corpusDir).filter((f) => /\.(md|txt)$/i.test(f) && f.toLowerCase() !== 'readme.md')
  : [];

const chunks = [];
for (const file of files) {
  const raw = fs.readFileSync(path.join(corpusDir, file), 'utf8');
  const docChunks = chunkDocument(raw, { docId: path.basename(file, path.extname(file)), fallbackTitle: file });
  const missing = ['crop', 'source_title', 'year'].filter((k) => !docChunks[0]?.metadata?.[k]);
  if (missing.length) {
    console.warn(`[ingest] ${file}: missing metadata ${missing.join(', ')}`);
  }
  chunks.push(...docChunks);
  console.log(`[ingest] ${file}: ${docChunks.length} chunks`);
}

let embeddingModel = null;
if (!noEmbed && chunks.length) {
  if (!config.geminiApiKey) {
    console.warn('[ingest] GEMINI_API_KEY not set: building keyword-only index (no dense vectors).');
  } else {
    const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
    const embedder = createEmbedder(ai, config.embeddingModel);
    const vectors = await embedder.embedDocuments(
      chunks.map((c) => ({ text: c.text, title: c.metadata.disease_or_pest || c.metadata.source_title }))
    );
    vectors.forEach((v, i) => {
      chunks[i].embedding = v;
    });
    embeddingModel = config.embeddingModel;
    console.log(`[ingest] embedded ${vectors.length} chunks with ${embeddingModel}`);
  }
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(
  outPath,
  JSON.stringify({ version: 1, builtAt: new Date().toISOString(), embeddingModel, chunks }, null, 0)
);
console.log(`[ingest] wrote ${chunks.length} chunks from ${files.length} files to ${outPath}`);
