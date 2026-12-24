/**
 * Metadata-rich chunker for the agricultural RAG corpus.
 *
 * Spec (Section 5): 400–600 token chunks with ~15% overlap, each chunk carrying
 * crop, disease_or_pest, growth_stage, region, source_title and year metadata.
 *
 * Tokens are estimated (no tokenizer dependency): ~4 characters per token for
 * Latin script and ~2.5 characters per token for Bangla, which tokenises less
 * efficiently. The estimate only needs to keep chunks in the right size band.
 */

export const METADATA_FIELDS = [
  'crop',
  'disease_or_pest',
  'growth_stage',
  'region',
  'source_title',
  'year'
];

export const DEFAULT_CHUNK_OPTIONS = {
  targetTokens: 500,
  minTokens: 400,
  maxTokens: 600,
  overlapRatio: 0.15
};

const BANGLA_RE = /[ঀ-৿]/;

export function estimateTokens(text = '') {
  const str = String(text);
  if (!str) return 0;
  const charsPerToken = BANGLA_RE.test(str) ? 2.5 : 4;
  return Math.ceil(str.length / charsPerToken);
}

/**
 * Parse a corpus document with a simple front-matter header:
 *
 * ---
 * crop: rice
 * disease_or_pest: blast
 * growth_stage: tillering
 * region: Bangladesh
 * source_title: BRRI Rice Disease Manual
 * source_url: https://...
 * year: 2024
 * ---
 * body text...
 */
export function parseDocument(raw, fallbackTitle = 'Untitled source') {
  // Notepad and some PDF tools add a BOM, which would hide the front matter.
  const text = String(raw).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const meta = {};
  let body = text;

  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    for (const line of fm[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (key) meta[key] = value;
    }
    body = text.slice(fm[0].length);
  }

  return {
    metadata: {
      crop: meta.crop || '',
      disease_or_pest: meta.disease_or_pest || '',
      growth_stage: meta.growth_stage || '',
      region: meta.region || '',
      source_title: meta.source_title || fallbackTitle,
      source_url: meta.source_url || '',
      year: meta.year ? String(meta.year) : ''
    },
    body: body.trim()
  };
}

/** Split text into sentence-ish units, keeping paragraph boundaries. */
function splitUnits(body) {
  const units = [];
  for (const para of body.split(/\n\s*\n/)) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    // Split on sentence enders in English and Bangla (দাঁড়ি "।").
    const sentences = trimmed.split(/(?<=[.!?।])\s+/);
    for (const s of sentences) {
      if (s.trim()) units.push(s.trim());
    }
  }
  return units;
}

/**
 * Chunk a document body into overlapping windows.
 * Returns an array of { text, tokenEstimate }.
 */
export function chunkText(body, options = {}) {
  const opts = { ...DEFAULT_CHUNK_OPTIONS, ...options };
  const units = splitUnits(body);
  const chunks = [];
  let current = [];
  let currentTokens = 0;

  const flush = () => {
    if (!current.length) return;
    const text = current.join(' ');
    chunks.push({ text, tokenEstimate: estimateTokens(text) });

    // Carry ~15% of the chunk forward as overlap.
    const overlapBudget = Math.floor(currentTokens * opts.overlapRatio);
    const carried = [];
    let carriedTokens = 0;
    for (let i = current.length - 1; i >= 0; i--) {
      const t = estimateTokens(current[i]);
      if (carriedTokens + t > overlapBudget) break;
      carried.unshift(current[i]);
      carriedTokens += t;
    }
    current = carried;
    currentTokens = carriedTokens;
  };

  for (const unit of units) {
    let unitTokens = estimateTokens(unit);

    // Hard-split very long sentences so a chunk never exceeds maxTokens.
    if (unitTokens > opts.maxTokens) {
      const words = unit.split(/\s+/);
      let piece = [];
      for (const w of words) {
        piece.push(w);
        if (estimateTokens(piece.join(' ')) >= opts.targetTokens) {
          if (currentTokens > 0) flush();
          current = [piece.join(' ')];
          currentTokens = estimateTokens(current[0]);
          flush();
          piece = [];
        }
      }
      if (!piece.length) continue;
      unitTokens = estimateTokens(piece.join(' '));
      current.push(piece.join(' '));
      currentTokens += unitTokens;
      continue;
    }

    if (currentTokens + unitTokens > opts.maxTokens && currentTokens >= opts.minTokens * 0.5) {
      flush();
    }
    current.push(unit);
    currentTokens += unitTokens;
    if (currentTokens >= opts.targetTokens) {
      flush();
    }
  }

  // Final chunk: only emit if it adds content beyond the carried overlap.
  if (current.length && (chunks.length === 0 || currentTokens > 0)) {
    const text = current.join(' ');
    const last = chunks[chunks.length - 1];
    if (!last || !last.text.endsWith(text)) {
      chunks.push({ text, tokenEstimate: estimateTokens(text) });
    }
  }

  return chunks;
}

export function chunkDocument(raw, { docId, fallbackTitle, ...options } = {}) {
  const { metadata, body } = parseDocument(raw, fallbackTitle);
  return chunkText(body, options).map((chunk, i) => ({
    id: `${docId || 'doc'}#${i}`,
    text: chunk.text,
    tokenEstimate: chunk.tokenEstimate,
    metadata
  }));
}
