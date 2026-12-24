/**
 * Ask the configured Gemini model, moving on to a fallback when a model is
 * missing, busy, too slow, or returns something `parse` rejects.
 *
 * A model that failed is tried last for a few minutes, so one bad model costs
 * one farmer a wait instead of every farmer.
 */

/** Tried in order after the configured model. */
export const FALLBACK_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const COOLDOWN_MS = 5 * 60 * 1000;
const ATTEMPT_TIMEOUT_MS = 20000;

/** A bad request or bad key fails the same way on every model. */
function isPermanentError(err) {
  const status = Number(err?.status);
  const msg = String(err?.message || err || '').toLowerCase();
  const modelMissing = msg.includes('not found') || msg.includes('is not supported');
  return [400, 401, 403].includes(status) && !modelMissing;
}

export function createGenerator({ cooldownMs = COOLDOWN_MS, now = Date.now } = {}) {
  const coolingUntil = new Map();
  const isCooling = (model) => (coolingUntil.get(model) ?? 0) > now();

  return async function generate({ ai, model: preferred, contents, config, parse, timeoutMs = ATTEMPT_TIMEOUT_MS }) {
    const models = [...new Set([preferred, ...FALLBACK_MODELS])];
    const order = [...models.filter((m) => !isCooling(m)), ...models.filter(isCooling)];

    let lastError = null;
    for (const model of order) {
      let response;
      try {
        response = await ai.models.generateContent({
          model,
          contents,
          config: { ...config, httpOptions: { timeout: timeoutMs } }
        });
      } catch (err) {
        lastError = err;
        if (isPermanentError(err)) break;
        console.warn(`[generate] ${model} failed, trying the next model:`, err?.status || err?.name, err?.message);
        coolingUntil.set(model, now() + cooldownMs);
        continue;
      }
      coolingUntil.delete(model);
      try {
        return { value: parse(response.text || ''), modelUsed: model };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  };
}
