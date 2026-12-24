/**
 * Doctor-style multi-leaf examination.
 *
 * Like a plant doctor, the assistant does not confirm a disease from one leaf.
 * Each `diagnose_crop_disease` call examines ONE close-up leaf. The examination
 * keeps the readable leaves and, once 5 (up to 6) are in, combines them:
 *
 *   - leaves that are blurry / dark / far / low confidence are rejected (retake)
 *   - the most common finding must agree on at least 2/3 of the leaves
 *   - the agreeing leaves' average confidence must be >= the threshold (0.75)
 *
 * Confirmed  -> disease, confidence, severity (and the caller fetches treatment)
 * After 6 leaves without agreement -> inconclusive, refer to an officer.
 */

export const EXAM_DEFAULTS = {
  minLeaves: 5,
  maxLeaves: 6,
  leafMinConfidence: 0.5,
  minAgreement: 2 / 3,
  threshold: 0.75
};

/** True for "healthy", "Healthy leaf", "rice healthy", "no disease" and similar. */
export function isHealthyFinding(name = '', crop = '') {
  const text = String(name).toLowerCase();
  if (/\b(unhealthy|not healthy)\b/.test(text)) return false;
  const key = normalizeFinding(name, crop);
  return /^healthy( (plant|crop|leaves))?$/.test(key) || /^no (visible )?(disease|problem|issue)s?\b/.test(text.trim());
}

const SEVERITY_RANK = { healthy: 0, unclear: 0, mild: 1, moderate: 2, severe: 3 };
const GOOD_QUALITY = new Set(['good', undefined, null, '']);

/** Collapse "Rice Blast disease" / "blast" / "Blast (Magnaporthe)" to one key. */
export function normalizeFinding(name = '', crop = '') {
  const cropWords = new Set(String(crop).toLowerCase().split(/\s+/).filter(Boolean));
  return String(name)
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .normalize('NFC')
    .split(/[^\p{L}\p{N}\p{M}]+/u) // \p{M} keeps Bangla vowel signs attached to their letters
    .filter((w) => w && !cropWords.has(w) && !['disease', 'of', 'the', 'leaf', 'infection', 'রোগ'].includes(w))
    .join(' ')
    .trim();
}

export class LeafExamination {
  constructor(options = {}) {
    this.opts = { ...EXAM_DEFAULTS, ...options };
    this.reset();
  }

  reset(cropType = '') {
    this.cropType = cropType;
    this.leaves = [];
    this.rejected = 0;
    this.seenImages = new Set();
    this.concluded = false;
  }

  get acceptedCount() {
    return this.leaves.length;
  }

  /**
   * Add one classified leaf and return the tool result for the model.
   * @param {object} raw     classifier output for this leaf
   * @param {string} imageKey  cheap fingerprint of the image to spot repeats
   */
  addLeaf(raw, imageKey = '') {
    const { minLeaves, maxLeaves, leafMinConfidence } = this.opts;
    const confidence = Math.max(0, Math.min(1, Number(raw?.confidence) || 0));
    const quality = raw?.image_quality;
    const finding = String(raw?.disease_name || 'unclear');

    if (imageKey && this.seenImages.has(imageKey)) {
      return this.progress('same_leaf', {
        instruction: 'This looks like the same picture as before. Ask the farmer to show a DIFFERENT affected leaf.'
      });
    }

    if (!GOOD_QUALITY.has(quality) || confidence < leafMinConfidence || finding.toLowerCase() === 'unclear') {
      this.rejected += 1;
      return this.progress('leaf_rejected', {
        image_quality: quality || 'unclear',
        instruction:
          'This leaf could not be read clearly. Ask the farmer to hold the SAME leaf closer, steady, in bright daylight, then call diagnose_crop_disease again.'
      });
    }

    if (imageKey) this.seenImages.add(imageKey);
    this.leaves.push({
      finding,
      key: isHealthyFinding(finding, this.cropType)
        ? 'healthy'
        : normalizeFinding(finding, this.cropType) || finding.toLowerCase(),
      confidence,
      severity: raw?.severity || 'unclear'
    });

    if (this.leaves.length < minLeaves) {
      return this.progress('need_more_leaves', {
        instruction: `Leaf ${this.leaves.length} recorded. Do NOT name a disease yet. Ask the farmer to show another affected leaf (a different one), close up and steady.`
      });
    }

    const verdict = this.combine();
    if (verdict.confirmed) {
      this.concluded = true;
      return verdict.result;
    }
    if (this.leaves.length < maxLeaves) {
      return this.progress('need_more_leaves', {
        instruction:
          'The leaves do not agree yet. Do NOT name a disease. Ask for one more affected leaf, close up, from a different part of the plant.'
      });
    }
    this.concluded = true;
    return {
      status: 'inconclusive',
      leaves_checked: this.leaves.length,
      findings: this.summary().map(({ key, ...rest }) => rest),
      instruction:
        'The leaves gave mixed results, so the disease cannot be confirmed. Tell the farmer honestly, do not prescribe medicine, and advise them to show the plant to the Upazila Agriculture Officer or call 16123. Offer to check again in better light.'
    };
  }

  /** Votes per finding: [{ key, finding, count, meanConfidence }] sorted. */
  summary() {
    const groups = new Map();
    for (const l of this.leaves) {
      const g = groups.get(l.key) || { key: l.key, finding: l.finding, count: 0, sum: 0 };
      g.count += 1;
      g.sum += l.confidence;
      groups.set(l.key, g);
    }
    return [...groups.values()]
      .map((g) => ({ key: g.key, finding: g.finding, count: g.count, mean_confidence: Number((g.sum / g.count).toFixed(2)) }))
      .sort((a, b) => b.count - a.count || b.mean_confidence - a.mean_confidence);
  }

  combine() {
    const { minAgreement, threshold } = this.opts;
    const [top] = this.summary();
    const agreement = top.count / this.leaves.length;
    if (agreement < minAgreement || top.mean_confidence < threshold) return { confirmed: false };

    const agreeing = this.leaves.filter((l) => l.key === top.key);
    const worst = agreeing.reduce(
      (acc, l) => ((SEVERITY_RANK[l.severity] ?? 0) > (SEVERITY_RANK[acc] ?? 0) ? l.severity : acc),
      'unclear'
    );
    return {
      confirmed: true,
      result: {
        status: 'ok',
        confirmed: true,
        disease_name: top.key === 'healthy' ? 'healthy' : top.finding,
        confidence: top.mean_confidence,
        severity: top.key === 'healthy' ? 'healthy' : worst,
        leaves_checked: this.leaves.length,
        leaves_agreeing: top.count
      }
    };
  }

  progress(status, extra = {}) {
    return {
      status,
      leaves_checked: this.leaves.length,
      leaves_needed: this.opts.minLeaves,
      ...extra
    };
  }
}
