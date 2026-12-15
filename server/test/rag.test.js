import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chunkDocument, chunkText, estimateTokens } from '../src/rag/chunker.js';
import { KnowledgeBase } from '../src/rag/knowledgeBase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures/corpus');

function fixtureKb(opts = {}) {
  const chunks = fs
    .readdirSync(FIXTURES)
    .flatMap((f) => chunkDocument(fs.readFileSync(path.join(FIXTURES, f), 'utf8'), { docId: f }));
  return new KnowledgeBase({ chunks, ...opts });
}

describe('RAG chunker', () => {
  it('produces 400-600 token chunks with ~15% overlap and full metadata', () => {
    const sentence = 'Rice blast lesions are spindle shaped with grey centres and brown margins on the leaf blade. ';
    const body = Array.from({ length: 120 }, (_, i) => `${i}: ${sentence}`).join('');
    const doc = `---\ncrop: rice\ndisease_or_pest: blast\ngrowth_stage: tillering\nregion: Bangladesh\nsource_title: Test\nyear: 2024\n---\n${body}`;
    const chunks = chunkDocument(doc, { docId: 't' });
    assert.ok(chunks.length >= 4);
    for (const c of chunks.slice(0, -1)) {
      assert.ok(c.tokenEstimate >= 400 && c.tokenEstimate <= 600, `chunk size ${c.tokenEstimate}`);
    }
    // overlap: the start of chunk n+1 repeats the tail of chunk n
    const firstSentenceOfSecond = chunks[1].text.split(/(?<=\.)\s+/)[0];
    assert.ok(chunks[0].text.includes(firstSentenceOfSecond));
    for (const key of ['crop', 'disease_or_pest', 'growth_stage', 'region', 'source_title', 'year']) {
      assert.ok(chunks[0].metadata[key], `metadata ${key}`);
    }
  });

  it('estimates Bangla tokens and splits on দাঁড়ি', () => {
    assert.ok(estimateTokens('ধানের ব্লাস্ট রোগ') > 0);
    const chunks = chunkText('ধানের পাতায় দাগ দেখা যায়। '.repeat(300));
    assert.ok(chunks.length > 1);
  });
});

describe('Agricultural knowledge base (Section 8 check 3: RAG grounding)', () => {
  it('known crop disease returns verified passage with source citation', async () => {
    const res = await fixtureKb().query({ crop: 'rice', topic: 'blast fungicide dosage' });
    assert.equal(res.status, 'ok');
    assert.match(res.results[0].source_title, /Rice Blast/);
    assert.match(res.results[0].text, /FIXTURE-DOSE-1/);
    assert.equal(res.results[0].crop, 'rice');
  });

  it('Bangla crop name is normalised', async () => {
    const res = await fixtureKb().query({ crop: 'ধান', topic: 'blast' });
    assert.equal(res.status, 'ok');
  });

  it('unknown fictional chemical triggers the safe fallback', async () => {
    const res = await fixtureKb().query({ crop: 'rice', topic: 'Zyntraflox 40EC dose for blast' });
    assert.equal(res.status, 'no_verified_match');
    assert.deepEqual(res.unknown_terms, ['zyntraflox', '40ec']);
    assert.match(res.message, /16123/);
    assert.equal(res.results.length, 0);
  });

  it('disease not in corpus for that crop triggers the safe fallback', async () => {
    const res = await fixtureKb().query({ crop: 'potato', topic: 'blast' });
    assert.equal(res.status, 'no_verified_match');
  });

  it('empty corpus always falls back', async () => {
    const res = await new KnowledgeBase({ chunks: [] }).query({ crop: 'rice', topic: 'blast' });
    assert.equal(res.status, 'no_verified_match');
    assert.equal(res.reason, 'corpus_empty');
  });

  it('hybrid search uses dense vectors when the index has embeddings', async () => {
    const base = fixtureKb();
    const chunks = base.chunks.map((c) => ({
      ...c,
      embedding: c.metadata.crop === 'rice' ? [1, 0] : [0, 1]
    }));
    let embedded = null;
    const kb = new KnowledgeBase({
      chunks,
      embedQuery: async (text) => {
        embedded = text;
        return [1, 0];
      }
    });
    const res = await kb.query({ crop: 'rice', topic: 'spindle shaped grey spots' });
    assert.equal(res.status, 'ok');
    assert.match(embedded, /rice/);
  });
});
