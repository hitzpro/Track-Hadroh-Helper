import { Mic, Pause, Play, Square } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  WaveformCanvas,
  type EditableBeatMarker,
} from '../components/WaveformCanvas';
import { createId, getTrack, saveTrack } from '../db/database';
import type {
  AppSettings,
  BeatLabel,
  LabelCase,
  Track,
} from '../types/models';
import {
  decodeAudioBlobToBuffer,
  extractWaveformPeaks,
  formatPreciseMs,
  pickSupportedAudioMimeType,
} from '../utils/audioSample';

interface TrackEditorPageProps {
  trackId?: string;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  navigate: (to: string) => void;
}

const MAX_HISTORY = 60;
const RATES = [1, 0.75, 0.5];
const ZOOMS = [1, 2, 4, 8];
const CAL_INTERVAL_MS = 600;

export const TrackEditorPage: React.FC<TrackEditorPageProps> = ({
  trackId,
  settings,
  onUpdateSettings,
  navigate,
}) => {
  const isEditExisting = Boolean(trackId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loadedTrack, setLoadedTrack] = useState<Track | null>(null);
  const [name, setName] = useState('Track Baru');
  const [durationMs, setDurationMs] = useState(0);
  const [startMs, setStartMs] = useState(0);
  const [endMs, setEndMs] = useState(0);
  const [loopStartMs, setLoopStartMs] = useState<number | null>(null);
  const [beats, setBeats] = useState<EditableBeatMarker[]>([]);
  const [letterCase, setLetterCase] = useState<LabelCase>(settings.defaultCase);
  const [activeLabel, setActiveLabel] = useState<BeatLabel>(() =>
    settings.defaultLabel === 'dot'
      ? '•'
      : settings.defaultCase === 'upper'
        ? 'D'
        : 'd'
  );

  const [mode, setMode] = useState<'tap' | 'edit'>('tap');
  const [zoom, setZoom] = useState<number>(1);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const [past, setPast] = useState<EditableBeatMarker[][]>([]);
  const [future, setFuture] = useState<EditableBeatMarker[][]>([]);
  const dragPreSnapshotRef = useRef<EditableBeatMarker[] | null>(null);

  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [hasAudio, setHasAudio] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tapFlash, setTapFlash] = useState(false);

  // Interactive tap calibration modal state
  const [calOpen, setCalOpen] = useState(false);
  const [calPhase, setCalPhase] = useState<'running' | 'done'>('running');
  const [calFlash, setCalFlash] = useState(false);
  const [calTapDiffs, setCalTapDiffs] = useState<number[]>([]);
  const [calResultMs, setCalResultMs] = useState<number>(settings.tapOffsetMs);
  const calAnchorRef = useRef<number>(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const playStartClockRef = useRef(0);
  const playStartOffsetMsRef = useRef(0);
  const isPlayingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const playbackRateRef = useRef(playbackRate);
  const durationRef = useRef(durationMs);
  const startRef = useRef(startMs);
  const endRef = useRef(endMs);
  playbackRateRef.current = playbackRate;
  durationRef.current = durationMs;
  startRef.current = startMs;
  endRef.current = endMs;

  const stopPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    isPlayingRef.current = false;
    setIsPlaying(false);
  }, []);

  const releaseAllAudio = useCallback(() => {
    stopPlayback();

    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    mediaRecorderRef.current = null;

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    audioBufferRef.current = null;
    setPeaks(null);
    setHasAudio(false);

    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, [stopPlayback]);

  useEffect(() => {
    return () => {
      releaseAllAudio();
    };
  }, [releaseAllAudio]);

  useEffect(() => {
    if (!calOpen || calPhase !== 'running') {
      setCalFlash(false);
      return;
    }

    calAnchorRef.current = performance.now() + 500;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - calAnchorRef.current;
      if (elapsed >= 0) {
        setCalFlash(elapsed % CAL_INTERVAL_MS < 130);
      } else {
        setCalFlash(false);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [calOpen, calPhase]);

  const openCalibration = () => {
    stopPlayback();
    setCalTapDiffs([]);
    setCalResultMs(settings.tapOffsetMs);
    setCalPhase('running');
    setCalOpen(true);
  };

  const handleCalibrationTap = () => {
    if (calPhase !== 'running') return;
    const now = performance.now();
    const elapsed = now - calAnchorRef.current;
    if (elapsed < -250) return;

    const nearestIdx = Math.max(0, Math.round(elapsed / CAL_INTERVAL_MS));
    const beatTime = calAnchorRef.current + nearestIdx * CAL_INTERVAL_MS;
    const diff = Math.max(-250, Math.min(250, now - beatTime));

    const next = [...calTapDiffs, diff];
    setCalTapDiffs(next);

    if (next.length >= 4) {
      const avg = next.reduce((sum, v) => sum + v, 0) / next.length;
      const clamped = Math.max(-150, Math.min(150, avg));
      const rounded = Math.round(clamped / 5) * 5;
      setCalResultMs(rounded);
      setCalPhase('done');
    }
  };

  useEffect(() => {
    if (!trackId) return;
    let active = true;
    getTrack(trackId).then((found) => {
      if (!active) return;
      if (!found) {
        navigate('/');
        return;
      }
      const s = found.startMs ?? 0;
      const e = found.endMs ?? found.durationMs;
      setLoadedTrack(found);
      setName(found.name);
      setDurationMs(found.durationMs);
      setStartMs(s);
      setEndMs(e);
      setCurrentTimeMs(s);
      currentTimeRef.current = s;
      setLoopStartMs(found.loopStartMs ?? null);
      setBeats(found.beats.map((b) => ({ ...b, locked: true })));
      setLetterCase(found.labelStyle.case);
      setActiveLabel(
        found.labelStyle.default === 'dot'
          ? '•'
          : found.labelStyle.case === 'upper'
            ? 'D'
            : 'd'
      );
      setPast([]);
      setFuture([]);
    });
    return () => {
      active = false;
    };
  }, [trackId, navigate]);

  const getOrCreateAudioContext = useCallback(async () => {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const loadDecodedBuffer = useCallback(
    (buffer: AudioBuffer) => {
      stopPlayback();
      audioBufferRef.current = buffer;
      const ms = Math.max(500, Math.round(buffer.duration * 1000));
      setDurationMs(ms);
      setStartMs(0);
      setEndMs(ms);
      setPeaks(extractWaveformPeaks(buffer));
      setHasAudio(true);
      setCurrentTimeMs(0);
      currentTimeRef.current = 0;
      setErrorMsg(null);
    },
    [stopPlayback]
  );

  const startPlaybackFrom = useCallback(
    async (fromMs: number) => {
      const total = durationRef.current;
      if (total <= 0) return;
      const rangeStart = startRef.current;
      const rangeEnd = endRef.current > rangeStart ? endRef.current : total;
      const startAt =
        fromMs < rangeStart || fromMs >= rangeEnd - 50
          ? rangeStart
          : Math.max(rangeStart, fromMs);

      stopPlayback();

      const buffer = audioBufferRef.current;
      let useAudioCtx = false;
      if (buffer) {
        const ctx = await getOrCreateAudioContext();
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = playbackRateRef.current;
        src.connect(ctx.destination);
        src.start(0, startAt / 1000);
        sourceNodeRef.current = src;
        playStartClockRef.current = ctx.currentTime;
        useAudioCtx = true;
      } else {
        playStartClockRef.current = performance.now();
      }

      playStartOffsetMsRef.current = startAt;
      isPlayingRef.current = true;
      setIsPlaying(true);

      const tick = () => {
        if (!isPlayingRef.current) return;
        const rate = playbackRateRef.current;
        let elapsedMs = 0;
        if (useAudioCtx && audioCtxRef.current) {
          elapsedMs =
            (audioCtxRef.current.currentTime - playStartClockRef.current) *
            1000 *
            rate;
        } else {
          elapsedMs = (performance.now() - playStartClockRef.current) * rate;
        }
        const pos = playStartOffsetMsRef.current + elapsedMs;
        if (pos >= rangeEnd) {
          stopPlayback();
          currentTimeRef.current = rangeStart;
          setCurrentTimeMs(rangeStart);
          return;
        }
        currentTimeRef.current = pos;
        setCurrentTimeMs(pos);
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [getOrCreateAudioContext, stopPlayback]
  );

  const togglePlayPause = () => {
    if (isPlayingRef.current) {
      stopPlayback();
    } else {
      startPlaybackFrom(currentTimeRef.current);
    }
  };

  const handleSeek = (ms: number) => {
    const clamped = Math.min(Math.max(0, ms), durationRef.current);
    currentTimeRef.current = clamped;
    setCurrentTimeMs(clamped);
    if (isPlayingRef.current) {
      startPlaybackFrom(clamped);
    }
  };

  const handleCycleRate = () => {
    const next = RATES[(RATES.indexOf(playbackRate) + 1) % RATES.length];
    setPlaybackRate(next);
    playbackRateRef.current = next;
    if (isPlayingRef.current) {
      startPlaybackFrom(currentTimeRef.current);
    }
  };

  const handleCycleZoom = () => {
    const next = ZOOMS[(ZOOMS.indexOf(zoom) + 1) % ZOOMS.length];
    setZoom(next);
  };

  const handleToggleRecord = async () => {
    if (isRecording) {
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    setErrorMsg(null);
    stopPlayback();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg('Mikrofon tidak didukung browser ini. Gunakan Impor Audio.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      const recStart = performance.now();
      setRecordMs(0);
      setIsRecording(true);

      const recTimer = window.setInterval(() => {
        setRecordMs(performance.now() - recStart);
      }, 100);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        window.clearInterval(recTimer);
        setIsRecording(false);
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;

        if (chunks.length === 0) return;
        let blob: Blob | null = new Blob(chunks, {
          type: recorder.mimeType || 'audio/webm',
        });
        chunks.length = 0;

        try {
          const ctx = await getOrCreateAudioContext();
          const buffer = await decodeAudioBlobToBuffer(blob, ctx);
          blob = null;
          loadDecodedBuffer(buffer);
        } catch {
          blob = null;
          setErrorMsg('Gagal memproses rekaman. Coba ulangi atau impor audio.');
        }
      };

      recorder.start(250);
    } catch {
      setIsRecording(false);
      setErrorMsg(
        'Izin mikrofon ditolak atau tidak tersedia. Gunakan Impor Audio.'
      );
    }
  };

  const handleImportAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    stopPlayback();

    try {
      const ctx = await getOrCreateAudioContext();
      const buffer = await decodeAudioBlobToBuffer(file, ctx);
      loadDecodedBuffer(buffer);
    } catch {
      setErrorMsg('Format audio tidak dapat diputar di browser ini.');
    } finally {
      e.target.value = '';
    }
  };

  const commitBeats = useCallback(
    (nextBeats: EditableBeatMarker[], prevSnapshot?: EditableBeatMarker[]) => {
      const snapToSave = prevSnapshot ?? beats;
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), snapToSave]);
      setFuture([]);
      setBeats([...nextBeats].sort((a, b) => a.t - b.t));
    },
    [beats]
  );

  const handleUndo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setFuture((f) => [beats, ...f]);
      setBeats(previous);
      setSelectedIndex(null);
      return p.slice(0, -1);
    });
  }, [beats]);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p, beats]);
      setBeats(next);
      setSelectedIndex(null);
      return f.slice(1);
    });
  }, [beats]);

  const recordTap = useCallback(
    (labelOverride?: BeatLabel) => {
      const total = durationRef.current;
      if (total <= 0) return;

      let rawMs = currentTimeRef.current - settings.tapOffsetMs;
      if (!isPlayingRef.current) {
        startPlaybackFrom(currentTimeRef.current);
        rawMs = currentTimeRef.current;
      }

      const t = Math.round(Math.min(Math.max(0, rawMs), total));
      const label = labelOverride ?? activeLabel;

      const nextBeats = [...beats, { t, label, locked: false }].sort(
        (a, b) => a.t - b.t
      );
      commitBeats(nextBeats);

      setTapFlash(true);
      window.setTimeout(() => setTapFlash(false), 110);
    },
    [activeLabel, beats, commitBeats, settings.tapOffsetMs, startPlaybackFrom]
  );

  const handleAddMarker = (ms: number) => {
    const rounded = Math.round(ms);
    const next = [...beats, { t: rounded, label: activeLabel, locked: false }].sort(
      (a, b) => a.t - b.t
    );
    const insertedIdx = next.findIndex(
      (b) => b.t === rounded && b.label === activeLabel && !b.locked
    );
    commitBeats(next);
    setSelectedIndex(insertedIdx >= 0 ? insertedIdx : null);
  };

  const handleMoveMarker = (index: number, ms: number) => {
    if (beats[index]?.locked) return;
    if (!dragPreSnapshotRef.current) {
      dragPreSnapshotRef.current = beats;
    }
    setBeats((prev) =>
      prev.map((b, i) => (i === index ? { ...b, t: Math.round(ms) } : b))
    );
  };

  const handleMoveMarkerCommit = () => {
    const pre = dragPreSnapshotRef.current;
    dragPreSnapshotRef.current = null;
    if (!pre) return;
    const sorted = [...beats].sort((a, b) => a.t - b.t);
    commitBeats(sorted, pre);
    setSelectedIndex(null);
  };

  const handleDeleteMarker = useCallback(
    (index: number) => {
      dragPreSnapshotRef.current = null;
      const next = beats.filter((_, i) => i !== index);
      commitBeats(next);
      setSelectedIndex(null);
    },
    [beats, commitBeats]
  );

  const handlePaletteSelect = (label: BeatLabel) => {
    setActiveLabel(label);
    if (mode === 'edit' && selectedIndex !== null && beats[selectedIndex]) {
      const next = beats.map((b, i) =>
        i === selectedIndex ? { ...b, label } : b
      );
      commitBeats(next);
    }
  };

  const handleToggleCase = () => {
    const nextCase: LabelCase = letterCase === 'upper' ? 'lower' : 'upper';
    setLetterCase(nextCase);

    const convertLabel = (lbl: BeatLabel): BeatLabel => {
      if (lbl === '•') return '•';
      return (
        nextCase === 'upper' ? lbl.toUpperCase() : lbl.toLowerCase()
      ) as BeatLabel;
    };

    setActiveLabel((prev) => convertLabel(prev));
    if (mode === 'edit' && selectedIndex !== null && beats[selectedIndex]) {
      const next = beats.map((b, i) =>
        i === selectedIndex ? { ...b, label: convertLabel(b.label) } : b
      );
      commitBeats(next);
    }
  };

  // Range & Loop `|` actions inside Mode Edit
  const handleSetStart = () => {
    const pos = Math.round(currentTimeRef.current);
    const clamped = Math.min(Math.max(0, pos), endMs - 300);
    setStartMs(clamped);
    if (loopStartMs !== null && loopStartMs < clamped) {
      setLoopStartMs(clamped);
    }
  };

  const handleSetEnd = () => {
    const pos = Math.round(currentTimeRef.current);
    const clamped = Math.max(startMs + 300, Math.min(pos, durationMs));
    setEndMs(clamped);
    if (loopStartMs !== null && loopStartMs >= clamped) {
      setLoopStartMs(null);
    }
  };

  const handleToggleLoopDivider = () => {
    if (loopStartMs !== null) {
      setLoopStartMs(null);
    } else {
      const pos = Math.round(currentTimeRef.current);
      const clamped = Math.min(Math.max(startMs, pos), endMs - 150);
      setLoopStartMs(clamped);
    }
  };

  const handleResetRange = () => {
    setStartMs(0);
    setEndMs(durationMs);
    setLoopStartMs(null);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if (
        mode === 'edit' &&
        selectedIndex !== null &&
        (e.key === 'Delete' || e.key === 'Backspace')
      ) {
        e.preventDefault();
        handleDeleteMarker(selectedIndex);
        return;
      }

      if (mode === 'tap' && !e.repeat) {
        if (e.code === 'Space') {
          e.preventDefault();
          recordTap();
        } else if (['d', 't', 'k'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          const ch =
            letterCase === 'upper'
              ? e.key.toUpperCase()
              : e.key.toLowerCase();
          recordTap(ch as BeatLabel);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleDeleteMarker,
    handleRedo,
    handleUndo,
    letterCase,
    mode,
    recordTap,
    selectedIndex,
  ]);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMsg('Nama track wajib diisi.');
      return;
    }

    const finalDuration =
      durationMs > 0
        ? durationMs
        : beats.length > 0
          ? beats[beats.length - 1].t + 1000
          : 4000;

    const finalStart = Math.min(Math.max(0, Math.round(startMs)), finalDuration - 200);
    const finalEnd =
      endMs > finalStart ? Math.min(Math.round(endMs), finalDuration) : finalDuration;

    const now = Date.now();
    const track: Track = {
      id: loadedTrack ? loadedTrack.id : createId('t'),
      name: trimmed,
      durationMs: finalDuration,
      bpm: null,
      startMs: finalStart,
      endMs: finalEnd,
      loopStartMs:
        loopStartMs !== null && loopStartMs >= finalStart && loopStartMs < finalEnd
          ? Math.round(loopStartMs)
          : null,
      labelStyle: {
        default: activeLabel === '•' ? 'dot' : 'letter',
        case: letterCase,
      },
      beats: [...beats]
        .sort((a, b) => a.t - b.t)
        .map(({ t, label }) => ({ t, label })),
      createdAt: loadedTrack ? loadedTrack.createdAt : now,
      updatedAt: now,
    };

    await saveTrack(track);
    releaseAllAudio();
    navigate('/');
  };

  const letterChoices: BeatLabel[] =
    letterCase === 'upper' ? ['D', 'T', 'K'] : ['d', 't', 'k'];
  const paletteChoices: BeatLabel[] = ['•', ...letterChoices];

  const isDark = settings.theme === 'dark';

  return (
    <div className="space-y-3.5">
      {/* Row 1: Name + Save */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama track"
          aria-label="Nama track"
          className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3.5 py-2 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
        />
        <button
          type="button"
          onClick={handleSave}
          className="min-h-[44px] rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Simpan
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={handleImportAudio}
        className="hidden"
      />

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {isEditExisting && !hasAudio && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
          Rekam ulang atau impor sample untuk audio. Ketukan lama dapat diklik untuk ganti simbol.
        </div>
      )}

      {/* Waveform or Direct Record/Import Empty Box */}
      {durationMs > 0 ? (
        <WaveformCanvas
          peaks={peaks}
          durationMs={durationMs}
          startMs={startMs}
          endMs={endMs > 0 ? endMs : durationMs}
          currentTimeMs={currentTimeMs}
          isPlaying={isPlaying}
          zoom={zoom}
          loopStartMs={loopStartMs}
          beats={beats}
          selectedIndex={selectedIndex}
          mode={mode}
          ghostMode={isEditExisting && !hasAudio}
          isDark={isDark}
          onSeek={handleSeek}
          onSelectMarker={setSelectedIndex}
          onAddMarker={handleAddMarker}
          onMoveMarker={handleMoveMarker}
          onMoveMarkerCommit={handleMoveMarkerCommit}
          onDeleteMarker={handleDeleteMarker}
          onMoveLoopStart={setLoopStartMs}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 h-48 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white/50 dark:bg-[#0E121B] px-4">
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleRecord}
              className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold cursor-pointer ${
                isRecording
                  ? 'bg-rose-600 text-white'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-4 w-4 fill-current" />
                  <span className="font-mono tabular-nums">
                    Stop ({formatPreciseMs(recordMs)})
                  </span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  <span>Rekam Mic</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isRecording}
              className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131720] px-5 text-sm font-medium text-slate-800 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Impor Audio
            </button>
          </div>
        </div>
      )}

      {/* Clean Mobile-Friendly Transport & Source Strip */}
      {durationMs > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={togglePlayPause}
                disabled={isRecording}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    <span>Jeda</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Putar</span>
                  </>
                )}
              </button>

              <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums truncate">
                {formatPreciseMs(currentTimeMs)} / {formatPreciseMs(durationMs)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCycleRate}
                aria-label="Kecepatan putar"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {playbackRate}x
              </button>
              <button
                type="button"
                onClick={handleCycleZoom}
                aria-label="Zoom waveform"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                Z {zoom}x
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={handleToggleRecord}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                isRecording
                  ? 'bg-rose-600 text-white'
                  : 'border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="font-mono tabular-nums">
                    Stop ({formatPreciseMs(recordMs)})
                  </span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  <span>Rekam Ulang</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isRecording}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
            >
              Impor Audio
            </button>
          </div>
        </div>
      )}

      {/* Mode Segmented Control */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-1">
        <button
          type="button"
          onClick={() => {
            setMode('tap');
            setSelectedIndex(null);
          }}
          className={`min-h-[42px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            mode === 'tap'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Mode Tap
        </button>
        <button
          type="button"
          onClick={() => setMode('edit')}
          className={`min-h-[42px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            mode === 'edit'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Mode Edit
        </button>
      </div>

      {/* Palette + Undo/Redo */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5">
        <div className="flex items-center gap-1.5">
          {paletteChoices.map((lbl) => {
            const currentSelected =
              mode === 'edit' && selectedIndex !== null && beats[selectedIndex]
                ? beats[selectedIndex].label === lbl
                : activeLabel === lbl;
            return (
              <button
                key={lbl}
                type="button"
                onClick={() => handlePaletteSelect(lbl)}
                className={`min-h-[42px] min-w-[40px] rounded-xl border text-sm font-mono font-bold transition-colors cursor-pointer ${
                  currentSelected
                    ? 'border-amber-500 bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                }`}
              >
                {lbl}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleToggleCase}
            className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            {letterCase === 'upper' ? 'A→a' : 'a→A'}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={past.length === 0}
            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
          >
            Undo
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={future.length === 0}
            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
          >
            Redo
          </button>
          {mode === 'edit' && selectedIndex !== null && (
            <button
              type="button"
              onClick={() => handleDeleteMarker(selectedIndex)}
              className="min-h-[40px] rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white cursor-pointer"
            >
              Hapus
            </button>
          )}
        </div>
      </div>

      {/* Mode Edit: Set Awal, Set Akhir, Pasang |, Reset */}
      {mode === 'edit' && durationMs > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums px-1">
            <span>Awal {formatPreciseMs(startMs)}</span>
            {loopStartMs !== null && (
              <span className="text-cyan-600 dark:text-cyan-400">
                | {formatPreciseMs(loopStartMs)}
              </span>
            )}
            <span>Akhir {formatPreciseMs(endMs > 0 ? endMs : durationMs)}</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={handleSetStart}
              className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
            >
              Set Awal
            </button>
            <button
              type="button"
              onClick={handleSetEnd}
              className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
            >
              Set Akhir
            </button>
            <button
              type="button"
              onClick={handleToggleLoopDivider}
              className={`min-h-[42px] rounded-xl border text-xs font-mono font-semibold cursor-pointer ${
                loopStartMs !== null
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {loopStartMs !== null ? 'Hapus |' : 'Pasang |'}
            </button>
            <button
              type="button"
              onClick={handleResetRange}
              className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>
      )}

      {/* Big Thumb-Friendly Tap Button + Calibration */}
      {mode === 'tap' && (
        <div className="space-y-2">
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={openCalibration}
              className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3 text-xs font-mono font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Kalibrasi ({settings.tapOffsetMs >= 0 ? `+${settings.tapOffsetMs}` : settings.tapOffsetMs} ms)
            </button>
          </div>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              recordTap();
            }}
            disabled={durationMs <= 0 || isRecording}
            className={`w-full h-20 rounded-2xl text-lg font-extrabold tracking-wide transition-transform select-none cursor-pointer disabled:opacity-40 ${
              tapFlash
                ? 'bg-amber-400 text-slate-950 scale-[0.99]'
                : 'bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-[0.98]'
            }`}
          >
            TAP KETUKAN ({activeLabel}) · {beats.length}
          </button>
        </div>
      )}

      {calOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cal-dialog-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2
                id="cal-dialog-title"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                Kalibrasi Tap
              </h2>
              <button
                type="button"
                onClick={() => setCalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Tutup
              </button>
            </div>

            {calPhase === 'running' ? (
              <>
                <div className="flex flex-col items-center gap-3 py-3">
                  <div
                    className={`h-16 w-16 rounded-full border-4 transition-transform duration-75 ${
                      calFlash
                        ? 'border-amber-400 bg-amber-500 scale-110'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 scale-100'
                    }`}
                  />
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Ketuk saat lampu menyala · {calTapDiffs.length} / 4
                  </span>
                </div>

                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleCalibrationTap();
                  }}
                  className="w-full h-16 rounded-2xl bg-amber-500 text-base font-extrabold text-slate-950 active:scale-[0.98] select-none cursor-pointer"
                >
                  TAP
                </button>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] p-4 text-center">
                  <div className="font-mono text-2xl font-bold text-amber-500 tabular-nums">
                    {calResultMs >= 0 ? `+${calResultMs}` : calResultMs} ms
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCalTapDiffs([]);
                      setCalPhase('running');
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Ulangi
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onUpdateSettings({ tapOffsetMs: 0 });
                      setCalOpen(false);
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Reset 0 ms
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onUpdateSettings({ tapOffsetMs: calResultMs });
                      setCalOpen(false);
                    }}
                    className="min-h-[44px] rounded-xl bg-amber-500 text-xs font-bold text-slate-950 cursor-pointer"
                  >
                    Simpan
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
