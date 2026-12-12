import { Mic, Pause, Play, Square, Volume2, VolumeX } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BeatStageCanvas, type LoopWrapConfig } from '../components/BeatStageCanvas';
import {
  WaveformCanvas,
  type EditableBeatMarker,
} from '../components/WaveformCanvas';
import {
  createId,
  getCombo,
  listTracks,
  resolveComboLaneTrack,
  saveCombo,
} from '../db/database';
import type {
  AppSettings,
  BeatLabel,
  BeatMarker,
  Combo,
  LabelCase,
} from '../types/models';
import {
  decodeAudioBlobToBuffer,
  extractWaveformPeaks,
  formatPreciseMs,
  getPlayableTrackData,
  pickSupportedAudioMimeType,
} from '../utils/audioSample';
import { playBeatClickSound, unlockClickAudio } from '../utils/clickSound';

interface ComboEditorPageProps {
  comboId?: string;
  settings: AppSettings;
  navigate: (to: string) => void;
}

const MAX_HISTORY = 60;
const T1_RATES = [1, 0.75, 0.5];
const T1_ZOOMS = [1, 2, 4, 8];
const SYNC_SPEEDS = [1, 0.75, 0.5];
const COUNTDOWN_STEP_MS = 650;

function wrapMs(val: number, span: number): number {
  const safeSpan = Math.max(500, span);
  return Math.round(((val % safeSpan) + safeSpan) % safeSpan);
}

export const ComboEditorPage: React.FC<ComboEditorPageProps> = ({
  comboId,
  settings,
  navigate,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [ready, setReady] = useState(false);
  const [loadedCombo, setLoadedCombo] = useState<Combo | null>(null);
  const [name, setName] = useState('Duo Baru');
  const [step, setStep] = useState<'track1' | 'track2'>('track1');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // ================= Track 1 (Independent Solo-style creator) =================
  const [t1Name, setT1Name] = useState('Bass');
  const [t1DurationMs, setT1DurationMs] = useState(0);
  const [t1StartMs, setT1StartMs] = useState(0);
  const [t1EndMs, setT1EndMs] = useState(0);
  const [t1LoopStartMs, setT1LoopStartMs] = useState<number | null>(null);
  const [t1Beats, setT1Beats] = useState<EditableBeatMarker[]>([]);
  const [t1LetterCase, setT1LetterCase] = useState<LabelCase>(
    settings.defaultCase
  );
  const [t1ActiveLabel, setT1ActiveLabel] = useState<BeatLabel>(() =>
    settings.defaultLabel === 'dot'
      ? '•'
      : settings.defaultCase === 'upper'
        ? 'D'
        : 'd'
  );
  const [t1Mode, setT1Mode] = useState<'tap' | 'edit'>('tap');
  const [t1Zoom, setT1Zoom] = useState<number>(1);
  const [t1Rate, setT1Rate] = useState<number>(1);
  const [t1SelectedIndex, setT1SelectedIndex] = useState<number | null>(null);
  const [t1Past, setT1Past] = useState<EditableBeatMarker[][]>([]);
  const [t1Future, setT1Future] = useState<EditableBeatMarker[][]>([]);
  const t1DragPreRef = useRef<EditableBeatMarker[] | null>(null);

  const [t1Peaks, setT1Peaks] = useState<Float32Array | null>(null);
  const [t1HasAudio, setT1HasAudio] = useState(false);
  const [t1IsRecording, setT1IsRecording] = useState(false);
  const [t1RecordMs, setT1RecordMs] = useState(0);
  const [t1IsPlaying, setT1IsPlaying] = useState(false);
  const [t1CurrentTimeMs, setT1CurrentTimeMs] = useState(0);
  const [t1TapFlash, setT1TapFlash] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const t1RafRef = useRef<number | null>(null);

  const t1PlayClockRef = useRef(0);
  const t1PlayOffsetRef = useRef(0);
  const t1IsPlayingRef = useRef(false);
  const t1CurrentRef = useRef(0);
  const t1RateRef = useRef(t1Rate);
  const t1DurationRef = useRef(t1DurationMs);
  const t1StartRef = useRef(t1StartMs);
  const t1EndRef = useRef(t1EndMs);
  t1RateRef.current = t1Rate;
  t1DurationRef.current = t1DurationMs;
  t1StartRef.current = t1StartMs;
  t1EndRef.current = t1EndMs;

  // ================= Track 2 (Synced on top of Track 1 Loop + Tik-Tak) =================
  const [t2Name, setT2Name] = useState('Keprak');
  const [t2CycleMult, setT2CycleMult] = useState<1 | 2>(1);
  const [t2TickSound, setT2TickSound] = useState(true);
  const [t2Beats, setT2Beats] = useState<BeatMarker[]>([]);
  const [t2Past, setT2Past] = useState<BeatMarker[][]>([]);
  const [t2LetterCase, setT2LetterCase] = useState<LabelCase>(
    settings.defaultCase
  );
  const [t2ActiveLabel, setT2ActiveLabel] = useState<BeatLabel>(() =>
    settings.defaultLabel === 'dot'
      ? '•'
      : settings.defaultCase === 'upper'
        ? 'T'
        : 't'
  );
  const [t2SelectedIndex, setT2SelectedIndex] = useState<number | null>(null);
  const [t2DragDraft, setT2DragDraft] = useState<BeatMarker[] | null>(null);
  const t2DragPreRef = useRef<BeatMarker[] | null>(null);
  const [t2TapFlash, setT2TapFlash] = useState(false);

  const [isSyncPlaying, setIsSyncPlaying] = useState(false);
  const [syncSpeed, setSyncSpeed] = useState<number>(1);
  const [syncDisplayMs, setSyncDisplayMs] = useState(0);

  const syncMsRef = useRef(0);
  const syncSpeedRef = useRef(1);
  const t2TickSoundRef = useRef(t2TickSound);
  const t2BeatsRef = useRef(t2Beats);
  const lastManualTapRef = useRef<{ t: number; at: number } | null>(null);
  syncSpeedRef.current = syncSpeed;
  t2TickSoundRef.current = t2TickSound;
  t2BeatsRef.current = t2DragDraft ?? t2Beats;

  // Derived Track 1 playable + loop geometry
  const t1Playable = useMemo(
    () =>
      getPlayableTrackData({
        durationMs: Math.max(500, t1DurationMs),
        startMs: t1StartMs,
        endMs: t1EndMs > t1StartMs ? t1EndMs : t1DurationMs,
        loopStartMs: t1LoopStartMs,
        beats: t1Beats,
      }),
    [t1DurationMs, t1StartMs, t1EndMs, t1LoopStartMs, t1Beats]
  );

  const t1LoopStart = t1Playable.loopStartMs ?? 0;
  const t1CycleMs = Math.max(500, t1Playable.durationMs - t1LoopStart);
  const t2DurationMs = t1CycleMs * t2CycleMult;

  const t1LoopStartRef = useRef(t1LoopStart);
  const t2DurationRef = useRef(t2DurationMs);
  t1LoopStartRef.current = t1LoopStart;
  t2DurationRef.current = t2DurationMs;

  const stopT1Playback = useCallback(() => {
    if (t1RafRef.current !== null) {
      cancelAnimationFrame(t1RafRef.current);
      t1RafRef.current = null;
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
    t1IsPlayingRef.current = false;
    setT1IsPlaying(false);
  }, []);

  const releaseAllAudio = useCallback(() => {
    stopT1Playback();
    setIsSyncPlaying(false);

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
    setT1Peaks(null);
    setT1HasAudio(false);

    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, [stopT1Playback]);

  useEffect(() => {
    return () => {
      releaseAllAudio();
    };
  }, [releaseAllAudio]);

  // Load existing combo if editing
  useEffect(() => {
    if (!comboId) {
      setReady(true);
      return;
    }
    let active = true;
    Promise.all([getCombo(comboId), listTracks()]).then(
      ([existing, allTracks]) => {
        if (!active) return;
        if (!existing) {
          navigate('/');
          return;
        }
        const trackMap = new Map(allTracks.map((t) => [t.id, t]));
        const lane0 = existing.lanes[0];
        const lane1 = existing.lanes[1];
        const tr1 = lane0 ? resolveComboLaneTrack(lane0, trackMap) : null;
        const tr2 = lane1 ? resolveComboLaneTrack(lane1, trackMap) : null;

        setLoadedCombo(existing);
        setName(existing.name);

        if (tr1) {
          const s = tr1.startMs ?? 0;
          const e = tr1.endMs ?? tr1.durationMs;
          setT1Name(tr1.name);
          setT1DurationMs(tr1.durationMs);
          setT1StartMs(s);
          setT1EndMs(e);
          setT1LoopStartMs(tr1.loopStartMs ?? null);
          setT1CurrentTimeMs(s);
          t1CurrentRef.current = s;
          setT1Beats(tr1.beats.map((b) => ({ ...b, locked: true })));
          setT1LetterCase(tr1.labelStyle.case);
          setT1ActiveLabel(
            tr1.labelStyle.default === 'dot'
              ? '•'
              : tr1.labelStyle.case === 'upper'
                ? 'D'
                : 'd'
          );

          const p1 = getPlayableTrackData(tr1);
          const loopStart = p1.loopStartMs ?? 0;
          const cycle = Math.max(500, p1.durationMs - loopStart);
          syncMsRef.current = loopStart;
          setSyncDisplayMs(0);

          if (tr2) {
            const p2 = getPlayableTrackData(tr2);
            const mult = p2.durationMs >= cycle * 1.5 ? 2 : 1;
            setT2CycleMult(mult);
            setT2Name(tr2.name);
            setT2TickSound(lane1?.tickSound ?? true);
            setT2Beats(
              p2.beats.map((b) => ({
                t: wrapMs(b.t, cycle * mult),
                label: b.label,
              }))
            );
            setT2LetterCase(tr2.labelStyle.case);
            setT2ActiveLabel(
              tr2.labelStyle.default === 'dot'
                ? '•'
                : tr2.labelStyle.case === 'upper'
                  ? 'T'
                  : 't'
            );
          }

          setStep('track2');
        }
        setReady(true);
      }
    );
    return () => {
      active = false;
    };
  }, [comboId, navigate]);

  // ================= Track 1 Audio & Beat Actions =================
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
      stopT1Playback();
      audioBufferRef.current = buffer;
      const ms = Math.max(500, Math.round(buffer.duration * 1000));
      setT1DurationMs(ms);
      setT1StartMs(0);
      setT1EndMs(ms);
      setT1Peaks(extractWaveformPeaks(buffer));
      setT1HasAudio(true);
      setT1CurrentTimeMs(0);
      t1CurrentRef.current = 0;
      setErrorMsg(null);
    },
    [stopT1Playback]
  );

  const startT1PlaybackFrom = useCallback(
    async (fromMs: number) => {
      const total = t1DurationRef.current;
      if (total <= 0) return;
      const rangeStart = t1StartRef.current;
      const rangeEnd = t1EndRef.current > rangeStart ? t1EndRef.current : total;
      const startAt =
        fromMs < rangeStart || fromMs >= rangeEnd - 50
          ? rangeStart
          : Math.max(rangeStart, fromMs);

      stopT1Playback();

      const buffer = audioBufferRef.current;
      let useAudioCtx = false;
      if (buffer) {
        const ctx = await getOrCreateAudioContext();
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = t1RateRef.current;
        src.connect(ctx.destination);
        src.start(0, startAt / 1000);
        sourceNodeRef.current = src;
        t1PlayClockRef.current = ctx.currentTime;
        useAudioCtx = true;
      } else {
        t1PlayClockRef.current = performance.now();
      }

      t1PlayOffsetRef.current = startAt;
      t1IsPlayingRef.current = true;
      setT1IsPlaying(true);

      const tick = () => {
        if (!t1IsPlayingRef.current) return;
        const rate = t1RateRef.current;
        const elapsedMs =
          useAudioCtx && audioCtxRef.current
            ? (audioCtxRef.current.currentTime - t1PlayClockRef.current) *
              1000 *
              rate
            : (performance.now() - t1PlayClockRef.current) * rate;
        const pos = t1PlayOffsetRef.current + elapsedMs;
        if (pos >= rangeEnd) {
          stopT1Playback();
          t1CurrentRef.current = rangeStart;
          setT1CurrentTimeMs(rangeStart);
          return;
        }
        t1CurrentRef.current = pos;
        setT1CurrentTimeMs(pos);
        t1RafRef.current = requestAnimationFrame(tick);
      };

      t1RafRef.current = requestAnimationFrame(tick);
    },
    [getOrCreateAudioContext, stopT1Playback]
  );

  const handleT1TogglePlay = () => {
    if (t1IsPlayingRef.current) {
      stopT1Playback();
    } else {
      startT1PlaybackFrom(t1CurrentRef.current);
    }
  };

  const handleT1Seek = (ms: number) => {
    const clamped = Math.min(Math.max(0, ms), t1DurationRef.current);
    t1CurrentRef.current = clamped;
    setT1CurrentTimeMs(clamped);
    if (t1IsPlayingRef.current) {
      startT1PlaybackFrom(clamped);
    }
  };

  const handleT1ToggleRecord = async () => {
    if (t1IsRecording) {
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    setErrorMsg(null);
    stopT1Playback();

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
      setT1RecordMs(0);
      setT1IsRecording(true);

      const recTimer = window.setInterval(() => {
        setT1RecordMs(performance.now() - recStart);
      }, 100);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        window.clearInterval(recTimer);
        setT1IsRecording(false);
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
      setT1IsRecording(false);
      setErrorMsg(
        'Izin mikrofon ditolak atau tidak tersedia. Gunakan Impor Audio.'
      );
    }
  };

  const handleT1ImportAudio = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    stopT1Playback();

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

  const commitT1Beats = useCallback(
    (next: EditableBeatMarker[], prevSnapshot?: EditableBeatMarker[]) => {
      const snap = prevSnapshot ?? t1Beats;
      setT1Past((p) => [...p.slice(-(MAX_HISTORY - 1)), snap]);
      setT1Future([]);
      setT1Beats([...next].sort((a, b) => a.t - b.t));
    },
    [t1Beats]
  );

  const handleT1Undo = useCallback(() => {
    setT1Past((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setT1Future((f) => [t1Beats, ...f]);
      setT1Beats(previous);
      setT1SelectedIndex(null);
      return p.slice(0, -1);
    });
  }, [t1Beats]);

  const handleT1Redo = useCallback(() => {
    setT1Future((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setT1Past((p) => [...p, t1Beats]);
      setT1Beats(next);
      setT1SelectedIndex(null);
      return f.slice(1);
    });
  }, [t1Beats]);

  const recordT1Tap = useCallback(
    (labelOverride?: BeatLabel) => {
      const total = t1DurationRef.current;
      if (total <= 0) return;

      let rawMs = t1CurrentRef.current - settings.tapOffsetMs;
      if (!t1IsPlayingRef.current) {
        startT1PlaybackFrom(t1CurrentRef.current);
        rawMs = t1CurrentRef.current;
      }

      const t = Math.round(Math.min(Math.max(0, rawMs), total));
      const label = labelOverride ?? t1ActiveLabel;

      const nextBeats = [...t1Beats, { t, label, locked: false }].sort(
        (a, b) => a.t - b.t
      );
      commitT1Beats(nextBeats);

      setT1TapFlash(true);
      window.setTimeout(() => setT1TapFlash(false), 110);
    },
    [
      t1ActiveLabel,
      t1Beats,
      commitT1Beats,
      settings.tapOffsetMs,
      startT1PlaybackFrom,
    ]
  );

  const handleT1AddMarker = (ms: number) => {
    const rounded = Math.round(ms);
    const next = [
      ...t1Beats,
      { t: rounded, label: t1ActiveLabel, locked: false },
    ].sort((a, b) => a.t - b.t);
    const idx = next.findIndex(
      (b) => b.t === rounded && b.label === t1ActiveLabel && !b.locked
    );
    commitT1Beats(next);
    setT1SelectedIndex(idx >= 0 ? idx : null);
  };

  const handleT1MoveMarker = (index: number, ms: number) => {
    if (t1Beats[index]?.locked) return;
    if (!t1DragPreRef.current) {
      t1DragPreRef.current = t1Beats;
    }
    setT1Beats((prev) =>
      prev.map((b, i) => (i === index ? { ...b, t: Math.round(ms) } : b))
    );
  };

  const handleT1MoveMarkerCommit = () => {
    const pre = t1DragPreRef.current;
    t1DragPreRef.current = null;
    if (!pre) return;
    const sorted = [...t1Beats].sort((a, b) => a.t - b.t);
    commitT1Beats(sorted, pre);
    setT1SelectedIndex(null);
  };

  const handleT1DeleteMarker = useCallback(
    (index: number) => {
      t1DragPreRef.current = null;
      const next = t1Beats.filter((_, i) => i !== index);
      commitT1Beats(next);
      setT1SelectedIndex(null);
    },
    [t1Beats, commitT1Beats]
  );

  const handleT1PaletteSelect = (label: BeatLabel) => {
    setT1ActiveLabel(label);
    if (
      t1Mode === 'edit' &&
      t1SelectedIndex !== null &&
      t1Beats[t1SelectedIndex]
    ) {
      const next = t1Beats.map((b, i) =>
        i === t1SelectedIndex ? { ...b, label } : b
      );
      commitT1Beats(next);
    }
  };

  const handleT1ToggleCase = () => {
    const nextCase: LabelCase = t1LetterCase === 'upper' ? 'lower' : 'upper';
    setT1LetterCase(nextCase);
    const conv = (lbl: BeatLabel): BeatLabel =>
      lbl === '•'
        ? '•'
        : ((nextCase === 'upper'
            ? lbl.toUpperCase()
            : lbl.toLowerCase()) as BeatLabel);

    setT1ActiveLabel((prev) => conv(prev));
    if (
      t1Mode === 'edit' &&
      t1SelectedIndex !== null &&
      t1Beats[t1SelectedIndex]
    ) {
      const next = t1Beats.map((b, i) =>
        i === t1SelectedIndex ? { ...b, label: conv(b.label) } : b
      );
      commitT1Beats(next);
    }
  };

  const handleT1SetStart = () => {
    const pos = Math.round(t1CurrentRef.current);
    const clamped = Math.min(Math.max(0, pos), t1EndMs - 300);
    setT1StartMs(clamped);
    if (t1LoopStartMs !== null && t1LoopStartMs < clamped) {
      setT1LoopStartMs(clamped);
    }
  };

  const handleT1SetEnd = () => {
    const pos = Math.round(t1CurrentRef.current);
    const clamped = Math.max(t1StartMs + 300, Math.min(pos, t1DurationMs));
    setT1EndMs(clamped);
    if (t1LoopStartMs !== null && t1LoopStartMs >= clamped) {
      setT1LoopStartMs(null);
    }
  };

  const handleT1ToggleLoopDivider = () => {
    if (t1LoopStartMs !== null) {
      setT1LoopStartMs(null);
    } else {
      const pos = Math.round(t1CurrentRef.current);
      const clamped = Math.min(Math.max(t1StartMs, pos), t1EndMs - 150);
      setT1LoopStartMs(clamped);
    }
  };

  const handleT1ResetRange = () => {
    setT1StartMs(0);
    setT1EndMs(t1DurationMs);
    setT1LoopStartMs(null);
  };

  // ================= Step Switch =================
  const goToStep = (nextStep: 'track1' | 'track2') => {
    if (nextStep === 'track2') {
      if (t1DurationMs <= 0) {
        setErrorMsg('Rekam atau impor audio Track 1 dulu.');
        return;
      }
      setErrorMsg(null);
      stopT1Playback();
      setIsSyncPlaying(false);
      syncMsRef.current = t1LoopStart;
      setSyncDisplayMs(0);
      setT2SelectedIndex(null);
      setStep('track2');
    } else {
      setIsSyncPlaying(false);
      setStep('track1');
    }
  };

  // ================= Step 2 Sync Loop & Tik-Tak Audio =================
  useEffect(() => {
    if (step !== 'track2' || !isSyncPlaying) return;

    let rafId = 0;
    let lastPerf = performance.now();
    let lastUi = lastPerf;

    const tick = (now: number) => {
      const dt = (now - lastPerf) * syncSpeedRef.current;
      lastPerf = now;

      const prevGlobal = syncMsRef.current;
      const nextGlobal = prevGlobal + dt;
      syncMsRef.current = nextGlobal;

      const loopStart = t1LoopStartRef.current;
      const cycleDur = t2DurationRef.current;

      // Trigger tik-tak sound for Track 2 beats crossing the target boundary
      if (t2TickSoundRef.current && nextGlobal >= loopStart) {
        const prevLocal = prevGlobal - loopStart;
        const nextLocal = nextGlobal - loopStart;
        const prevWrapped = prevLocal < 0 ? -1 : prevLocal % cycleDur;
        const nextWrapped = nextLocal % cycleDur;
        const currentBeats = t2BeatsRef.current;
        const manual = lastManualTapRef.current;
        const perfNow = performance.now();

        for (let i = 0; i < currentBeats.length; i++) {
          const b = currentBeats[i];
          let crossed = false;
          if (prevWrapped < 0) {
            crossed = b.t >= 0 && b.t <= nextWrapped;
          } else if (nextWrapped >= prevWrapped) {
            crossed = b.t > prevWrapped && b.t <= nextWrapped;
          } else {
            crossed =
              (b.t > prevWrapped && b.t <= cycleDur) ||
              (b.t >= 0 && b.t <= nextWrapped);
          }

          if (crossed) {
            if (
              manual &&
              Math.abs(b.t - manual.t) <= 8 &&
              perfNow - manual.at < 140
            ) {
              continue;
            }
            playBeatClickSound(b.label);
          }
        }
      }

      if (now - lastUi >= 50) {
        lastUi = now;
        const local = nextGlobal - loopStart;
        setSyncDisplayMs(local < 0 ? 0 : local % cycleDur);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [step, isSyncPlaying]);

  const handleSyncTogglePlay = useCallback(() => {
    unlockClickAudio();
    setIsSyncPlaying((prev) => !prev);
  }, []);

  const handleSyncSeek = useCallback(
    (nextGlobalMs: number) => {
      const clamped = Math.max(0, Math.round(nextGlobalMs));
      syncMsRef.current = clamped;
      const local = clamped - t1LoopStart;
      setSyncDisplayMs(local < 0 ? 0 : local % t2DurationMs);
    },
    [t1LoopStart, t2DurationMs]
  );

  const commitT2Beats = useCallback(
    (next: BeatMarker[], prevSnap?: BeatMarker[]) => {
      const snap = prevSnap ?? t2Beats;
      setT2Past((p) => [...p.slice(-(MAX_HISTORY - 1)), snap]);
      setT2Beats([...next].sort((a, b) => a.t - b.t));
    },
    [t2Beats]
  );

  const handleT2Undo = useCallback(() => {
    setT2Past((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setT2Beats(previous);
      setT2SelectedIndex(null);
      return p.slice(0, -1);
    });
  }, []);

  const recordT2Tap = useCallback(
    (labelOverride?: BeatLabel) => {
      unlockClickAudio();
      const cycleDur = t2DurationRef.current;
      const loopStart = t1LoopStartRef.current;

      if (!isSyncPlaying) {
        if (syncMsRef.current < loopStart) {
          syncMsRef.current = loopStart;
        }
        setIsSyncPlaying(true);
      }

      const rawLocal = syncMsRef.current - loopStart - settings.tapOffsetMs;
      const t = wrapMs(rawLocal, cycleDur);
      const label = labelOverride ?? t2ActiveLabel;

      lastManualTapRef.current = { t, at: performance.now() };
      if (t2TickSoundRef.current) {
        playBeatClickSound(label);
      }

      const next = [...t2Beats, { t, label }].sort((a, b) => a.t - b.t);
      const insertedIdx = next.findIndex(
        (b) => b.t === t && b.label === label
      );
      commitT2Beats(next);
      setT2SelectedIndex(insertedIdx >= 0 ? insertedIdx : null);

      setT2TapFlash(true);
      window.setTimeout(() => setT2TapFlash(false), 110);
    },
    [
      isSyncPlaying,
      settings.tapOffsetMs,
      t2ActiveLabel,
      t2Beats,
      commitT2Beats,
    ]
  );

  const handleT2DragBeat = (beatIdx: number, nextMs: number) => {
    if (!t2DragPreRef.current) {
      t2DragPreRef.current = t2Beats;
    }
    const base = t2DragDraft ?? t2Beats;
    const clamped = Math.min(Math.max(0, Math.round(nextMs)), t2DurationMs);
    setT2DragDraft(
      base.map((b, i) => (i === beatIdx ? { ...b, t: clamped } : b))
    );
  };

  const handleT2DragCommit = () => {
    const pre = t2DragPreRef.current;
    t2DragPreRef.current = null;
    if (!t2DragDraft || !pre) {
      setT2DragDraft(null);
      return;
    }
    const focusBeat =
      t2SelectedIndex !== null ? t2DragDraft[t2SelectedIndex] : undefined;
    const sorted = [...t2DragDraft].sort((a, b) => a.t - b.t);
    setT2DragDraft(null);
    commitT2Beats(sorted, pre);
    if (focusBeat) {
      const idx = sorted.findIndex(
        (b) => b.t === focusBeat.t && b.label === focusBeat.label
      );
      setT2SelectedIndex(idx >= 0 ? idx : null);
    }
  };

  const handleT2NudgeSelected = (deltaMs: number) => {
    if (t2SelectedIndex === null) return;
    const target = t2Beats[t2SelectedIndex];
    if (!target) return;
    const nextT = wrapMs(target.t + deltaMs, t2DurationMs);
    const updated: BeatMarker = { ...target, t: nextT };
    const next = t2Beats
      .map((b, i) => (i === t2SelectedIndex ? updated : b))
      .sort((a, b) => a.t - b.t);
    commitT2Beats(next);
    const newIdx = next.findIndex(
      (b) => b.t === updated.t && b.label === updated.label
    );
    setT2SelectedIndex(newIdx >= 0 ? newIdx : null);
  };

  const handleT2ShiftAll = (deltaMs: number) => {
    if (t2Beats.length === 0) return;
    const next = t2Beats
      .map((b) => ({ ...b, t: wrapMs(b.t + deltaMs, t2DurationMs) }))
      .sort((a, b) => a.t - b.t);
    commitT2Beats(next);
  };

  const handleT2DeleteSelected = useCallback(() => {
    if (t2SelectedIndex === null) return;
    const next = t2Beats.filter((_, i) => i !== t2SelectedIndex);
    commitT2Beats(next);
    setT2SelectedIndex(null);
  }, [t2SelectedIndex, t2Beats, commitT2Beats]);

  const handleT2PaletteSelect = (label: BeatLabel) => {
    unlockClickAudio();
    if (t2TickSound) {
      playBeatClickSound(label);
    }
    setT2ActiveLabel(label);
    if (t2SelectedIndex !== null && t2Beats[t2SelectedIndex]) {
      const next = t2Beats.map((b, i) =>
        i === t2SelectedIndex ? { ...b, label } : b
      );
      commitT2Beats(next);
    }
  };

  const handleT2ToggleCase = () => {
    const nextCase: LabelCase = t2LetterCase === 'upper' ? 'lower' : 'upper';
    setT2LetterCase(nextCase);
    const conv = (lbl: BeatLabel): BeatLabel =>
      lbl === '•'
        ? '•'
        : ((nextCase === 'upper'
            ? lbl.toUpperCase()
            : lbl.toLowerCase()) as BeatLabel);

    setT2ActiveLabel((prev) => conv(prev));
    if (t2SelectedIndex !== null && t2Beats[t2SelectedIndex]) {
      const next = t2Beats.map((b, i) =>
        i === t2SelectedIndex ? { ...b, label: conv(b.label) } : b
      );
      commitT2Beats(next);
    }
  };

  // Global keyboard shortcuts for active step
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (step === 'track1') {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleT1Redo();
          else handleT1Undo();
          return;
        }
        if (
          t1Mode === 'edit' &&
          t1SelectedIndex !== null &&
          (e.key === 'Delete' || e.key === 'Backspace')
        ) {
          e.preventDefault();
          handleT1DeleteMarker(t1SelectedIndex);
          return;
        }
        if (t1Mode === 'tap' && !e.repeat) {
          if (e.code === 'Space') {
            e.preventDefault();
            recordT1Tap();
          } else if (['d', 't', 'k'].includes(e.key.toLowerCase())) {
            e.preventDefault();
            const ch =
              t1LetterCase === 'upper'
                ? e.key.toUpperCase()
                : e.key.toLowerCase();
            recordT1Tap(ch as BeatLabel);
          }
        }
      } else {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          handleT2Undo();
          return;
        }
        if (
          t2SelectedIndex !== null &&
          (e.key === 'Delete' || e.key === 'Backspace')
        ) {
          e.preventDefault();
          handleT2DeleteSelected();
          return;
        }
        if (!e.repeat) {
          if (e.code === 'Space') {
            e.preventDefault();
            recordT2Tap();
          } else if (['d', 't', 'k'].includes(e.key.toLowerCase())) {
            e.preventDefault();
            const ch =
              t2LetterCase === 'upper'
                ? e.key.toUpperCase()
                : e.key.toLowerCase();
            recordT2Tap(ch as BeatLabel);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    step,
    t1Mode,
    t1SelectedIndex,
    t1LetterCase,
    handleT1Undo,
    handleT1Redo,
    handleT1DeleteMarker,
    recordT1Tap,
    t2SelectedIndex,
    t2LetterCase,
    handleT2Undo,
    handleT2DeleteSelected,
    recordT2Tap,
  ]);

  // ================= Save Embedded Duo Combo =================
  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMsg('Nama gabungan wajib diisi.');
      return;
    }
    if (t1DurationMs <= 0) {
      setErrorMsg('Rekam atau impor audio Track 1 dulu.');
      return;
    }

    const finalT1Dur = Math.max(500, t1DurationMs);
    const finalT1Start = Math.min(
      Math.max(0, Math.round(t1StartMs)),
      finalT1Dur - 200
    );
    const finalT1End =
      t1EndMs > finalT1Start
        ? Math.min(Math.round(t1EndMs), finalT1Dur)
        : finalT1Dur;
    const finalT1Loop =
      t1LoopStartMs !== null &&
      t1LoopStartMs >= finalT1Start &&
      t1LoopStartMs < finalT1End
        ? Math.round(t1LoopStartMs)
        : null;

    const cleanT1Beats: BeatMarker[] = [...t1Beats]
      .sort((a, b) => a.t - b.t)
      .map(({ t, label }) => ({ t, label }));

    const playableT1 = getPlayableTrackData({
      durationMs: finalT1Dur,
      startMs: finalT1Start,
      endMs: finalT1End,
      loopStartMs: finalT1Loop,
      beats: cleanT1Beats,
    });
    const loopStartRel = playableT1.loopStartMs ?? 0;
    const cycleDur = Math.max(500, playableT1.durationMs - loopStartRel);
    const finalT2Dur = cycleDur * t2CycleMult;

    const cleanT2Beats: BeatMarker[] = [...t2Beats]
      .sort((a, b) => a.t - b.t)
      .map(({ t, label }) => ({
        t: wrapMs(t, finalT2Dur),
        label,
      }));

    const now = Date.now();
    const combo: Combo = {
      id: loadedCombo ? loadedCombo.id : createId('c'),
      name: trimmed,
      bpm: null,
      lanes: [
        {
          offsetMs: 0,
          name: t1Name.trim() || 'Track 1',
          durationMs: finalT1Dur,
          startMs: finalT1Start,
          endMs: finalT1End,
          loopStartMs: finalT1Loop,
          labelStyle: {
            default: t1ActiveLabel === '•' ? 'dot' : 'letter',
            case: t1LetterCase,
          },
          beats: cleanT1Beats,
          tickSound: false,
        },
        {
          offsetMs: loopStartRel,
          name: t2Name.trim() || 'Track 2',
          durationMs: finalT2Dur,
          startMs: 0,
          endMs: finalT2Dur,
          loopStartMs: 0,
          labelStyle: {
            default: t2ActiveLabel === '•' ? 'dot' : 'letter',
            case: t2LetterCase,
          },
          beats: cleanT2Beats,
          tickSound: t2TickSound,
        },
      ],
      createdAt: loadedCombo ? loadedCombo.createdAt : now,
      updatedAt: now,
    };

    await saveCombo(combo);
    releaseAllAudio();
    navigate('/');
  };

  const t1LoopWrap: LoopWrapConfig = useMemo(
    () => ({
      enabled: true,
      startMs: t1LoopStart,
      endMs: t1Playable.durationMs,
    }),
    [t1LoopStart, t1Playable.durationMs]
  );

  const t2LoopWrap: LoopWrapConfig = useMemo(
    () => ({
      enabled: true,
      startMs: 0,
      endMs: t2DurationMs,
    }),
    [t2DurationMs]
  );

  if (!ready) {
    return (
      <p className="text-sm text-slate-500 dark:text-slate-400 py-6">
        Memuat...
      </p>
    );
  }

  const isDark = settings.theme === 'dark';
  const t1Palette: BeatLabel[] = [
    '•',
    ...(t1LetterCase === 'upper'
      ? (['D', 'T', 'K'] as const)
      : (['d', 't', 'k'] as const)),
  ];
  const t2Palette: BeatLabel[] = [
    '•',
    ...(t2LetterCase === 'upper'
      ? (['D', 'T', 'K'] as const)
      : (['d', 't', 'k'] as const)),
  ];

  const displayedT2Beats = t2DragDraft ?? t2Beats;
  const t2SelectedBeat =
    t2SelectedIndex !== null ? displayedT2Beats[t2SelectedIndex] : undefined;
  const syncProgressPct = Math.min(
    100,
    Math.max(0, (syncDisplayMs / t2DurationMs) * 100)
  );

  return (
    <div className="max-w-4xl space-y-3.5">
      {/* Top Bar: Duo Name + Save */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama gabungan"
          aria-label="Nama gabungan"
          className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3.5 py-2 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
        />
        <button
          type="button"
          onClick={handleSave}
          disabled={t1DurationMs <= 0}
          className="min-h-[44px] rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Simpan
        </button>
      </div>

      {/* Step Switcher */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-1">
        <button
          type="button"
          onClick={() => goToStep('track1')}
          className={`min-h-[42px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            step === 'track1'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          1. Track 1 ({t1Name || 'Track 1'})
        </button>
        <button
          type="button"
          onClick={() => goToStep('track2')}
          disabled={t1DurationMs <= 0}
          className={`min-h-[42px] rounded-xl text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer ${
            step === 'track2'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          2. Track 2 ({t2Name || 'Track 2'})
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={handleT1ImportAudio}
        className="hidden"
      />

      {/* ==================== STEP 1: TRACK 1 CREATOR ==================== */}
      {step === 'track1' && (
        <div className="space-y-3.5">
          <div className="flex items-center gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3 py-2">
            <span className="font-mono text-xs font-bold text-slate-500 dark:text-slate-400 shrink-0">
              Track 1
            </span>
            <input
              type="text"
              value={t1Name}
              onChange={(e) => setT1Name(e.target.value)}
              placeholder="Nama Track 1 (mis. Bass)"
              aria-label="Nama Track 1"
              className="flex-1 min-w-0 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>

          {Boolean(comboId) && !t1HasAudio && t1DurationMs > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
              Rekam ulang atau impor sample untuk audio. Ketukan lama dapat diklik untuk ganti simbol.
            </div>
          )}

          {t1DurationMs > 0 ? (
            <WaveformCanvas
              peaks={t1Peaks}
              durationMs={t1DurationMs}
              startMs={t1StartMs}
              endMs={t1EndMs > 0 ? t1EndMs : t1DurationMs}
              currentTimeMs={t1CurrentTimeMs}
              isPlaying={t1IsPlaying}
              zoom={t1Zoom}
              loopStartMs={t1LoopStartMs}
              beats={t1Beats}
              selectedIndex={t1SelectedIndex}
              mode={t1Mode}
              ghostMode={Boolean(comboId) && !t1HasAudio}
              isDark={isDark}
              onSeek={handleT1Seek}
              onSelectMarker={setT1SelectedIndex}
              onAddMarker={handleT1AddMarker}
              onMoveMarker={handleT1MoveMarker}
              onMoveMarkerCommit={handleT1MoveMarkerCommit}
              onDeleteMarker={handleT1DeleteMarker}
              onMoveLoopStart={setT1LoopStartMs}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 h-48 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white/50 dark:bg-[#0E121B] px-4">
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleT1ToggleRecord}
                  className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold cursor-pointer ${
                    t1IsRecording
                      ? 'bg-rose-600 text-white'
                      : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  }`}
                >
                  {t1IsRecording ? (
                    <>
                      <Square className="h-4 w-4 fill-current" />
                      <span className="font-mono tabular-nums">
                        Stop ({formatPreciseMs(t1RecordMs)})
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
                  disabled={t1IsRecording}
                  className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131720] px-5 text-sm font-medium text-slate-800 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  Impor Audio
                </button>
              </div>
            </div>
          )}

          {t1DurationMs > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={handleT1TogglePlay}
                    disabled={t1IsRecording}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    {t1IsPlaying ? (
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
                    {formatPreciseMs(t1CurrentTimeMs)} /{' '}
                    {formatPreciseMs(t1DurationMs)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const next =
                        T1_RATES[
                          (T1_RATES.indexOf(t1Rate) + 1) % T1_RATES.length
                        ];
                      setT1Rate(next);
                      t1RateRef.current = next;
                      if (t1IsPlayingRef.current) {
                        startT1PlaybackFrom(t1CurrentRef.current);
                      }
                    }}
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    {t1Rate}x
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setT1Zoom(
                        T1_ZOOMS[
                          (T1_ZOOMS.indexOf(t1Zoom) + 1) % T1_ZOOMS.length
                        ]
                      )
                    }
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    Z {t1Zoom}x
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
                <button
                  type="button"
                  onClick={handleT1ToggleRecord}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    t1IsRecording
                      ? 'bg-rose-600 text-white'
                      : 'border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {t1IsRecording ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span className="font-mono tabular-nums">
                        Stop ({formatPreciseMs(t1RecordMs)})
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
                  disabled={t1IsRecording}
                  className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
                >
                  Impor Audio
                </button>
              </div>
            </div>
          )}

          {/* Mode Tap / Edit */}
          <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-1">
            <button
              type="button"
              onClick={() => {
                setT1Mode('tap');
                setT1SelectedIndex(null);
              }}
              className={`min-h-[42px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                t1Mode === 'tap'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Mode Tap
            </button>
            <button
              type="button"
              onClick={() => setT1Mode('edit')}
              className={`min-h-[42px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                t1Mode === 'edit'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Mode Edit & Loop |
            </button>
          </div>

          {/* Palette + Undo/Redo */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5">
            <div className="flex items-center gap-1.5">
              {t1Palette.map((lbl) => {
                const isSelected =
                  t1Mode === 'edit' &&
                  t1SelectedIndex !== null &&
                  t1Beats[t1SelectedIndex]
                    ? t1Beats[t1SelectedIndex].label === lbl
                    : t1ActiveLabel === lbl;
                return (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => handleT1PaletteSelect(lbl)}
                    className={`min-h-[42px] min-w-[40px] rounded-xl border text-sm font-mono font-bold transition-colors cursor-pointer ${
                      isSelected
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
                onClick={handleT1ToggleCase}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                {t1LetterCase === 'upper' ? 'A→a' : 'a→A'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleT1Undo}
                disabled={t1Past.length === 0}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={handleT1Redo}
                disabled={t1Future.length === 0}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
              >
                Redo
              </button>
              {t1Mode === 'edit' && t1SelectedIndex !== null && (
                <button
                  type="button"
                  onClick={() => handleT1DeleteMarker(t1SelectedIndex)}
                  className="min-h-[40px] rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white cursor-pointer"
                >
                  Hapus
                </button>
              )}
            </div>
          </div>

          {t1Mode === 'edit' && t1DurationMs > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums px-1">
                <span>Awal {formatPreciseMs(t1StartMs)}</span>
                {t1LoopStartMs !== null && (
                  <span className="text-cyan-600 dark:text-cyan-400">
                    | {formatPreciseMs(t1LoopStartMs)}
                  </span>
                )}
                <span>
                  Akhir {formatPreciseMs(t1EndMs > 0 ? t1EndMs : t1DurationMs)}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={handleT1SetStart}
                  className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
                >
                  Set Awal
                </button>
                <button
                  type="button"
                  onClick={handleT1SetEnd}
                  className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
                >
                  Set Akhir
                </button>
                <button
                  type="button"
                  onClick={handleT1ToggleLoopDivider}
                  className={`min-h-[42px] rounded-xl border text-xs font-mono font-semibold cursor-pointer ${
                    t1LoopStartMs !== null
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {t1LoopStartMs !== null ? 'Hapus |' : 'Pasang |'}
                </button>
                <button
                  type="button"
                  onClick={handleT1ResetRange}
                  className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
                >
                  Reset
                </button>
              </div>
            </div>
          )}

          {t1Mode === 'tap' && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                recordT1Tap();
              }}
              disabled={t1DurationMs <= 0 || t1IsRecording}
              className={`w-full h-20 rounded-2xl text-lg font-extrabold tracking-wide transition-transform select-none cursor-pointer disabled:opacity-40 ${
                t1TapFlash
                  ? 'bg-amber-400 text-slate-950 scale-[0.99]'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-[0.98]'
              }`}
            >
              TAP KETUKAN ({t1ActiveLabel}) · {t1Beats.length}
            </button>
          )}

          {t1DurationMs > 0 && (
            <button
              type="button"
              onClick={() => goToStep('track2')}
              className="w-full min-h-[48px] rounded-2xl border-2 border-cyan-500 bg-cyan-500/15 text-sm font-bold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/25 cursor-pointer"
            >
              Lanjut Atur Track 2 →
            </button>
          )}
        </div>
      )}

      {/* ==================== STEP 2: TRACK 2 ON TRACK 1 LOOP + TIK-TAK ==================== */}
      {step === 'track2' && (
        <div className="space-y-3.5">
          {/* Track 2 Config Strip */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5">
            <input
              type="text"
              value={t2Name}
              onChange={(e) => setT2Name(e.target.value)}
              placeholder="Nama Track 2"
              aria-label="Nama Track 2"
              className="flex-1 min-w-[140px] min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] px-3 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={() => {
                setIsSyncPlaying(false);
                setT2CycleMult((m) => (m === 1 ? 2 : 1));
              }}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              Loop {t2CycleMult}x ({formatPreciseMs(t2DurationMs)})
            </button>
            <button
              type="button"
              onClick={() => {
                unlockClickAudio();
                setT2TickSound((v) => !v);
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                t2TickSound
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              {t2TickSound ? (
                <>
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Tik-Tak ON</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>Tik-Tak OFF</span>
                </>
              )}
            </button>
          </div>

          {/* 2 Stacked Horizontal Play Modes (Track 1 Loop top + Editable Track 2 bottom) */}
          <div className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-3 sm:p-4">
            <div className="flex flex-col gap-2.5">
              <div className="h-40 sm:h-44 w-full">
                <BeatStageCanvas
                  beats={t1Playable.beats}
                  durationMs={t1Playable.durationMs}
                  currentMsRef={syncMsRef}
                  offsetMs={0}
                  labelScale={settings.labelScale}
                  isDark={isDark}
                  loopStartMs={t1Playable.loopStartMs}
                  loopWrap={t1LoopWrap}
                  countdownStepMs={COUNTDOWN_STEP_MS}
                  headerLabel={`1. ${t1Name || 'Track 1'} (Loop)`}
                />
              </div>

              <div className="h-44 sm:h-48 w-full">
                <BeatStageCanvas
                  beats={displayedT2Beats}
                  durationMs={t2DurationMs}
                  currentMsRef={syncMsRef}
                  offsetMs={t1LoopStart}
                  labelScale={settings.labelScale}
                  isDark={isDark}
                  loopStartMs={0}
                  loopWrap={t2LoopWrap}
                  countdownStepMs={COUNTDOWN_STEP_MS}
                  headerLabel={`2. ${t2Name || 'Track 2'} (Geser Titik)`}
                  editable
                  selectedBeatIndex={t2SelectedIndex}
                  onRequestPause={() => setIsSyncPlaying(false)}
                  onSelectBeat={setT2SelectedIndex}
                  onMoveBeat={handleT2DragBeat}
                  onMoveBeatCommit={handleT2DragCommit}
                  onScrubGlobalMs={handleSyncSeek}
                />
              </div>
            </div>

            {/* Scrubber across Track 2's cycle */}
            <div className="space-y-2">
              <div
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.min(
                    1,
                    Math.max(0, (e.clientX - rect.left) / rect.width)
                  );
                  handleSyncSeek(t1LoopStart + ratio * t2DurationMs);
                }}
                role="slider"
                aria-label="Geser posisi Track 2"
                aria-valuemin={0}
                aria-valuemax={t2DurationMs}
                aria-valuenow={Math.round(syncDisplayMs)}
                tabIndex={0}
                className="relative h-7 flex items-center cursor-pointer select-none"
              >
                <div className="relative h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800">
                  {displayedT2Beats.map((b, i) => (
                    <div
                      key={i}
                      style={{ left: `${(b.t / t2DurationMs) * 100}%` }}
                      className="absolute -top-0.5 -bottom-0.5 w-1 rounded-full bg-cyan-400"
                    />
                  ))}
                  <div
                    style={{ width: `${syncProgressPct}%` }}
                    className="h-full rounded-full bg-amber-500"
                  />
                </div>
              </div>

              {/* Transport */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSyncTogglePlay}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                  >
                    {isSyncPlaying ? (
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

                  <button
                    type="button"
                    onClick={() => {
                      unlockClickAudio();
                      handleSyncSeek(t1LoopStart);
                      setIsSyncPlaying(true);
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    {t1LoopStart > 0 ? 'Dari Loop |' : 'Ulang'}
                  </button>

                  {t1LoopStart > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        unlockClickAudio();
                        handleSyncSeek(0);
                        setIsSyncPlaying(true);
                      }}
                      className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Dari Awal
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setSyncSpeed(
                        SYNC_SPEEDS[
                          (SYNC_SPEEDS.indexOf(syncSpeed) + 1) %
                            SYNC_SPEEDS.length
                        ]
                      )
                    }
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    {syncSpeed}x
                  </button>
                </div>

                <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                  {formatPreciseMs(syncDisplayMs)} /{' '}
                  {formatPreciseMs(t2DurationMs)}
                </span>
              </div>
            </div>
          </div>

          {/* Track 2 Beat Palette & Undo/Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-2.5">
            <div className="flex items-center gap-1.5">
              {t2Palette.map((lbl) => {
                const isSelected = t2SelectedBeat
                  ? t2SelectedBeat.label === lbl
                  : t2ActiveLabel === lbl;
                return (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => handleT2PaletteSelect(lbl)}
                    className={`min-h-[42px] min-w-[40px] rounded-xl border text-sm font-mono font-bold transition-colors cursor-pointer ${
                      isSelected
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
                onClick={handleT2ToggleCase}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                {t2LetterCase === 'upper' ? 'A→a' : 'a→A'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleT2Undo}
                disabled={t2Past.length === 0}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-35 cursor-pointer"
              >
                Undo
              </button>
              {t2SelectedIndex !== null ? (
                <button
                  type="button"
                  onClick={handleT2DeleteSelected}
                  className="min-h-[40px] rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white cursor-pointer"
                >
                  Hapus Titik
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (t2Beats.length === 0) return;
                    commitT2Beats([]);
                    setT2SelectedIndex(null);
                  }}
                  disabled={t2Beats.length === 0}
                  className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-rose-600 dark:text-rose-400 disabled:opacity-35 cursor-pointer"
                >
                  Reset T2
                </button>
              )}
            </div>
          </div>

          {/* Big TAP TRACK 2 Button */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              recordT2Tap();
            }}
            className={`w-full h-20 rounded-2xl text-lg font-extrabold tracking-wide transition-transform select-none cursor-pointer ${
              t2TapFlash
                ? 'bg-amber-400 text-slate-950 scale-[0.99]'
                : 'bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-[0.98]'
            }`}
          >
            TAP TRACK 2 ({t2ActiveLabel}) · {t2Beats.length}
          </button>

          {/* Shift Selected Beat OR Shift Entire Track 2 */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-3 space-y-2">
            {t2SelectedIndex !== null && t2SelectedBeat ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-cyan-600 dark:text-cyan-400 font-mono">
                    Titik #{t2SelectedIndex + 1} ·{' '}
                    {formatPreciseMs(t2SelectedBeat.t)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setT2SelectedIndex(null)}
                    className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Pilih Semua
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleT2NudgeSelected(-25)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
                  >
                    ‹ 25ms
                  </button>
                  <button
                    type="button"
                    onClick={() => handleT2NudgeSelected(-10)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
                  >
                    ‹ 10ms
                  </button>
                  <button
                    type="button"
                    onClick={() => handleT2NudgeSelected(10)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
                  >
                    10ms ›
                  </button>
                  <button
                    type="button"
                    onClick={() => handleT2NudgeSelected(25)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
                  >
                    25ms ›
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Geser Semua Track 2
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    atau geser bulatan langsung
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    disabled={t2Beats.length === 0}
                    onClick={() => handleT2ShiftAll(-50)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    ‹ 50ms
                  </button>
                  <button
                    type="button"
                    disabled={t2Beats.length === 0}
                    onClick={() => handleT2ShiftAll(-15)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    ‹ 15ms
                  </button>
                  <button
                    type="button"
                    disabled={t2Beats.length === 0}
                    onClick={() => handleT2ShiftAll(15)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    15ms ›
                  </button>
                  <button
                    type="button"
                    disabled={t2Beats.length === 0}
                    onClick={() => handleT2ShiftAll(50)}
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    50ms ›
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
