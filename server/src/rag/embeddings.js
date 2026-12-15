/**
 * Gemini embeddings for dense retrieval. Query and document embeddings use
 * different task types so the vectors line up for retrieval.
 */

export function createEmbedder(ai, model) {
  async function embed(texts, taskType) {
    const res = await ai.models.embedContent({
      model,
      contents: texts,
      config: { taskType }
    });
    return (res.embeddings || []).map((e) => e.values || []);
  }

  return {
    model,
    async embedQuery(text) {
      const [vec] = await embed([text], 'RETRIEVAL_QUERY');
      return vec;
    },
    async embedDocuments(texts, batchSize = 50) {
      const out = [];
      for (let i = 0; i < texts.length; i += batchSize) {
        out.push(...(await embed(texts.slice(i, i + batchSize), 'RETRIEVAL_DOCUMENT')));
      }
      return out;
    }
  };
}
