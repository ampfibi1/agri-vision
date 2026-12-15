/**
 * Minimal BM25 keyword index. Keeps exact chemical names, variety names
 * (e.g. "BRRI dhan29") and Bangla terms matchable where dense vectors blur them.
 */

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'be', 'with',
  'by', 'at', 'as', 'it', 'this', 'that', 'from', 'how', 'what', 'my', 'i', 'do', 'can',
  'এবং', 'ও', 'কি', 'কী', 'এর', 'এই', 'যে', 'না', 'করে', 'হয়', 'আমার'
]);

export function tokenize(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((t) => t && !STOPWORDS.has(t));
}

export class Bm25Index {
  constructor(docs = [], { k1 = 1.2, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.docs = docs.map((d) => {
      const tokens = tokenize(d.text);
      const tf = new Map();
      for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
      return { id: d.id, length: tokens.length, tf };
    });
    this.N = this.docs.length;
    this.avgLen = this.N ? this.docs.reduce((s, d) => s + d.length, 0) / this.N : 0;
    this.df = new Map();
    for (const d of this.docs) {
      for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    }
  }

  idf(term) {
    const n = this.df.get(term) || 0;
    return Math.log(1 + (this.N - n + 0.5) / (n + 0.5));
  }

  /** Returns [{ id, score, matchedTerms }] sorted by score desc, score > 0 only. */
  search(query, limit = 10) {
    const qTerms = [...new Set(tokenize(query))];
    if (!qTerms.length || !this.N) return [];
    const results = [];
    for (const d of this.docs) {
      let score = 0;
      const matched = [];
      for (const term of qTerms) {
        const f = d.tf.get(term);
        if (!f) continue;
        matched.push(term);
        const denom = f + this.k1 * (1 - this.b + (this.b * d.length) / (this.avgLen || 1));
        score += this.idf(term) * ((f * (this.k1 + 1)) / denom);
      }
      if (score > 0) results.push({ id: d.id, score, matchedTerms: matched, queryTermCount: qTerms.length });
    }
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }
}
