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
  const t = COPY[language];

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1A2218]/45 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exhibition-settings-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#1A2218]/12 bg-white p-5 shadow-lg">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="exhibition-settings-title" className="text-base font-semibold text-[#1A2218]">
              {t.settingsTitle}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#4F5B4B]">{t.settingsDesc}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#4F5B4B] transition-colors hover:bg-[#F7F6F2] hover:text-[#1A2218]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ apiBaseUrl });
            onClose();
          }}
        >
          <div>
            <label className="block text-xs font-medium text-[#4F5B4B]">{t.apiUrlLabel}</label>
            <input
              type="url"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
              placeholder="http://192.168.0.100:3001"
              className="mt-1.5 w-full rounded-lg border border-[#1A2218]/15 bg-[#F7F6F2] px-3 py-2 text-sm text-[#1A2218] outline-none focus:border-[#1F6B3B]"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                onReset();
                onClose();
              }}
              className="rounded-lg border border-[#1A2218]/12 px-3 py-2 text-xs font-medium text-[#4F5B4B] transition-colors hover:bg-[#F7F6F2]"
            >
              {t.resetSettings}
            </button>

            <button
              type="submit"
              className="rounded-lg bg-[#1F6B3B] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#195830]"
            >
              {t.saveSettings}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
