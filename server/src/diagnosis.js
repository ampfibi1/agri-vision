/**
 * Shape check for the snapshot diagnosis card. The app renders these fields
 * directly, so a half-filled model answer must never reach the phone.
 */

const SEVERITIES = new Set(['healthy', 'mild', 'moderate', 'severe', 'unclear']);
const CONFIDENCES = new Set(['high', 'medium', 'low']);
const MEDICINE_FIELDS = ['nameBn', 'nameEn', 'typeBn', 'useCaseBn', 'useCaseEn', 'dosageBn', 'availabilityBn'];

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const list = (v) => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);

/** Returns a complete diagnosis, or throws when the answer has no usable finding. */
export function parseDiagnosis(rawText) {
  const raw = JSON.parse(rawText || '{}');
  const conditionBn = text(raw?.conditionBn) || text(raw?.conditionEn);
  const summaryBn = text(raw?.summaryBn) || text(raw?.summaryEn);
  if (!conditionBn || !summaryBn) throw new Error('The model returned an incomplete diagnosis.');

  return {
    cropNameBn: text(raw.cropNameBn) || text(raw.cropNameEn) || 'অজানা ফসল',
    cropNameEn: text(raw.cropNameEn) || text(raw.cropNameBn) || 'Unknown crop',
    conditionBn,
    conditionEn: text(raw.conditionEn) || conditionBn,
    severity: SEVERITIES.has(raw.severity) ? raw.severity : 'unclear',
    confidence: CONFIDENCES.has(raw.confidence) ? raw.confidence : 'low',
    summaryBn,
    summaryEn: text(raw.summaryEn) || summaryBn,
    symptomsBn: list(raw.symptomsBn),
    immediateStepsBn: list(raw.immediateStepsBn),
    organicRemediesBn: list(raw.organicRemediesBn),
    medicines: (Array.isArray(raw.medicines) ? raw.medicines : [])
      .map((m) => Object.fromEntries(MEDICINE_FIELDS.map((k) => [k, text(m?.[k])])))
      .filter((m) => m.nameBn || m.nameEn)
      .map((m) => ({ ...m, nameBn: m.nameBn || m.nameEn, nameEn: m.nameEn || m.nameBn })),
    preventionBn: list(raw.preventionBn),
    needOfficerVisit: raw.needOfficerVisit === true,
    followUpQuestionBn: text(raw.followUpQuestionBn)
  };
}
