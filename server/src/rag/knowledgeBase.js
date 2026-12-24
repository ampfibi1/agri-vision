/**
 * Authoritative agricultural knowledge base (Section 5).
 *
 * Hybrid retrieval: BM25 keyword search + dense vector similarity (when the
 * index was built with embeddings), fused with Reciprocal Rank Fusion.
 *
 * Zero-hallucination gate: if nothing in the verified corpus clearly matches
 * the request, the tool returns `no_verified_match` and the model is told to
 * say so and refer the farmer to their local agriculture officer / 16123.
 */

import fs from 'node:fs';
import { Bm25Index, tokenize } from './bm25.js';

/**
 * No verified passage matched. Per the owner's choice, the assistant then gives
 * the commonly used treatment from its own knowledge, clearly labelled as
 * general guidance, with label-dose, safety and referral reminders.
 */
export const SAFE_FALLBACK_MESSAGE =
  'No verified manual passage matched. You may give the treatment commonly used in Bangladesh from your own knowledge: ' +
  'the medicine (active ingredient and product type), dose per litre of water (or per decimal/bigha), how often to apply, ' +
  'and the waiting period before harvest. Say clearly that this is general guidance, not from a verified manual, and that ' +
  'the farmer must follow the dose printed on the product label. Mention organic or cultural steps first when they help. ' +
  'Remind them to wear a mask and gloves, and to call the Krishi Call Center 16123 or the Upazila Agriculture Officer if the ' +
  'problem spreads or does not improve within a week. Never invent details about a product you do not recognise.';

export const UNKNOWN_PRODUCT_MESSAGE =
  'The farmer named a product or term that is not in the verified manuals. If you do not recognise it with confidence, ' +
  'say so honestly and do not invent a dose or use for it; suggest checking the product label or calling 16123. ' +
  'You may still recommend a commonly used treatment for the disease itself, labelled as general guidance.';

export const SAFE_FALLBACK_MESSAGE_BN =
  'যাচাইকৃত কৃষি নির্দেশিকায় এ বিষয়ে তথ্য নেই, তাই সাধারণ পরামর্শ দেওয়া হচ্ছে। ঔষধের প্যাকেটে লেখা মাত্রা মেনে চলুন, মাস্ক ও গ্লাভস পরুন, এবং সমস্যা না কমলে কৃষি কল সেন্টার ১৬১২৩ বা উপজেলা কৃষি অফিসারের সাথে যোগাযোগ করুন।';

/** Crop aliases so "paddy", "ধান" and "rice" all match a chunk tagged "rice". */
const CROP_ALIASES = {
  // Listed before potato so "sweet potato" does not get potato treatments.
  'sweet potato': ['sweet potato', 'মিষ্টি আলু'],
  // Aman/Aus/Boro are rice seasons; "আমন" would otherwise look like "আম" (mango).
  rice: ['rice', 'paddy', 'dhan', 'aman', 'aus', 'boro', 'ধান', 'আমন', 'আউশ', 'বোরো'],
  tomato: ['tomato', 'টমেটো'],
  potato: ['potato', 'আলু'],
  brinjal: ['brinjal', 'eggplant', 'aubergine', 'বেগুন'],
  chili: ['chili', 'chilli', 'pepper', 'মরিচ'],
  gourd: ['gourd', 'cucumber', 'bottle gourd', 'লাউ', 'শসা'],
  mango: ['mango', 'আম'],
  jute: ['jute', 'পাট'],
  wheat: ['wheat', 'গম'],
  maize: ['maize', 'corn', 'ভুট্টা']
};

/** Words that describe the request rather than name a disease/chemical. */
const GENERIC_TERMS = new Set(
  tokenize(
    'treatment treat control manage management dose dosage rate spray spraying apply application ' +
      'medicine pesticide fungicide insecticide fertilizer fertiliser chemical safety interval ' +
      'disease pest problem symptom symptoms cure remedy prevention prevent recommended use ' +
      'much many per litre liter acre hectare bigha water mix day days field plant plants leaf leaves ' +
      'চিকিৎসা দমন ঔষধ ওষুধ কীটনাশক ছত্রাকনাশক সার মাত্রা পরিমাণ স্প্রে রোগ পোকা প্রতিকার প্রতিরোধ গাছ পাতা লিটার শতক বিঘা'
  )
);

export function normalizeCrop(crop = '') {
  const c = String(crop).trim().toLowerCase().normalize('NFC');
  if (!c) return '';
  const words = c.split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  for (const [canonical, aliases] of Object.entries(CROP_ALIASES)) {
    if (aliases.some((a) => matchesAlias(c, words, a.normalize('NFC')))) return canonical;
  }
  return c;
}

/** Whole-word match, allowing English plurals and Bangla case endings (ধানের, আলুর). */
function matchesAlias(phrase, words, alias) {
  if (alias.includes(' ')) return phrase.includes(alias);
  const isBangla = /\p{Script=Bengali}/u.test(alias);
  return words.some((w) => {
    if (w === alias) return true;
    if (!w.startsWith(alias)) return false;
    return (isBangla ? /^(ের|র|ে|এর|গাছ.*)$/u : /^e?s$/).test(w.slice(alias.length));
  });
}

function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function loadIndexFile(indexPath) {
  if (!indexPath || !fs.existsSync(indexPath)) {
    return { version: 1, embeddingModel: null, chunks: [] };
  }
  const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  return {
    version: parsed.version || 1,
    embeddingModel: parsed.embeddingModel || null,
    chunks: Array.isArray(parsed.chunks) ? parsed.chunks : []
  };
}

export class KnowledgeBase {
  /**
   * @param {object} opts
   * @param {Array} opts.chunks  [{ id, text, metadata, embedding? }]
   * @param {Function} [opts.embedQuery] async (text) => number[]  (dense search; optional)
   * @param {number} [opts.minCoverage] fraction of salient query terms a chunk must contain
   * @param {number} [opts.minSimilarity] cosine threshold for dense-only matches
   */
  constructor({ chunks = [], embedQuery = null, minCoverage = 0.5, minSimilarity = 0.7, topK = 3 } = {}) {
    this.chunks = chunks.map((c) => ({
      ...c,
      metadata: { ...c.metadata, crop: normalizeCrop(c.metadata?.crop) }
    }));
    this.byId = new Map(this.chunks.map((c) => [c.id, c]));
    // Index text + metadata so disease names in front matter are searchable.
    this.bm25 = new Bm25Index(
      this.chunks.map((c) => ({
        id: c.id,
        text: `${c.metadata.disease_or_pest || ''} ${c.metadata.growth_stage || ''} ${c.text}`
      }))
    );
    this.vocabulary = new Set(this.bm25.df.keys());
    this.embedQuery = embedQuery;
    this.hasEmbeddings = this.chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length);
    this.minCoverage = minCoverage;
    this.minSimilarity = minSimilarity;
    this.topK = topK;
  }

  get size() {
    return this.chunks.length;
  }

  fallback(reason, extra = {}) {
    return {
      status: 'no_verified_match',
      reason,
      guidance_source: 'general_knowledge',
      message: SAFE_FALLBACK_MESSAGE,
      message_bn: SAFE_FALLBACK_MESSAGE_BN,
      results: [],
      ...extra
    };
  }

  /**
   * Tool entry point for `query_agricultural_knowledge_base`.
   * @param {{ crop: string, topic: string }} args
   */
  async query({ crop = '', topic = '' } = {}) {
    const cropKey = normalizeCrop(crop);
    const topicText = String(topic || '').trim();
    if (!topicText) return this.fallback('empty_topic');
    if (!this.chunks.length) return this.fallback('corpus_empty');

    // Only consider chunks for this crop (or chunks not tied to a crop).
    const cropAliases = new Set(tokenize((CROP_ALIASES[cropKey] || [cropKey]).join(' ')));
    const candidates = this.chunks.filter(
      (c) => !cropKey || !c.metadata.crop || c.metadata.crop === cropKey
    );
    if (!candidates.length) return this.fallback('crop_not_in_corpus', { crop: cropKey });
    const candidateIds = new Set(candidates.map((c) => c.id));

    // Salient terms = topic words that are not crop names or generic request words.
    const salient = [...new Set(tokenize(topicText))].filter(
      (t) => !GENERIC_TERMS.has(t) && !cropAliases.has(t)
    );
    // A specific term the verified corpus has never seen (e.g. an unknown chemical
    // brand) means we cannot ground the answer: refuse rather than guess.
    const unknownTerms = salient.filter((t) => !this.vocabulary.has(t));
    if (unknownTerms.length) {
      return this.fallback('unknown_terms', { unknown_terms: unknownTerms, message: UNKNOWN_PRODUCT_MESSAGE });
    }

    const searchText = salient.length ? salient.join(' ') : topicText;
    const bm25Hits = this.bm25
      // Rank every chunk before filtering, so other crops cannot crowd this one out.
      .search(searchText, this.chunks.length)
      .filter((h) => candidateIds.has(h.id))
      .filter((h) => !salient.length || h.matchedTerms.length / salient.length >= this.minCoverage);

    let denseHits = [];
    if (this.hasEmbeddings && this.embedQuery) {
      try {
        const qVec = await this.embedQuery(`${cropKey} ${topicText}`.trim());
        denseHits = candidates
          .filter((c) => Array.isArray(c.embedding))
          .map((c) => ({ id: c.id, score: cosine(qVec, c.embedding) }))
          .filter((h) => h.score >= this.minSimilarity)
          .sort((a, b) => b.score - a.score)
          .slice(0, 50);
      } catch (err) {
        console.warn('[rag] dense search unavailable, using keyword search only:', err?.message || err);
      }
    }

    // Reciprocal Rank Fusion.
    const K = 60;
    const fused = new Map();
    bm25Hits.forEach((h, rank) => fused.set(h.id, (fused.get(h.id) || 0) + 1 / (K + rank + 1)));
    denseHits.forEach((h, rank) => fused.set(h.id, (fused.get(h.id) || 0) + 1 / (K + rank + 1)));

    const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, this.topK);
    if (!ranked.length) return this.fallback('no_relevant_chunks');

    return {
      status: 'ok',
      instruction:
        'Answer ONLY from these verified passages. Quote dosages and safety intervals exactly as written, ' +
        'and name the source_title when you give treatment advice. If a detail is not in these passages, say you do not have verified guidance for it.',
      results: ranked.map(([id, score]) => {
        const c = this.byId.get(id);
        return {
          text: c.text,
          source_title: c.metadata.source_title,
          source_url: c.metadata.source_url || '',
          year: c.metadata.year || '',
          crop: c.metadata.crop,
          disease_or_pest: c.metadata.disease_or_pest,
          growth_stage: c.metadata.growth_stage,
          region: c.metadata.region,
          score: Number(score.toFixed(4))
        };
      })
    };
  }
}

/** Build a KnowledgeBase from an index file on disk. */
export function loadKnowledgeBase(indexPath, { embedQuery = null, ...opts } = {}) {
  const index = loadIndexFile(indexPath);
  // Vectors from different models are not comparable: always embed the query
  // with the model the index was built with.
  const embed =
    embedQuery && index.embeddingModel ? (text) => embedQuery(text, index.embeddingModel) : null;
  return new KnowledgeBase({ chunks: index.chunks, embedQuery: embed, ...opts });
}
