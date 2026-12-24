/**
 * Gemini embeddings for dense retrieval. Queries and documents are embedded
 * with matching retrieval instructions so the vectors line up.
 *
 * gemini-embedding-2 differs from gemini-embedding-001 in two ways:
 *   - it has no `taskType`; the task goes into the text as a prefix
 *   - an array of plain strings becomes ONE aggregated vector, so every text
 *     must be sent as its own Content object
 */

function usesPromptPrefix(model = '') {
  return !/embedding-001|text-embedding-/.test(model);
}

export function createEmbedder(ai, model) {
  const prefixed = usesPromptPrefix(model);

  async function embed(texts, taskType) {
    const res = await ai.models.embedContent({
      model,
      contents: texts.map((text) => ({ role: 'user', parts: [{ text }] })),
      ...(prefixed ? {} : { config: { taskType } })
    });
    const vectors = (res.embeddings || []).map((e) => e.values || []);
    if (vectors.length !== texts.length || vectors.some((v) => !v.length)) {
      throw new Error(`Embedding model ${model} returned ${vectors.length} vectors for ${texts.length} texts.`);
    }
    return vectors;
  }

  return {
    model,
    async embedQuery(text) {
      const input = prefixed ? `task: search result | query: ${text}` : text;
      const [vec] = await embed([input], 'RETRIEVAL_QUERY');
      return vec;
    },
    /** @param {Array<string | { text: string, title?: string }>} docs */
    async embedDocuments(docs, batchSize = 50) {
      const inputs = docs.map((d) => {
        const { text, title } = typeof d === 'string' ? { text: d } : d;
        return prefixed ? `title: ${title || 'none'} | text: ${text}` : text;
      });
      const out = [];
      for (let i = 0; i < inputs.length; i += batchSize) {
        out.push(...(await embed(inputs.slice(i, i + batchSize), 'RETRIEVAL_DOCUMENT')));
      }
      return out;
    }
  };
}
