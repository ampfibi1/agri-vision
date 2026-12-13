import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Leaf,
  PhoneCall,
  ShieldCheck,
  Sprout,
  Volume2,
  VolumeX
} from 'lucide-react';
import { COPY, getSeverityMeta } from '../lib/i18n';
import { speakText, stopSpeaking } from '../lib/audio';
import type { CropDiagnosis, Language } from '../types';

interface DiagnosisCardProps {
  diagnosis: CropDiagnosis;
  language: Language;
  previewImageUrl?: string;
}

export function DiagnosisCard({ diagnosis, language, previewImageUrl }: DiagnosisCardProps) {
  const [speaking, setSpeaking] = useState(false);
  const t = COPY[language];
  const severity = getSeverityMeta(diagnosis.severity, language);

  const summary = language === 'en' ? diagnosis.summaryEn : diagnosis.summaryBn;
  const cropName = language === 'en' ? diagnosis.cropNameEn : diagnosis.cropNameBn;
  const condition = language === 'en' ? diagnosis.conditionEn : diagnosis.conditionBn;

  const handleToggleSpeech = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }

    const spokenContent =
      language === 'en'
        ? `${cropName}. ${condition}. ${summary}. ${diagnosis.immediateStepsBn.slice(0, 2).join('. ')}`
        : `${cropName}। ${condition}। ${summary}। করণীয়: ${diagnosis.immediateStepsBn.slice(0, 2).join('। ')}`;

    setSpeaking(true);
    speakText(spokenContent, language, () => setSpeaking(false));
  };

  return (
    <article className="rounded-2xl border border-[#1A2218]/10 bg-white p-5 shadow-[0_1px_2px_rgba(26,34,24,0.04)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1A2218]/8 pb-4">
        <div className="flex items-start gap-3">
          {previewImageUrl ? (
            <img
              src={previewImageUrl}
              alt={cropName}
              className="h-14 w-14 shrink-0 rounded-xl border border-[#1A2218]/10 object-cover"
            />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#1F6B3B]/10 text-[#1F6B3B]">
              <Leaf className="h-5 w-5" strokeWidth={1.75} />
            </div>
          )}
          <div>
            <p className="text-xs font-medium text-[#4F5B4B]">{cropName}</p>
            <h3 className="mt-0.5 text-lg font-semibold leading-snug text-[#1A2218]">{condition}</h3>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-medium ${severity.badgeClass}`}
          >
            {severity.label}
          </span>
          <button
            type="button"
            onClick={handleToggleSpeech}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1A2218]/12 bg-[#F7F6F2] px-3 py-1.5 text-xs font-medium text-[#1A2218] transition-colors hover:bg-[#ECEAE2]"
          >
            {speaking ? (
              <>
                <VolumeX className="h-4 w-4 text-[#B91C1C]" strokeWidth={1.75} />
                <span>{t.stopReading}</span>
              </>
            ) : (
              <>
                <Volume2 className="h-4 w-4 text-[#1F6B3B]" strokeWidth={1.75} />
                <span>{t.readAloud}</span>
              </>
            )}
          </button>
        </div>
      </div>

      <p className="mt-4 text-sm leading-relaxed text-[#1A2218]">{summary}</p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {diagnosis.symptomsBn.length > 0 && (
          <section className="rounded-xl border border-[#1A2218]/8 bg-[#F7F6F2]/70 p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#4F5B4B]">
              <AlertCircle className="h-4 w-4 text-[#B45309]" strokeWidth={1.75} />
              <span>{t.symptomsTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm text-[#1A2218]">
              {diagnosis.symptomsBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#B45309]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {diagnosis.immediateStepsBn.length > 0 && (
          <section className="rounded-xl border border-[#1F6B3B]/15 bg-[#1F6B3B]/[0.04] p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#1F6B3B]">
              <CheckCircle2 className="h-4 w-4 text-[#1F6B3B]" strokeWidth={1.75} />
              <span>{t.immediateTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm text-[#1A2218]">
              {diagnosis.immediateStepsBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1F6B3B]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {diagnosis.organicRemediesBn.length > 0 && (
          <section className="rounded-xl border border-[#1A2218]/8 bg-[#F7F6F2]/70 p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#4F5B4B]">
              <Sprout className="h-4 w-4 text-[#1F6B3B]" strokeWidth={1.75} />
              <span>{t.organicTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm text-[#1A2218]">
              {diagnosis.organicRemediesBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4F5B4B]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {diagnosis.preventionBn.length > 0 && (
          <section className="rounded-xl border border-[#1A2218]/8 bg-[#F7F6F2]/70 p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#4F5B4B]">
              <ShieldCheck className="h-4 w-4 text-[#4F5B4B]" strokeWidth={1.75} />
              <span>{t.preventionTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm text-[#1A2218]">
              {diagnosis.preventionBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#727E6D]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {diagnosis.followUpQuestionBn && (
        <div className="mt-4 rounded-xl border border-[#1A2218]/8 bg-[#F7F6F2] px-4 py-3 text-sm text-[#4F5B4B]">
          <span className="font-semibold text-[#1A2218]">{t.followUpTitle}: </span>
          <span>{diagnosis.followUpQuestionBn}</span>
        </div>
      )}

      {(diagnosis.needOfficerVisit || diagnosis.severity === 'severe' || diagnosis.severity === 'moderate') && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B45309]/20 bg-[#B45309]/[0.06] px-4 py-3">
          <p className="text-xs leading-relaxed text-[#4F5B4B]">{t.helplineNote}</p>
          <a
            href="tel:16123"
            className="inline-flex items-center gap-2 rounded-lg bg-[#1F6B3B] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#195830]"
          >
            <PhoneCall className="h-4 w-4" strokeWidth={1.75} />
            <span className="tabular-nums">{t.callHelpline}</span>
          </a>
        </div>
      )}
    </article>
  );
}
