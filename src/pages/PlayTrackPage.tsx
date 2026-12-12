import { Pause, Play } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BeatStageCanvas } from '../components/BeatStageCanvas';
import { formatDurationMs, getTrack } from '../db/database';
import { useWakeLock } from '../hooks/useWakeLock';
import type { AppSettings, LabelScale, Track } from '../types/models';
import { getPlayableTrackData } from '../utils/audioSample';

interface PlayTrackPageProps {
  trackId: string;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  navigate: (to: string) => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25];
const COUNTDOWN_STEP_MS = 650;

export const PlayTrackPage: React.FC<PlayTrackPageProps> = ({
  trackId,
  settings,
  onUpdateSettings,
  navigate,
}) => {
  const [track, setTrack] = useState<Track | null>(null);
  const [notFound, setNotFound] = useState(false);

  const [speed, setSpeed] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [displayMs, setDisplayMs] = useState(0);
  const [loopEnabled, setLoopEnabled] = useState(false);

  const currentMsRef = useRef<number>(-(COUNTDOWN_STEP_MS * 3));
  const speedRef = useRef<number>(1);
  const loopRef = useRef({ enabled: false, startMs: 0, endMs: 0 });
  const playDurationRef = useRef<number>(0);

  speedRef.current = speed;

  useWakeLock(isPlaying);

  useEffect(() => {
    let active = true;
    getTrack(trackId).then((loaded) => {
      if (!active) return;
      if (!loaded) {
        setNotFound(true);
        return;
      }
      const playable = getPlayableTrackData(loaded);
      playDurationRef.current = playable.durationMs;
      currentMsRef.current = -(COUNTDOWN_STEP_MS * 3);
      setDisplayMs(0);

      const hasLoopMarker = playable.loopStartMs !== null;
      setLoopEnabled(hasLoopMarker);
      loopRef.current = {
        enabled: hasLoopMarker,
        startMs: playable.loopStartMs ?? 0,
        endMs: playable.durationMs,
      };
      setTrack(loaded);
    });
    return () => {
      active = false;
    };
  }, [trackId]);

  const playable = useMemo(
    () => (track ? getPlayableTrackData(track) : null),
    [track]
  );

  loopRef.current = {
    enabled: loopEnabled,
    startMs: playable?.loopStartMs ?? 0,
    endMs: playable?.durationMs ?? 0,
  };

  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastPerf = performance.now();
    let lastUiUpdate = lastPerf;

    const tick = (now: number) => {
      const dt = (now - lastPerf) * speedRef.current;
      lastPerf = now;

      let nextMs = currentMsRef.current + dt;
      const { enabled, startMs, endMs } = loopRef.current;
      const total = playDurationRef.current;

      if (enabled && endMs > startMs + 200 && nextMs >= endMs) {
        const span = endMs - startMs;
        nextMs = startMs + ((nextMs - startMs) % span);
      } else if (!enabled && nextMs >= total + 320) {
        currentMsRef.current = -(COUNTDOWN_STEP_MS * 3);
        setDisplayMs(0);
        setIsPlaying(false);
        return;
      }

      currentMsRef.current = nextMs;

      if (now - lastUiUpdate >= 60) {
        lastUiUpdate = now;
        setDisplayMs(Math.max(0, nextMs));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => !prev);
  }, []);

  const handleRestart = useCallback(() => {
    currentMsRef.current = -(COUNTDOWN_STEP_MS * 3);
    setDisplayMs(0);
    setIsPlaying(true);
  }, []);

  const handleSeek = (ms: number) => {
    const clamped = Math.min(Math.max(0, ms), playDurationRef.current);
    currentMsRef.current = clamped;
    setDisplayMs(clamped);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRestart, handleTogglePlay]);

  const loopWrap = useMemo(
    () => ({
      enabled: loopEnabled,
      startMs: playable?.loopStartMs ?? 0,
      endMs: playable?.durationMs ?? 0,
    }),
    [loopEnabled, playable]
  );

  if (notFound) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-4 bg-slate-50 dark:bg-[#0B0D12] p-6">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Track tidak ditemukan.
        </p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="min-h-[44px] rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-slate-950 cursor-pointer"
        >
          Kembali
        </button>
      </div>
    );
  }

  if (!track || !playable) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-[#0B0D12] text-sm text-slate-500">
        Memuat...
      </div>
    );
  }

  const isDark = settings.theme === 'dark';
  const duration = Math.max(500, playable.durationMs);
  const progressPct = Math.min(100, Math.max(0, (displayMs / duration) * 100));
  const loopStartPct = ((playable.loopStartMs ?? 0) / duration) * 100;
  const loopWidthPct = Math.max(0, 100 - loopStartPct);

  return (
    <div className="h-dvh flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B0D12] dark:text-slate-100">
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800/80 shrink-0">
        <button
          type="button"
          onClick={() => {
            setIsPlaying(false);
            navigate('/');
          }}
          className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
        >
          Kembali
        </button>

        <h1 className="text-sm font-bold truncate">{track.name}</h1>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next: LabelScale =
                settings.labelScale === 'normal' ? 'large' : 'normal';
              onUpdateSettings({ labelScale: next });
            }}
            aria-label="Ukuran simbol"
            className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-bold cursor-pointer ${
              settings.labelScale === 'large'
                ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            {settings.labelScale === 'large' ? 'A+' : 'A'}
          </button>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {formatDurationMs(displayMs)} / {formatDurationMs(playable.durationMs)}
          </span>
        </div>
      </header>

      <div className="flex-1 min-h-0 p-3 sm:p-4">
        <BeatStageCanvas
          beats={playable.beats}
          durationMs={playable.durationMs}
          currentMsRef={currentMsRef}
          labelScale={settings.labelScale}
          isDark={isDark}
          loopStartMs={playable.loopStartMs}
          loopWrap={loopWrap}
          countdownStepMs={COUNTDOWN_STEP_MS}
        />
      </div>

      <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#131720] px-4 py-3 pb-safe space-y-2.5 shrink-0">
        <div
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(
              1,
              Math.max(0, (e.clientX - rect.left) / rect.width)
            );
            handleSeek(Math.round(ratio * duration));
          }}
          role="slider"
          aria-label="Posisi waktu"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={Math.round(displayMs)}
          tabIndex={0}
          className="relative h-6 flex items-center cursor-pointer"
        >
          <div className="relative h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            {loopEnabled && (
              <div
                style={{
                  left: `${loopStartPct}%`,
                  width: `${loopWidthPct}%`,
                }}
                className="absolute top-0 bottom-0 bg-cyan-500/35"
              />
            )}
            <div
              style={{ width: `${progressPct}%` }}
              className="h-full bg-amber-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="inline-flex min-h-[48px] min-w-[112px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 active:scale-[0.98] cursor-pointer"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-4 w-4 fill-current" />
                  <span>Jeda</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  <span>Putar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Ulang
            </button>

            <button
              type="button"
              onClick={() => setLoopEnabled((v) => !v)}
              className={`min-h-[48px] rounded-xl border px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                loopEnabled
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              Loop
            </button>
          </div>

          <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-800 p-0.5">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeed(s)}
                className={`min-h-[40px] rounded-lg px-2.5 text-xs font-mono font-medium transition-colors cursor-pointer ${
                  speed === s
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
};
