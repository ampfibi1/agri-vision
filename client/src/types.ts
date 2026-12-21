export type Language = 'bn' | 'en';

export type Severity = 'healthy' | 'mild' | 'moderate' | 'severe' | 'unclear';

export type LiveStatus = 'idle' | 'connecting' | 'live' | 'error';

export interface CropMedicine {
  nameBn: string;
  nameEn: string;
  typeBn: string;
  useCaseBn: string;
  useCaseEn: string;
  dosageBn: string;
  availabilityBn: string;
}

export interface CropDiagnosis {
  cropNameBn: string;
  cropNameEn: string;
  conditionBn: string;
  conditionEn: string;
  severity: Severity;
  confidence: 'high' | 'medium' | 'low';
  summaryBn: string;
  summaryEn: string;
  symptomsBn: string[];
  immediateStepsBn: string[];
  organicRemediesBn: string[];
  medicines?: CropMedicine[];
  preventionBn: string[];
  needOfficerVisit: boolean;
  followUpQuestionBn: string;
}

export interface ChatTurn {
  id: string;
  role: 'farmer' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  isDraft?: boolean;
}

export interface ScanRecord {
  id: string;
  createdAt: string;
  thumbnailDataUrl: string;
  diagnosis: CropDiagnosis;
}

export interface ExhibitionSettings {
  /** Agri-Vision server URL. The Gemini key lives only on that server. */
  apiBaseUrl: string;
}
