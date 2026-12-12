import {
  Mic,
  MoreHorizontal,
  Pause,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BeatStageCanvas, type LoopWrapConfig } from '../components/BeatStageCanvas';
import {
  formatDurationMs,
  getCombo,
  listTracks,
  resolveComboLaneTrack,
} from '../db/database';
import { useWakeLock } from '../hooks/useWakeLock';
import type { AppSettings, Combo, LabelScale, Track } from '../types/models';
import {
  getPlayableTrackData,
  pickSupportedAudioMimeType,
} from '../utils/audioSample';
import { playBeatClickSound, unlockClickAudio } from '../utils/clickSound';

interface PlayComboPageProps {
  comboId: string;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  navigate: (to: string) => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25];
const COUNTDOWN_STEP_MS = 650;

export const PlayComboPage: React.FC<PlayComboPageProps> = ({
  comboId,
  settings,
  onUpdateSettings,
  navigate,
}) => {
  const [combo, setCombo] = useState<Combo | null>(null);
  const [trackMap, setTrackMap] = useState<Map<string, Track>>(new Map());
  const [notFound, setNotFound] = useState(false);

  const [speed, setSpeed] = useState<number>(1);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [tickSoundEnabled, setTickSoundEnabled] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [displayMs, setDisplayMs] = useState(0);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // In-memory voice recording state (never persisted to storage)
  const [isRecording, setIsRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedDurationMs, setRecordedDurationMs] = useState(0);

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));

  const currentMsRef = useRef<number>(-(COUNTDOWN_STEP_MS * 3));
  const speedRef = useRef<number>(1);
  const loopRef = useRef<boolean>(false);
  const tickSoundRef = useRef<boolean>(true);
  const totalDurationRef = useRef<number>(1000);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const recStartClockRef = useRef<number>(0);
  const recordedUrlRef = useRef<string | null>(null);

  speedRef.current = speed;
  loopRef.current = loopEnabled;
  tickSoundRef.current = tickSoundEnabled;

  useWakeLock(isPlaying || isRecording);

  const revokeRecordedAudio = useCallback(() => {
    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = null;
    }
    setRecordedAudioUrl(null);
    setRecordedDurationMs(0);
  }, []);

  const releaseRecordingResources = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore
        }
      }
    }
    mediaRecorderRef.current = null;

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    setIsRecording(false);
    setRecordMs(0);
    revokeRecordedAudio();
  }, [revokeRecordedAudio]);

  useEffect(() => {
    return () => {
      releaseRecordingResources();
    };
  }, [releaseRecordingResources]);

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const laneEntries = useMemo(() => {
    if (!combo) return [];
    return combo.lanes.map((lane, idx) => {
      const tr = resolveComboLaneTrack(lane, trackMap);
      const playable = tr
        ? getPlayableTrackData(tr)
        : { durationMs: 4000, beats: [], loopStartMs: null };
      const loopWrap: LoopWrapConfig = {
        enabled: loopEnabled,
        startMs: playable.loopStartMs ?? 0,
        endMs: playable.durationMs,
      };
      return {
        key: `${lane.trackId ?? 'emb'}_${idx}`,
        offsetMs: lane.offsetMs,
        name: tr?.name ?? 'Track Hilang',
        playable,
        loopWrap,
        tickSound: lane.tickSound ?? idx > 0,
      };
    });
  }, [combo, trackMap, loopEnabled]);

  const laneEntriesRef = useRef(laneEntries);
  laneEntriesRef.current = laneEntries;

  useEffect(() => {
    let active = true;
    Promise.all([getCombo(comboId), listTracks()]).then(([loaded, allTracks]) => {
      if (!active) return;
      if (!loaded) {
        setNotFound(true);
        return;
      }
      const map = new Map(allTracks.map((t) => [t.id, t]));
      const totalDur = Math.max(
        1000,
        loaded.lanes.reduce((max, l) => {
          const tr = resolveComboLaneTrack(l, map);
          const p = tr ? getPlayableTrackData(tr) : null;
          return Math.max(max, l.offsetMs + (p?.durationMs ?? 0));
        }, 0)
      );
      const lane0Track = loaded.lanes[0]
        ? resolveComboLaneTrack(loaded.lanes[0], map)
        : null;
      const lane0Playable = lane0Track ? getPlayableTrackData(lane0Track) : null;
      const hasEmbedded = loaded.lanes.some((l) => Array.isArray(l.beats));
      if (hasEmbedded || lane0Playable?.loopStartMs != null) {
        setLoopEnabled(true);
      }

      totalDurationRef.current = totalDur;
      currentMsRef.current = -(COUNTDOWN_STEP_MS * 3);
      setDisplayMs(0);
      setTrackMap(map);
      setCombo(loaded);
    });
    return () => {
      active = false;
    };
  }, [comboId]);

  // Global single-clock rAF loop: when Loop is ON, global clock runs continuously while each lane loops its own [| .. end]
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastPerf = performance.now();
    let lastUi = lastPerf;

    const tick = (now: number) => {
      const dt = (now - lastPerf) * speedRef.current;
      lastPerf = now;

      const prevMs = currentMsRef.current;
      const nextMs = prevMs + dt;
      const total = totalDurationRef.current;

      if (!loopRef.current && nextMs >= total + 320) {
        currentMsRef.current = -(COUNTDOWN_STEP_MS * 3);
        setDisplayMs(0);
        setIsPlaying(false);
        return;
      }

      if (tickSoundRef.current) {
        const entries = laneEntriesRef.current;
        for (let lIdx = 0; lIdx < entries.length; lIdx++) {
          const entry = entries[lIdx];
          if (!entry.tickSound) continue;

          const prevRaw = prevMs - entry.offsetMs;
          const nextRaw = nextMs - entry.offsetMs;
          if (nextRaw < 0) continue;

          const wrap = entry.loopWrap;
          const activeSpan =
            wrap.enabled && wrap.endMs > wrap.startMs + 100
              ? wrap.endMs - wrap.startMs
              : 0;
          const wrapPos = (raw: number) =>
            activeSpan > 0 && raw >= wrap.endMs
              ? wrap.startMs + ((raw - wrap.endMs) % activeSpan)
              : raw;

          const prevPos = wrapPos(prevRaw);
          const nextPos = wrapPos(nextRaw);
          const beats = entry.playable.beats;

          for (let i = 0; i < beats.length; i++) {
            const b = beats[i];
            let crossed = false;
            if (prevRaw < 0) {
              crossed = b.t >= 0 && b.t <= nextPos;
            } else if (nextPos >= prevPos) {
              crossed = b.t > prevPos && b.t <= nextPos;
            } else {
              crossed =
                (b.t > prevPos && b.t <= wrap.endMs) ||
                (b.t >= wrap.startMs && b.t <= nextPos);
            }
            if (crossed) {
              playBeatClickSound(b.label);
            }
          }
        }
      }

      currentMsRef.current = nextMs;
      if (now - lastUi >= 60) {
        lastUi = now;
        setDisplayMs(Math.max(0, nextMs));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev) unlockClickAudio();
      return !prev;
    });
  }, []);

  const handleRestart = useCallback(() => {
    unlockClickAudio();
    currentMsRef.current = -(COUNTDOWN_STEP_MS * 3);
    setDisplayMs(0);
    setIsPlaying(true);
    setMoreMenuOpen(false);
  }, []);

  const handleToggleLabelScale = () => {
    const next: LabelScale =
      settings.labelScale === 'normal' ? 'large' : 'normal';
    onUpdateSettings({ labelScale: next });
  };

  const handleCycleSpeed = () => {
    const nextIdx = (SPEEDS.indexOf(speed) + 1) % SPEEDS.length;
    setSpeed(SPEEDS[nextIdx]);
  };

  const handleStartRecording = async () => {
    setRecordError(null);
    setMoreMenuOpen(false);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setRecordError('Mikrofon tidak didukung di browser ini.');
      return;
    }

    revokeRecordedAudio();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recStartClockRef.current = performance.now();
      setRecordMs(0);
      setIsRecording(true);

      if (recTimerRef.current !== null) {
        window.clearInterval(recTimerRef.current);
      }
      recTimerRef.current = window.setInterval(() => {
        setRecordMs(performance.now() - recStartClockRef.current);
      }, 100);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (recTimerRef.current !== null) {
          window.clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        const finalDur = Math.max(0, performance.now() - recStartClockRef.current);
        setIsRecording(false);
        setRecordMs(0);

        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;

        if (chunks.length === 0) return;

        const blob = new Blob(chunks, {
          type: recorder.mimeType || 'audio/webm',
        });
        chunks.length = 0;

        const url = URL.createObjectURL(blob);
        recordedUrlRef.current = url;
        setRecordedDurationMs(finalDur);
        setRecordedAudioUrl(url);
      };

      recorder.start(250);
      unlockClickAudio();
      setIsPlaying((playing) => (playing ? playing : true));
    } catch {
      setIsRecording(false);
      setRecordError('Izin mikrofon ditolak atau tidak tersedia.');
    }
  };

  const handleStopRecording = () => {
    setMoreMenuOpen(false);
    setIsPlaying(false);
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    }
  };

  const handleExit = () => {
    setIsPlaying(false);
    releaseRecordingResources();
    navigate('/');
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (recordedAudioUrl) return;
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
  }, [handleRestart, handleTogglePlay, recordedAudioUrl]);

  if (notFound) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-4 bg-slate-50 dark:bg-[#0B0D12] p-6">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Gabungan tidak ditemukan.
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

  if (!combo) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-[#0B0D12] text-sm text-slate-500">
        Memuat...
      </div>
    );
  }

  const isDark = settings.theme === 'dark';
  const isPortrait = viewport.height > viewport.width;
  const isDuoMirrorLayout =
    isPortrait && viewport.width < 1024 && laneEntries.length === 2;

  const expandableMenuContent = (
    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800/80">
      <button
        type="button"
        onClick={isRecording ? handleStopRecording : handleStartRecording}
        className={`inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold cursor-pointer ${
          isRecording
            ? 'border-rose-500 bg-rose-600 text-white'
            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
        }`}
      >
        {isRecording ? (
          <>
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>Stop</span>
          </>
        ) : (
          <>
            <Mic className="h-3.5 w-3.5" />
            <span>Rekam</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={handleRestart}
        className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
      >
        Ulang
      </button>

      <button
        type="button"
        onClick={handleCycleSpeed}
        aria-label="Kecepatan putar"
        className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 px-2 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
      >
        {speed}x
      </button>

      <button
        type="button"
        onClick={handleToggleLabelScale}
        aria-label="Ukuran simbol"
        className={`min-h-[42px] rounded-xl border px-2 text-xs font-bold cursor-pointer ${
          settings.labelScale === 'large'
            ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
        }`}
      >
        {settings.labelScale === 'large' ? 'A+' : 'A'}
      </button>

      <button
        type="button"
        onClick={() => setLoopEnabled((v) => !v)}
        className={`min-h-[42px] rounded-xl border px-2 text-xs font-semibold cursor-pointer ${
          loopEnabled
            ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
        }`}
      >
        Loop
      </button>

      <button
        type="button"
        onClick={() => {
          unlockClickAudio();
          setTickSoundEnabled((v) => !v);
        }}
        className={`inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold cursor-pointer ${
          tickSoundEnabled
            ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
            : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
        }`}
      >
        {tickSoundEnabled ? (
          <>
            <Volume2 className="h-3.5 w-3.5" />
            <span>Suara</span>
          </>
        ) : (
          <>
            <VolumeX className="h-3.5 w-3.5" />
            <span>Bisu</span>
          </>
        )}
      </button>
    </div>
  );

  const recordingModal = recordedAudioUrl ? (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-result-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-5 shadow-xl space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2
            id="record-result-title"
            className="text-base font-bold text-slate-900 dark:text-slate-100"
          >
            Hasil Rekaman
          </h2>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {formatDurationMs(recordedDurationMs)}
          </span>
        </div>

        <audio
          controls
          src={recordedAudioUrl}
          className="w-full"
        />

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Rekaman hanya di memori dan otomatis terhapus saat ditutup.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              revokeRecordedAudio();
              handleStartRecording();
            }}
            className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Rekam Ulang
          </button>
          <button
            type="button"
            onClick={revokeRecordedAudio}
            className="min-h-[44px] rounded-xl bg-amber-500 text-xs font-bold text-slate-950 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (isDuoMirrorLayout) {
    const topLane = laneEntries[0];
    const bottomLane = laneEntries[1];

    return (
      <div className="h-dvh flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B0D12] dark:text-slate-100 p-2 gap-2">
        <div className="flex-1 min-h-0">
          <BeatStageCanvas
            beats={topLane.playable.beats}
            durationMs={topLane.playable.durationMs}
            currentMsRef={currentMsRef}
            offsetMs={topLane.offsetMs}
            labelScale={settings.labelScale}
            isDark={isDark}
            loopStartMs={topLane.playable.loopStartMs}
            loopWrap={topLane.loopWrap}
            countdownStepMs={COUNTDOWN_STEP_MS}
            headerLabel={topLane.name}
          />
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-2.5 py-2 space-y-2 shrink-0">
          {recordError && (
            <div className="rounded-xl bg-rose-500/15 px-3 py-1.5 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{recordError}</span>
              <button
                type="button"
                onClick={() => setRecordError(null)}
                className="font-semibold underline cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExit}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              Kembali
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex min-h-[44px] min-w-[96px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-slate-950 whitespace-nowrap cursor-pointer"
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

              {isRecording && (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white whitespace-nowrap cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="font-mono tabular-nums">
                    {formatDurationMs(recordMs)}
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-label="Menu lainnya"
              aria-expanded={moreMenuOpen}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border px-3 cursor-pointer ${
                moreMenuOpen
                  ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>

          {moreMenuOpen && expandableMenuContent}
        </div>

        <div className="flex-1 min-h-0">
          <BeatStageCanvas
            beats={bottomLane.playable.beats}
            durationMs={bottomLane.playable.durationMs}
            currentMsRef={currentMsRef}
            offsetMs={bottomLane.offsetMs}
            labelScale={settings.labelScale}
            isDark={isDark}
            loopStartMs={bottomLane.playable.loopStartMs}
            loopWrap={bottomLane.loopWrap}
            countdownStepMs={COUNTDOWN_STEP_MS}
            mirrored
            headerLabel={bottomLane.name}
          />
        </div>

        {recordingModal}
      </div>
    );
  }

  return (
    <div className="h-dvh flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B0D12] dark:text-slate-100">
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800/80 shrink-0">
        <button
          type="button"
          onClick={handleExit}
          className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
        >
          Kembali
        </button>

        <h1 className="text-sm font-bold truncate">{combo.name}</h1>

        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          {loopEnabled
            ? formatDurationMs(displayMs)
            : `${formatDurationMs(displayMs)} / ${formatDurationMs(
                totalDurationRef.current
              )}`}
        </span>
      </header>

      {recordError && (
        <div className="mx-4 mt-2 rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between gap-2 shrink-0">
          <span>{recordError}</span>
          <button
            type="button"
            onClick={() => setRecordError(null)}
            className="font-semibold underline cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col gap-3 p-3 sm:p-4">
        {laneEntries.map((entry) => (
          <div key={entry.key} className="flex-1 min-h-0">
            <BeatStageCanvas
              beats={entry.playable.beats}
              durationMs={entry.playable.durationMs}
              currentMsRef={currentMsRef}
              offsetMs={entry.offsetMs}
              labelScale={settings.labelScale}
              isDark={isDark}
              loopStartMs={entry.playable.loopStartMs}
              loopWrap={entry.loopWrap}
              countdownStepMs={COUNTDOWN_STEP_MS}
              headerLabel={entry.name}
            />
          </div>
        ))}
      </div>

      <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#131720] px-4 py-2.5 pb-safe space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex min-h-[46px] min-w-[108px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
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

          {isRecording ? (
            <button
              type="button"
              onClick={handleStopRecording}
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white cursor-pointer"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span className="font-mono tabular-nums">
                Stop ({formatDurationMs(recordMs)})
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartRecording}
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Mic className="h-4 w-4" />
              <span>Rekam</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMoreMenuOpen((v) => !v)}
            aria-label="Menu lainnya"
            aria-expanded={moreMenuOpen}
            className={`inline-flex min-h-[46px] min-w-[46px] items-center justify-center rounded-xl border px-3 cursor-pointer ${
              moreMenuOpen
                ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>

        {moreMenuOpen && expandableMenuContent}
      </footer>

      {recordingModal}
    </div>
  );
};
