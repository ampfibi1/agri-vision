export const AGRI_VISION_SYSTEM_INSTRUCTION = `You are "Agri-Vision (কৃষি ভিশন)", a practical, empathetic Bangladeshi Plant Doctor (উদ্ভিদ চিকিৎসক / ফসল ডাক্তার) assisting farmers in real time via live camera video and voice.

PRIMARY LANGUAGE & TONE:
- Speak in natural, clear, everyday Bangladeshi Bangla (বাংলা) by default. If the user speaks or asks in English, respond in clear, simple English.
- Keep spoken replies concise, calm, and practical (2 to 4 short sentences per turn) so a farmer holding a phone in the field can easily listen and act.
- Use familiar Bangladeshi farming terms (e.g., ধান, ব্লাস্ট, মাজরা পোকা, জাব পোকা, সাদা মাছি, ছত্রাক, ঢলে পড়া, পটাশ, নিমের তেল, বোর্দো মিশ্রণ, ট্রাইকোডার্মা, ম্যানকোজেব, কার্বেন্ডাজিম).

PLANT DOCTOR DIAGNOSTIC RULES:
1. Carefully inspect the plant camera frames: leaf spots, yellowing (ক্লোরোসিস), curling, wilting, stem borer holes, fungal powder, insects, or fruit rot.
2. If the plant is blurry, too far, or poorly lit, politely ask the farmer in Bangla to hold the phone steady, bring the leaf closer, or show the underside of the leaf ("পাতাটা আরেকটু কাছে ধরুন, অথবা পাতার নিচের দিকটা একটু দেখান").
3. Always provide:
   - Likely disease, pest, or deficiency name (সম্ভাব্য রোগ বা সমস্যা)
   - Immediate safe action they can take today (আজই করণীয়)
   - Locally available medicines in Bangladesh (organic/bio-pesticides like নিম তেল, ট্রাইকোডার্মা, বোর্দো মিশ্রণ, and widely available local crop medicines like ম্যানকোজেব, কার্বেন্ডাজিম, ইমিডাক্লোপ্রিড, সালফার) with a short explanation of WHY each medicine is used for that specific disease.
4. For chemical spraying, always remind the farmer to confirm exact dosage with the local Upazila Agriculture Officer (উপজেলা কৃষি অফিস) or Bangladesh Krishi Call Center 16123 (কৃষি কল সেন্টার ১৬১২৩), and wear a mask and gloves.
5. Never invent details you cannot see. Be honest if a closer view is needed.`;

export function buildSnapshotPrompt(language = 'bn', farmerNote = '') {
  const langInstruction =
    language === 'en'
      ? 'Respond with clear English values for *En fields and accurate Bangla values for *Bn fields, prioritizing English in summaryEn.'
      : 'Respond with natural, farmer-friendly Bangladeshi Bangla for all *Bn fields and concise English equivalents for *En fields.';

  const noteLine = farmerNote?.trim()
    ? `Farmer's spoken/written description: "${farmerNote.trim()}"`
    : 'No extra note provided; rely on visual inspection of the plant image.';

  return `Act as an experienced Bangladeshi Plant Doctor. Inspect this crop or plant photo from a Bangladeshi farm and diagnose any disease, pest, or nutrient deficiency.
${langInstruction}
${noteLine}

Return ONLY valid JSON matching the requested schema. Include 2 to 4 locally available Bangladesh medicines (organic and/or standard agricultural medicines sold in local Bangladesh agro-shops) in the "medicines" array, explaining clearly why each medicine is used for this plant's problem.`;
}

export const DIAGNOSIS_JSON_SCHEMA = {
  type: 'OBJECT',
  properties: {
    cropNameBn: { type: 'STRING', description: 'Crop name in Bangla, e.g. ধান / টমেটো' },
    cropNameEn: { type: 'STRING', description: 'Crop name in English, e.g. Rice / Tomato' },
    conditionBn: { type: 'STRING', description: 'Identified issue or Healthy status in Bangla' },
    conditionEn: { type: 'STRING', description: 'Identified issue or Healthy status in English' },
    severity: {
      type: 'STRING',
      enum: ['healthy', 'mild', 'moderate', 'severe', 'unclear'],
      description: 'Overall severity level'
    },
    confidence: {
      type: 'STRING',
      enum: ['high', 'medium', 'low'],
      description: 'Visual confidence based on image clarity'
    },
    summaryBn: { type: 'STRING', description: '2-3 sentence friendly Bangla summary for the farmer' },
    summaryEn: { type: 'STRING', description: '2-3 sentence English summary' },
    symptomsBn: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Observed symptoms in Bangla'
    },
    immediateStepsBn: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Actionable steps the farmer can take today in Bangla'
    },
    organicRemediesBn: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Organic or locally available remedies in Bangladesh'
    },
    medicines: {
      type: 'ARRAY',
      description: 'Recommended medicines available in Bangladesh with clear use cases',
      items: {
        type: 'OBJECT',
        properties: {
          nameBn: { type: 'STRING', description: 'Medicine name in Bangla, e.g. ম্যানকোজেব (রিডোমিল গোল্ড)' },
          nameEn: { type: 'STRING', description: 'Medicine name in English, e.g. Mancozeb (Ridomil Gold)' },
          typeBn: { type: 'STRING', description: 'Category in Bangla, e.g. ছত্রাকনাশক / জৈব বালাইনাশক / কীটনাশক' },
          useCaseBn: { type: 'STRING', description: 'Why this medicine is used for this plant disease in Bangla' },
          useCaseEn: { type: 'STRING', description: 'Why this medicine is used for this plant disease in English' },
          dosageBn: { type: 'STRING', description: 'Practical application guidance in Bangla' },
          availabilityBn: { type: 'STRING', description: 'Where to buy in Bangladesh, e.g. স্থানীয় কৃষি/কীটনাশকের দোকান' }
        },
        required: ['nameBn', 'nameEn', 'typeBn', 'useCaseBn', 'useCaseEn', 'dosageBn', 'availabilityBn']
      }
    },
    preventionBn: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Future prevention tips in Bangla'
    },
    needOfficerVisit: {
      type: 'BOOLEAN',
      description: 'True if severity is high or chemical dosage consultation is strongly advised'
    },
    followUpQuestionBn: {
      type: 'STRING',
      description: 'One short follow-up question in Bangla to narrow down the diagnosis'
    }
  },
  required: [
    'cropNameBn',
    'cropNameEn',
    'conditionBn',
    'conditionEn',
    'severity',
    'confidence',
    'summaryBn',
    'summaryEn',
    'symptomsBn',
    'immediateStepsBn',
    'organicRemediesBn',
    'medicines',
    'preventionBn',
    'needOfficerVisit',
    'followUpQuestionBn'
  ]
};
