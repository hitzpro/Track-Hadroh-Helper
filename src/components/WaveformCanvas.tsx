import React, { useEffect, useRef, useState } from 'react';
import type { BeatMarker } from '../types/models';

export interface EditableBeatMarker extends BeatMarker {
  locked?: boolean;
}

interface WaveformCanvasProps {
  peaks: Float32Array | null;
  durationMs: number;
  startMs: number;
  endMs: number;
  currentTimeMs: number;
  isPlaying: boolean;
  zoom: number;
  loopStartMs: number | null;
  beats: EditableBeatMarker[];
  selectedIndex: number | null;
  mode: 'tap' | 'edit';
  ghostMode: boolean;
  isDark: boolean;
  onSeek: (ms: number) => void;
  onSelectMarker: (index: number | null) => void;
  onAddMarker: (ms: number) => void;
  onMoveMarker: (index: number, ms: number) => void;
  onMoveMarkerCommit: () => void;
  onDeleteMarker: (index: number) => void;
  onMoveLoopStart: (ms: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  durationMs,
  startMs,
  endMs,
  currentTimeMs,
  isPlaying,
  zoom,
  loopStartMs,
  beats,
  selectedIndex,
  mode,
  ghostMode,
  isDark,
  onSeek,
  onSelectMarker,
  onAddMarker,
  onMoveMarker,
  onMoveMarkerCommit,
  onDeleteMarker,
  onMoveLoopStart,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(600);

  const dragStateRef = useRef<{
    pointerId: number;
    target: 'marker' | 'loop' | 'empty';
    markerIndex: number | null;
    markerLocked: boolean;
    startX: number;
    startY: number;
    lastX: number;
    moved: boolean;
    deletedByGesture: boolean;
    longPressTimer: number | null;
  } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      setViewportWidth(Math.max(280, el.clientWidth));
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canvasWidth = Math.max(viewportWidth, Math.round(viewportWidth * zoom));
  const canvasHeight = 200;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isPlaying || zoom <= 1 || durationMs <= 0) return;
    const playX = (currentTimeMs / durationMs) * canvasWidth;
    const viewLeft = el.scrollLeft;
    const viewRight = viewLeft + el.clientWidth;
    if (playX > viewRight - 60 || playX < viewLeft + 20) {
      el.scrollLeft = Math.max(0, playX - el.clientWidth * 0.25);
    }
  }, [currentTimeMs, isPlaying, zoom, durationMs, canvasWidth]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(canvasWidth * dpr);
    canvas.height = Math.floor(canvasHeight * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = isDark ? '#0E121B' : '#F8FAFC';
    const gridColor = isDark
      ? 'rgba(148, 163, 184, 0.12)'
      : 'rgba(15, 23, 42, 0.08)';
    const rulerText = isDark ? '#64748B' : '#94A3B8';
    const waveBase = isDark ? '#334155' : '#CBD5E1';
    const wavePlayed = isDark
      ? 'rgba(245, 158, 11, 0.55)'
      : 'rgba(217, 119, 6, 0.45)';
    const trimMask = isDark
      ? 'rgba(5, 7, 11, 0.58)'
      : 'rgba(148, 163, 184, 0.24)';
    const accent = '#F59E0B';
    const loopColor = '#06B6D4';
    const boundColor = '#10B981';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const safeDuration = Math.max(1000, durationMs);
    const waveTop = 34;
    const waveBottom = canvasHeight - 22;
    const waveMid = (waveTop + waveBottom) / 2;
    const maxAmp = (waveBottom - waveTop) * 0.44;

    const sx = (Math.max(0, startMs) / safeDuration) * canvasWidth;
    const ex = (Math.min(safeDuration, endMs) / safeDuration) * canvasWidth;

    // Loop region shading after `|` up to `endMs`
    if (loopStartMs !== null && loopStartMs >= startMs && loopStartMs < endMs) {
      const lx = (loopStartMs / safeDuration) * canvasWidth;
      ctx.fillStyle = isDark
        ? 'rgba(6, 182, 212, 0.08)'
        : 'rgba(6, 182, 212, 0.09)';
      ctx.fillRect(lx, waveTop, Math.max(0, ex - lx), waveBottom - waveTop);
    }

    // Center axis
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, waveMid);
    ctx.lineTo(canvasWidth, waveMid);
    ctx.stroke();

    // Waveform bars
    const playX =
      (Math.min(currentTimeMs, safeDuration) / safeDuration) * canvasWidth;
    if (peaks && peaks.length > 0) {
      const barStep = 3;
      const barWidth = 2;
      const numBars = Math.floor(canvasWidth / barStep);
      for (let i = 0; i < numBars; i++) {
        const x = i * barStep;
        const bucketIdx = Math.min(
          peaks.length - 1,
          Math.floor((i / numBars) * peaks.length)
        );
        const amp = Math.max(0.03, peaks[bucketIdx]);
        const h = amp * maxAmp;
        ctx.fillStyle = x <= playX ? wavePlayed : waveBase;
        ctx.fillRect(x, waveMid - h, barWidth, h * 2);
      }
    }

    // Dimmed trim masks outside [startMs .. endMs]
    if (sx > 1) {
      ctx.fillStyle = trimMask;
      ctx.fillRect(0, waveTop, sx, waveBottom - waveTop);
    }
    if (ex < canvasWidth - 1) {
      ctx.fillStyle = trimMask;
      ctx.fillRect(ex, waveTop, canvasWidth - ex, waveBottom - waveTop);
    }

    // Start & End boundary lines
    if (startMs > 0) {
      ctx.strokeStyle = boundColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, waveTop);
      ctx.lineTo(sx, waveBottom);
      ctx.stroke();
    }
    if (endMs < safeDuration) {
      ctx.strokeStyle = boundColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ex, waveTop);
      ctx.lineTo(ex, waveBottom);
      ctx.stroke();
    }

    // Time ruler
    ctx.fillStyle = rulerText;
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    const pxPerSec = (canvasWidth / safeDuration) * 1000;
    const secStep =
      pxPerSec > 90 ? 1 : pxPerSec > 35 ? 2 : pxPerSec > 16 ? 5 : 10;
    const totalSec = Math.floor(safeDuration / 1000);
    for (let sec = 0; sec <= totalSec; sec += secStep) {
      const x = ((sec * 1000) / safeDuration) * canvasWidth;
      ctx.fillRect(x, waveBottom, 1, 5);
      if (x + 24 < canvasWidth) {
        ctx.fillText(`${sec}s`, x + 3, canvasHeight - 6);
      }
    }

    // Beat markers
    beats.forEach((beat, idx) => {
      const x = (beat.t / safeDuration) * canvasWidth;
      const isSelected = idx === selectedIndex;

      ctx.save();
      if (ghostMode && !isSelected) {
        ctx.globalAlpha = 0.5;
      }

      ctx.strokeStyle = isSelected
        ? accent
        : beat.locked
          ? isDark
            ? 'rgba(148, 163, 184, 0.55)'
            : 'rgba(71, 85, 105, 0.55)'
          : isDark
            ? 'rgba(226, 232, 240, 0.85)'
            : 'rgba(15, 23, 42, 0.75)';
      ctx.lineWidth = isSelected ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x, 26);
      ctx.lineTo(x, waveBottom);
      ctx.stroke();

      const boxW = 24;
      const boxH = 22;
      const boxX = Math.min(Math.max(2, x - boxW / 2), canvasWidth - boxW - 2);
      const boxY = 5;

      ctx.fillStyle = isSelected
        ? accent
        : isDark
          ? '#1E2433'
          : '#FFFFFF';
      ctx.strokeStyle = isSelected
        ? accent
        : beat.locked
          ? isDark
            ? '#334155'
            : '#CBD5E1'
          : '#64748B';
      ctx.lineWidth = 1.5;

      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected
        ? '#0B0D12'
        : isDark
          ? '#F8FAFC'
          : '#0F172A';
      ctx.font =
        beat.label === '•'
          ? '700 16px "Plus Jakarta Sans", sans-serif'
          : '700 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(beat.label, boxX + boxW / 2, boxY + boxH / 2 + 0.5);

      ctx.restore();
    });

    // Loop boundary line `|`
    if (loopStartMs !== null && loopStartMs >= 0 && loopStartMs < safeDuration) {
      const lx = (loopStartMs / safeDuration) * canvasWidth;
      ctx.save();
      ctx.strokeStyle = loopColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(lx, 24);
      ctx.lineTo(lx, waveBottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const bw = 20;
      const bh = 20;
      const bx = Math.min(Math.max(2, lx - bw / 2), canvasWidth - bw - 2);
      ctx.fillStyle = loopColor;
      ctx.beginPath();
      ctx.roundRect(bx, 6, bw, bh, 5);
      ctx.fill();

      ctx.fillStyle = '#0B0D12';
      ctx.font = '800 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('|', bx + bw / 2, 16);
      ctx.restore();
    }

    // Playhead
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, waveBottom);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(playX - 5, 0);
    ctx.lineTo(playX + 5, 0);
    ctx.lineTo(playX, 7);
    ctx.closePath();
    ctx.fill();
  }, [
    peaks,
    durationMs,
    startMs,
    endMs,
    currentTimeMs,
    canvasWidth,
    canvasHeight,
    loopStartMs,
    beats,
    selectedIndex,
    ghostMode,
    isDark,
  ]);

  const clientToLocal = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0, ms: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(Math.max(0, clientX - rect.left), canvasWidth);
    const y = clientY - rect.top;
    const ms = Math.round((x / canvasWidth) * Math.max(1000, durationMs));
    return { x, y, ms };
  };

  const findMarkerAtX = (x: number): number | null => {
    const safeDuration = Math.max(1000, durationMs);
    let closestIdx: number | null = null;
    let closestDist = 22;
    beats.forEach((b, idx) => {
      const bx = (b.t / safeDuration) * canvasWidth;
      const dist = Math.abs(bx - x);
      if (dist <= closestDist) {
        closestDist = dist;
        closestIdx = idx;
      }
    });
    return closestIdx;
  };

  const isNearLoopHandle = (x: number): boolean => {
    if (loopStartMs === null) return false;
    const safeDuration = Math.max(1000, durationMs);
    const lx = (loopStartMs / safeDuration) * canvasWidth;
    return Math.abs(lx - x) <= 18;
  };

  const clearLongPress = () => {
    if (dragStateRef.current?.longPressTimer != null) {
      window.clearTimeout(dragStateRef.current.longPressTimer);
      dragStateRef.current.longPressTimer = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, ms } = clientToLocal(e.clientX, e.clientY);

    if (mode === 'tap') {
      onSeek(ms);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (isNearLoopHandle(x) && findMarkerAtX(x) === null) {
      dragStateRef.current = {
        pointerId: e.pointerId,
        target: 'loop',
        markerIndex: null,
        markerLocked: false,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        moved: false,
        deletedByGesture: false,
        longPressTimer: null,
      };
      return;
    }

    const hitIdx = findMarkerAtX(x);
    if (hitIdx !== null) {
      const isLocked = Boolean(beats[hitIdx]?.locked);
      onSelectMarker(hitIdx);
      const timer = window.setTimeout(() => {
        if (dragStateRef.current && !dragStateRef.current.moved) {
          dragStateRef.current.deletedByGesture = true;
          onDeleteMarker(hitIdx);
        }
      }, 550);

      dragStateRef.current = {
        pointerId: e.pointerId,
        target: 'marker',
        markerIndex: hitIdx,
        markerLocked: isLocked,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        moved: false,
        deletedByGesture: false,
        longPressTimer: timer,
      };
    } else {
      onSelectMarker(null);
      dragStateRef.current = {
        pointerId: e.pointerId,
        target: 'empty',
        markerIndex: null,
        markerLocked: false,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        moved: false,
        deletedByGesture: false,
        longPressTimer: null,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId || drag.deletedByGesture) return;

    const dx = Math.abs(e.clientX - drag.startX);
    const dy = Math.abs(e.clientY - drag.startY);
    const deltaStepX = e.clientX - drag.lastX;
    drag.lastX = e.clientX;

    if (dx > 5 || dy > 5) {
      drag.moved = true;
      clearLongPress();
    }

    if (drag.target === 'loop') {
      const { ms } = clientToLocal(e.clientX, e.clientY);
      onMoveLoopStart(Math.min(Math.max(startMs, ms), endMs - 100));
      return;
    }

    if (drag.target === 'marker' && drag.markerIndex !== null) {
      if (dy > 38 && dy > dx * 1.4) {
        drag.deletedByGesture = true;
        clearLongPress();
        onDeleteMarker(drag.markerIndex);
        return;
      }

      if (!drag.markerLocked) {
        const { ms } = clientToLocal(e.clientX, e.clientY);
        onMoveMarker(
          drag.markerIndex,
          Math.min(Math.max(0, ms), durationMs)
        );
      }
    } else if (drag.target === 'empty' && zoom > 1 && scrollRef.current && drag.moved) {
      scrollRef.current.scrollLeft -= deltaStepX;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    clearLongPress();

    if (
      drag.target === 'marker' &&
      drag.markerIndex !== null &&
      !drag.markerLocked &&
      drag.moved &&
      !drag.deletedByGesture
    ) {
      onMoveMarkerCommit();
    } else if (drag.target === 'empty' && !drag.moved) {
      const { ms } = clientToLocal(e.clientX, e.clientY);
      onAddMarker(Math.min(Math.max(0, ms), durationMs));
    }

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    dragStateRef.current = null;
  };

  const handlePointerCancel = () => {
    clearLongPress();
    dragStateRef.current = null;
  };

  return (
    <div
      ref={scrollRef}
      className="w-full overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E121B]"
    >
      <canvas
        ref={canvasRef}
        style={{
          width: `${canvasWidth}px`,
          height: `${canvasHeight}px`,
          touchAction: mode === 'edit' ? 'none' : 'pan-x',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        className="block cursor-crosshair select-none"
      />
    </div>
  );
};
