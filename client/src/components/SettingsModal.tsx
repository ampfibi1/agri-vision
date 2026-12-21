import { useState } from 'react';
import { X } from 'lucide-react';
import { COPY } from '../lib/i18n';
import type { ExhibitionSettings, Language } from '../types';

interface SettingsModalProps {
  open: boolean;
  language: Language;
  settings: ExhibitionSettings;
  onClose: () => void;
  onSave: (next: ExhibitionSettings) => void;
  onReset: () => void;
}

export function SettingsModal({
  open,
  language,
  settings,
  onClose,
  onSave,
  onReset
}: SettingsModalProps) {
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.apiBaseUrl);
  const [directApiKey, setDirectApiKey] = useState(settings.directApiKey);
  const [liveModel, setLiveModel] = useState(settings.liveModel);
  const t = COPY[language];

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F2417]/50 p-3 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exhibition-settings-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#15803D]/15 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="exhibition-settings-title" className="text-base font-semibold text-[#0F2417]">
              {t.settingsTitle}
            </h2>
            <p className="mt-1 text-xs leading-[1.55] text-[#3F5D4A]">{t.settingsDesc}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-2 text-[#3F5D4A] transition-colors hover:bg-[#F4F8F5] hover:text-[#0F2417]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ apiBaseUrl, directApiKey, liveModel });
            onClose();
          }}
        >
          <div>
            <label className="block text-xs font-medium text-[#3F5D4A]">{t.apiUrlLabel}</label>
            <input
              type="url"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
              placeholder="http://192.168.0.100:3001"
              className="mt-1.5 w-full rounded-xl border border-[#15803D]/18 bg-[#F4F8F5] px-3 py-2.5 text-base text-[#0F2417] outline-none focus:border-[#15803D] sm:text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F5D4A]">{t.directKeyLabel}</label>
            <input
              type="password"
              value={directApiKey}
              onChange={(e) => setDirectApiKey(e.target.value)}
              placeholder="AIza..."
              className="mt-1.5 w-full rounded-xl border border-[#15803D]/18 bg-[#F4F8F5] px-3 py-2.5 text-base text-[#0F2417] outline-none focus:border-[#15803D] sm:text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3F5D4A]">{t.liveModelLabel}</label>
            <input
              type="text"
              value={liveModel}
              onChange={(e) => setLiveModel(e.target.value)}
              placeholder="gemini-4-live"
              className="mt-1.5 w-full rounded-xl border border-[#15803D]/18 bg-[#F4F8F5] px-3 py-2.5 text-base text-[#0F2417] outline-none focus:border-[#15803D] sm:text-sm"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                onReset();
                onClose();
              }}
              className="rounded-xl border border-[#15803D]/18 px-3.5 py-2.5 text-xs font-medium text-[#3F5D4A] transition-colors hover:bg-[#F4F8F5]"
            >
              {t.resetSettings}
            </button>

            <button
              type="submit"
              className="rounded-xl bg-[#15803D] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#166534]"
            >
              {t.saveSettings}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
