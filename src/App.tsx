import { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
} from './db/database';
import { useRouter } from './hooks/useRouter';
import { ComboEditorPage } from './pages/ComboEditorPage';
import { DashboardPage } from './pages/DashboardPage';
import { PlayComboPage } from './pages/PlayComboPage';
import { PlayTrackPage } from './pages/PlayTrackPage';
import { SettingsPage } from './pages/SettingsPage';
import { TrackEditorPage } from './pages/TrackEditorPage';
import type { AppSettings, ThemeMode } from './types/models';

function applyThemeToDocument(theme: ThemeMode) {
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0B0D12' : '#F8FAFC');
  }
}

export default function App() {
  const { route, navigate } = useRouter();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    getSettings()
      .then((loaded) => {
        if (!active) return;
        setSettings(loaded);
        applyThemeToDocument(loaded.theme);
      })
      .finally(() => {
        if (active) setReady(true);
      });

    if (navigator.storage?.persisted && navigator.storage?.persist) {
      navigator.storage
        .persisted()
        .then((already) => {
          if (!already) {
            return navigator.storage.persist();
          }
          return true;
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, []);

  const handleUpdateSettings = useCallback(
    async (patch: Partial<Omit<AppSettings, 'id'>>) => {
      const next = await updateSettings(patch);
      setSettings(next);
      applyThemeToDocument(next.theme);
    },
    []
  );

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0B0D12] text-slate-300 text-sm">
        Memuat Beat Karaoke...
      </div>
    );
  }

  if (route.name === 'play-track') {
    return (
      <PlayTrackPage
        key={route.id}
        trackId={route.id}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        navigate={navigate}
      />
    );
  }

  if (route.name === 'play-combo') {
    return (
      <PlayComboPage
        key={route.id}
        comboId={route.id}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        navigate={navigate}
      />
    );
  }

  return (
    <AppShell route={route} navigate={navigate}>
      {route.name === 'dashboard' && <DashboardPage navigate={navigate} />}
      {route.name === 'settings' && (
        <SettingsPage
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          navigate={navigate}
        />
      )}
      {route.name === 'track-new' && (
        <TrackEditorPage
          key="track-new"
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          navigate={navigate}
        />
      )}
      {route.name === 'track-edit' && (
        <TrackEditorPage
          key={route.id}
          trackId={route.id}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          navigate={navigate}
        />
      )}
      {route.name === 'combo-new' && (
        <ComboEditorPage
          key="combo-new"
          settings={settings}
          navigate={navigate}
        />
      )}
      {route.name === 'combo-edit' && (
        <ComboEditorPage
          key={route.id}
          comboId={route.id}
          settings={settings}
          navigate={navigate}
        />
      )}
    </AppShell>
  );
}
