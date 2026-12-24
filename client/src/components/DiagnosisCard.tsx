import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Leaf,
  PhoneCall,
  Pill,
  ShieldCheck,
  Sprout,
  Volume2,
  VolumeX
} from 'lucide-react';
import { COPY, getSeverityMeta } from '../lib/i18n';
import { canSpeak, speakText, stopSpeaking } from '../lib/audio';
import type { CropDiagnosis, CropMedicine, Language } from '../types';

interface DiagnosisCardProps {
  diagnosis: CropDiagnosis;
  language: Language;
  previewImageUrl?: string;
}

export function MedicineInteractiveList({
  medicines,
  language,
  title,
  hint
}: {
  medicines: CropMedicine[];
  language: Language;
  title: string;
  hint?: string;
}) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(0);
  const t = COPY[language];
  const selected = selectedIndex !== null ? medicines[selectedIndex] : null;

  return (
    <section className="rounded-xl border border-[#15803D]/20 bg-[#F4F8F5] p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-xs font-semibold text-[#166534]">
          <Pill className="h-4 w-4 shrink-0 text-[#15803D]" strokeWidth={1.75} />
          <span>{title}</span>
        </h4>
        {hint && <span className="text-[11px] text-[#3F5D4A]">{hint}</span>}
      </div>

      <div className="mt-2.5 flex flex-wrap gap-2">
        {medicines.map((med, idx) => {
          const isSelected = selectedIndex === idx;
          return (
            <button
              key={`${med.nameEn}-${idx}`}
              type="button"
              onClick={() => setSelectedIndex(isSelected ? null : idx)}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-3 py-1.5 text-left text-xs font-medium transition-colors ${
                isSelected
                  ? 'border-[#15803D] bg-[#15803D] text-white'
                  : 'border-[#15803D]/20 bg-white text-[#0F2417] hover:bg-[#EAF3EC]'
              }`}
            >
              <span className="truncate">{language === 'en' ? med.nameEn : med.nameBn}</span>
              <ChevronRight
                className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                  isSelected ? 'rotate-90 text-white' : 'text-[#3F5D4A]'
                }`}
                strokeWidth={1.75}
              />
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="mt-3 rounded-xl border border-[#15803D]/18 bg-white p-3.5 text-sm shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#15803D]/10 pb-2">
            <span className="font-semibold text-[#0F2417]">
              {language === 'en' ? selected.nameEn : selected.nameBn}
            </span>
            <span className="rounded-md bg-[#15803D]/10 px-2 py-0.5 text-[11px] font-medium text-[#166534]">
              {selected.typeBn}
            </span>
          </div>

          <dl className="mt-2.5 space-y-2 text-xs leading-[1.6] sm:text-sm">
            <div>
              <dt className="font-semibold text-[#166534]">{t.medicineUseCaseLabel}:</dt>
              <dd className="mt-0.5 text-[#0F2417]">
                {language === 'en' ? selected.useCaseEn : selected.useCaseBn}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#3F5D4A]">{t.medicineDosageLabel}:</dt>
              <dd className="mt-0.5 text-[#0F2417]">{selected.dosageBn}</dd>
            </div>
            <div>
              <dt className="font-semibold text-[#3F5D4A]">{t.medicineAvailabilityLabel}:</dt>
              <dd className="mt-0.5 text-[#3F5D4A]">{selected.availabilityBn}</dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );
}

export function DiagnosisCard({ diagnosis, language, previewImageUrl }: DiagnosisCardProps) {
  const [speaking, setSpeaking] = useState(false);
  const t = COPY[language];
  const severity = getSeverityMeta(diagnosis.severity, language);

  const summary = language === 'en' ? diagnosis.summaryEn : diagnosis.summaryBn;
  const cropName = language === 'en' ? diagnosis.cropNameEn : diagnosis.cropNameBn;
  const condition = language === 'en' ? diagnosis.conditionEn : diagnosis.conditionBn;

  // Stop reading when the card closes, but only speech this card started: the
  // app also reads out a new report itself.
  const speakingRef = useRef(false);
  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);
  useEffect(
    () => () => {
      if (speakingRef.current) stopSpeaking();
    },
    []
  );

  const handleToggleSpeech = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }

    const spokenContent =
      language === 'en'
        ? // The steps exist only in Bangla, which an English voice cannot read.
          `${cropName}. ${condition}. ${summary}`
        : `${cropName}। ${condition}। ${summary}। করণীয়: ${diagnosis.immediateStepsBn.slice(0, 2).join('। ')}`;

    setSpeaking(true);
    speakText(spokenContent, language, () => setSpeaking(false));
  };

  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border border-[#15803D]/14 bg-white p-4 shadow-[0_2px_10px_rgba(15,36,23,0.04)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#15803D]/10 pb-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {previewImageUrl ? (
            <img
              src={previewImageUrl}
              alt={cropName}
              className="h-12 w-12 shrink-0 rounded-xl border border-[#15803D]/15 object-cover sm:h-14 sm:w-14"
            />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#15803D]/10 text-[#15803D]">
              <Leaf className="h-5 w-5" strokeWidth={1.75} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#3F5D4A]">{cropName}</p>
            <h3 className="mt-0.5 break-words text-base font-semibold leading-[1.45] text-[#0F2417] sm:text-lg">
              {condition}
            </h3>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-medium ${severity.badgeClass}`}
          >
            {severity.label}
          </span>
          {canSpeak && (
            <button
              type="button"
              onClick={handleToggleSpeech}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#15803D]/18 bg-[#F4F8F5] px-3 py-1.5 text-xs font-medium text-[#0F2417] transition-colors hover:bg-[#E7F0EA]"
            >
              {speaking ? (
                <>
                  <VolumeX className="h-4 w-4 text-[#B91C1C]" strokeWidth={1.75} />
                  <span>{t.stopReading}</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4 text-[#15803D]" strokeWidth={1.75} />
                  <span>{t.readAloud}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <p className="mt-4 break-words text-[15px] leading-[1.65] text-[#0F2417]">{summary}</p>

      <div className="mt-4 grid gap-3 sm:mt-5 sm:grid-cols-2 sm:gap-4">
        {diagnosis.symptomsBn.length > 0 && (
          <section className="min-w-0 rounded-xl border border-[#15803D]/10 bg-[#F4F8F5] p-3.5 sm:p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#3F5D4A]">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#B45309]" strokeWidth={1.75} />
              <span>{t.symptomsTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm leading-[1.6] text-[#0F2417]">
              {diagnosis.symptomsBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#B45309]" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {diagnosis.immediateStepsBn.length > 0 && (
          <section className="min-w-0 rounded-xl border border-[#15803D]/20 bg-[#15803D]/[0.05] p-3.5 sm:p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#166534]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" strokeWidth={1.75} />
              <span>{t.immediateTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm leading-[1.6] text-[#0F2417]">
              {diagnosis.immediateStepsBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#15803D]" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {diagnosis.organicRemediesBn.length > 0 && (
          <section className="min-w-0 rounded-xl border border-[#15803D]/10 bg-[#F4F8F5] p-3.5 sm:p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#3F5D4A]">
              <Sprout className="h-4 w-4 shrink-0 text-[#15803D]" strokeWidth={1.75} />
              <span>{t.organicTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm leading-[1.6] text-[#0F2417]">
              {diagnosis.organicRemediesBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#3F5D4A]" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {diagnosis.preventionBn.length > 0 && (
          <section className="min-w-0 rounded-xl border border-[#15803D]/10 bg-[#F4F8F5] p-3.5 sm:p-4">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-[#3F5D4A]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#3F5D4A]" strokeWidth={1.75} />
              <span>{t.preventionTitle}</span>
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-sm leading-[1.6] text-[#0F2417]">
              {diagnosis.preventionBn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#5F7B68]" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {diagnosis.medicines && diagnosis.medicines.length > 0 && (
        <div className="mt-4">
          <MedicineInteractiveList
            medicines={diagnosis.medicines}
            language={language}
            title={t.medicinesTitle}
            hint={t.medicinesHint}
          />
        </div>
      )}

      {diagnosis.followUpQuestionBn && (
        <div className="mt-4 break-words rounded-xl border border-[#15803D]/12 bg-[#F4F8F5] px-3.5 py-3 text-sm leading-[1.6] text-[#3F5D4A] sm:px-4">
          <span className="font-semibold text-[#0F2417]">{t.followUpTitle}: </span>
          <span>{diagnosis.followUpQuestionBn}</span>
        </div>
      )}

      {(diagnosis.needOfficerVisit || diagnosis.severity === 'severe' || diagnosis.severity === 'moderate') && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B45309]/25 bg-[#FFFBEB] px-3.5 py-3 sm:px-4">
          <p className="min-w-0 flex-1 text-xs leading-[1.55] text-[#5F4B2B]">{t.helplineNote}</p>
          <a
            href="tel:16123"
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#166534]"
          >
            <PhoneCall className="h-4 w-4" strokeWidth={1.75} />
            <span className="tabular-nums">{t.callHelpline}</span>
          </a>
        </div>
      )}
    </article>
  );
}
