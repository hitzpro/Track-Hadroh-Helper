import React, { useRef, useState } from 'react';
import { PWAInstallButton } from '../components/PWAInstallButton';
import {
  clearAllData,
  exportBackupData,
  importBackupData,
} from '../db/database';
import type { AppSettings, ThemeMode } from '../types/models';

interface SettingsPageProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  navigate: (to: string) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const handleExport = async () => {
    try {
      const payload = await exportBackupData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `beat-karaoke-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback({ type: 'success', message: 'Backup diunduh.' });
    } catch {
      setFeedback({ type: 'error', message: 'Gagal ekspor.' });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importBackupData(text);
      setFeedback({
        type: 'success',
        message: `Impor selesai (${res.tracksImported} track, ${res.combosImported} gabungan).`,
      });
    } catch {
      setFeedback({ type: 'error', message: 'File tidak valid.' });
    } finally {
      e.target.value = '';
    }
  };

  const handleClearAll = async () => {
    await clearAllData();
    setConfirmClear(false);
    setFeedback({ type: 'success', message: 'Semua data dihapus.' });
  };

  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
        Pengaturan
      </h1>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Tema */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Tema
        </h2>
        <div className="grid grid-cols-2 gap-2">
          {(['dark', 'light'] as ThemeMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onUpdateSettings({ theme: mode })}
              className={`min-h-[44px] rounded-xl border px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                settings.theme === mode
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {mode === 'dark' ? 'Gelap' : 'Terang'}
            </button>
          ))}
        </div>
      </section>

      {/* Data */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Data
        </h2>
        <div className="flex flex-wrap gap-2">
          <PWAInstallButton />
          <button
            type="button"
            onClick={handleExport}
            className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            Ekspor JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            Impor JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="min-h-[44px] rounded-xl border border-rose-500/30 px-4 py-2 text-sm font-medium text-rose-600 dark:text-rose-400 cursor-pointer"
            >
              Hapus Semua
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearAll}
                className="min-h-[44px] rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
              >
                Konfirmasi Hapus
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
