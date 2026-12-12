import React, { useEffect, useRef } from 'react';
import type { BeatMarker, LabelScale } from '../types/models';

export interface LoopWrapConfig {
  enabled: boolean;
  startMs: number;
  endMs: number;
}

interface BeatStageCanvasProps {
  beats: BeatMarker[];
  durationMs: number;
  currentMsRef: React.MutableRefObject<number>;
  labelScale: LabelScale;
  isDark: boolean;
  offsetMs?: number;
  loopStartMs?: number | null;
  loopWrap?: LoopWrapConfig;
  lookAheadMs?: number;
  countdownStepMs?: number;
  mirrored?: boolean;
  headerLabel?: string;
  editable?: boolean;
  selectedBeatIndex?: number | null;
  onSelectBeat?: (index: number | null) => void;
  onMoveBeat?: (index: number, nextMs: number) => void;
  onMoveBeatCommit?: () => void;
  onScrubGlobalMs?: (nextGlobalMs: number) => void;
  onRequestPause?: () => void;
}

const PULSE_DURATION_MS = 280;
const PAST_KEEP_MS = 320;
const EDIT_PAST_KEEP_MS = 550;

export const BeatStageCanvas: React.FC<BeatStageCanvasProps> = ({
  beats,
  durationMs,
  currentMsRef,
  labelScale,
  isDark,
  offsetMs = 0,
  loopStartMs = null,
  loopWrap,
  lookAheadMs = 2400,
  countdownStepMs = 650,
  mirrored = false,
  headerLabel,
  editable = false,
  selectedBeatIndex = null,
  onSelectBeat,
  onMoveBeat,
  onMoveBeatCommit,
  onScrubGlobalMs,
  onRequestPause,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ width: 360, height: 220 });
  const hitGeometryRef = useRef<{
    targetX: number;
    travelSpan: number;
    centerY: number;
    baseRadius: number;
    nowMs: number;
  }>({
    targetX: 72,
    travelSpan: 240,
    centerY: 110,
    baseRadius: 24,
    nowMs: 0,
  });

  const dragRef = useRef<{
    pointerId: number;
    mode: 'beat' | 'pan';
    index: number;
    startX: number;
    initialBeatT: number;
    startGlobalMs: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      sizeRef.current = {
        width: Math.max(200, Math.floor(rect.width)),
        height: Math.max(130, Math.floor(rect.height)),
      };
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const { width, height } = sizeRef.current;
        const dpr = window.devicePixelRatio || 1;
        const targetW = Math.floor(width * dpr);
        const targetH = Math.floor(height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          const rawLocalMs = currentMsRef.current - offsetMs;
          const activeLoopSpan =
            loopWrap?.enabled && loopWrap.endMs > loopWrap.startMs + 100
              ? loopWrap.endMs - loopWrap.startMs
              : 0;

          const nowMs =
            activeLoopSpan > 0 && rawLocalMs >= loopWrap!.endMs
              ? loopWrap!.startMs +
                ((rawLocalMs - loopWrap!.endMs) % activeLoopSpan)
              : rawLocalMs;

          const bg = isDark ? '#0B0D12' : '#F8FAFC';
          const laneBg = isDark ? '#111520' : '#FFFFFF';
          const railColor = isDark
            ? 'rgba(148, 163, 184, 0.14)'
            : 'rgba(15, 23, 42, 0.08)';
          const accent = '#F59E0B';
          const selectedColor = '#06B6D4';
          const loopColor = '#06B6D4';
          const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
          const mutedText = isDark ? '#94A3B8' : '#64748B';
          const badgeBg = isDark ? '#1B2232' : '#FFFFFF';
          const badgeBorder = isDark ? '#475569' : '#94A3B8';

          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, width, height);

          // Horizontal lane corridor
          const laneH = Math.min(height - 20, 220);
          const laneY = (height - laneH) / 2;
          ctx.fillStyle = laneBg;
          ctx.beginPath();
          ctx.roundRect(10, laneY, width - 20, laneH, 18);
          ctx.fill();

          // Horizontal guide rail
          ctx.strokeStyle = railColor;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(22, height / 2);
          ctx.lineTo(width - 22, height / 2);
          ctx.stroke();

          const targetX = Math.round(Math.max(58, width * 0.2));
          const startX = width - 26;
          const travelSpan = Math.max(80, startX - targetX);
          const pastKeep = editable ? EDIT_PAST_KEEP_MS : PAST_KEEP_MS;

          const baseRadius = Math.min(
            labelScale === 'large' ? 32 : 25,
            Math.max(18, Math.floor(laneH * 0.26))
          );

          hitGeometryRef.current = {
            targetX,
            travelSpan,
            centerY: height / 2,
            baseRadius,
            nowMs,
          };

          // Build visible beat occurrences (including seamless wrap-around cycles when looping)
          const showLoopWrap =
            activeLoopSpan > 0 && nowMs >= loopWrap!.startMs;

          const visibleBeats: {
            t: number;
            label: BeatMarker['label'];
            sourceIndex: number | null;
          }[] = [];
          for (let i = 0; i < beats.length; i++) {
            const b = beats[i];
            const diff = b.t - nowMs;
            if (diff <= lookAheadMs && diff >= -pastKeep) {
              visibleBeats.push({ t: b.t, label: b.label, sourceIndex: i });
            }
            if (
              showLoopWrap &&
              b.t >= loopWrap!.startMs &&
              b.t <= loopWrap!.endMs
            ) {
              const nextT = b.t + activeLoopSpan;
              const nextDiff = nextT - nowMs;
              if (nextDiff <= lookAheadMs && nextDiff >= -pastKeep) {
                visibleBeats.push({
                  t: nextT,
                  label: b.label,
                  sourceIndex: null,
                });
              }
              const prevT = b.t - activeLoopSpan;
              const prevDiff = prevT - nowMs;
              if (prevDiff <= lookAheadMs && prevDiff >= -pastKeep) {
                visibleBeats.push({
                  t: prevT,
                  label: b.label,
                  sourceIndex: null,
                });
              }
            }
          }

          // Compute strike pulse intensity
          let maxStrikeGlow = 0;
          for (let i = 0; i < visibleBeats.length; i++) {
            const dt = nowMs - visibleBeats[i].t;
            if (dt >= 0 && dt <= PULSE_DURATION_MS) {
              const progress = 1 - dt / PULSE_DURATION_MS;
              if (progress > maxStrikeGlow) maxStrikeGlow = progress;
            }
          }

          // Vertical target boundary line
          const lineAlpha = 0.45 + maxStrikeGlow * 0.55;
          const halfSpan = Math.min(laneH * 0.42, 92);
          ctx.save();
          ctx.strokeStyle = `rgba(245, 158, 11, ${lineAlpha})`;
          ctx.lineWidth = 3 + maxStrikeGlow * 3;
          ctx.beginPath();
          ctx.moveTo(targetX, height / 2 - halfSpan);
          ctx.lineTo(targetX, height / 2 + halfSpan);
          ctx.stroke();
          ctx.restore();

          // Optional `|` loop divider gliding horizontally (only during first pass)
          if (
            loopStartMs !== null &&
            loopStartMs >= 0 &&
            rawLocalMs < durationMs
          ) {
            const diff = loopStartMs - nowMs;
            if (diff <= lookAheadMs && diff >= -pastKeep) {
              const ratio = diff / lookAheadMs;
              const lx = targetX + ratio * travelSpan;
              ctx.save();
              ctx.globalAlpha =
                diff < 0 ? Math.max(0, 1 + diff / pastKeep) : 0.85;
              ctx.strokeStyle = loopColor;
              ctx.lineWidth = 2;
              ctx.setLineDash([5, 4]);
              ctx.beginPath();
              ctx.moveTo(lx, height / 2 - halfSpan * 0.85);
              ctx.lineTo(lx, height / 2 + halfSpan * 0.85);
              ctx.stroke();
              ctx.restore();
            }
          }

          // Target ring
          ctx.save();
          ctx.strokeStyle =
            maxStrikeGlow > 0
              ? `rgba(245, 158, 11, ${0.55 + maxStrikeGlow * 0.45})`
              : isDark
                ? 'rgba(245, 158, 11, 0.3)'
                : 'rgba(217, 119, 6, 0.3)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(targetX, height / 2, baseRadius + 4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          // Expanding pulse rings on boundary crossing
          for (let i = 0; i < visibleBeats.length; i++) {
            const dt = nowMs - visibleBeats[i].t;
            if (dt >= 0 && dt <= PULSE_DURATION_MS) {
              const p = dt / PULSE_DURATION_MS;
              const pulseRadius =
                baseRadius + 6 + p * (labelScale === 'large' ? 48 : 38);
              const pulseAlpha = (1 - p) * 0.85;

              ctx.save();
              ctx.strokeStyle = `rgba(245, 158, 11, ${pulseAlpha})`;
              ctx.lineWidth = Math.max(1.5, 5 * (1 - p));
              ctx.beginPath();
              ctx.arc(targetX, height / 2, pulseRadius, 0, Math.PI * 2);
              ctx.stroke();

              if (p < 0.35) {
                const fillAlpha = (1 - p / 0.35) * 0.25;
                ctx.fillStyle = `rgba(245, 158, 11, ${fillAlpha})`;
                ctx.beginPath();
                ctx.arc(targetX, height / 2, baseRadius + 4, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();
            }
          }

          // Visible beats moving right -> left
          for (let i = 0; i < visibleBeats.length; i++) {
            const beat = visibleBeats[i];
            const diff = beat.t - nowMs;
            const ratio = diff / lookAheadMs;
            const bx = targetX + ratio * travelSpan;
            const by = height / 2;

            let alpha = 1;
            if (diff < 0) {
              alpha = editable
                ? Math.max(0.4, 1 + diff / pastKeep)
                : Math.max(0, 1 + diff / pastKeep);
            } else if (diff > lookAheadMs - 200) {
              alpha = Math.max(0, (lookAheadMs - diff) / 200);
            }

            const isSelected =
              editable &&
              selectedBeatIndex !== null &&
              beat.sourceIndex === selectedBeatIndex;
            const isCrossing = diff <= 40 && diff >= -140;
            const crossingPulse =
              diff <= 0 && diff >= -PULSE_DURATION_MS
                ? 1 - Math.abs(diff) / PULSE_DURATION_MS
                : 0;
            const r = baseRadius * (1 + crossingPulse * 0.18);

            ctx.save();
            ctx.globalAlpha = isSelected ? 1 : alpha;

            if (isSelected) {
              ctx.strokeStyle = selectedColor;
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(bx, by, r + 6, 0, Math.PI * 2);
              ctx.stroke();
            }

            ctx.fillStyle = isSelected
              ? selectedColor
              : isCrossing
                ? accent
                : badgeBg;
            ctx.strokeStyle = isSelected
              ? selectedColor
              : isCrossing
                ? accent
                : badgeBorder;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(bx, by, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            const glyphDark = isSelected || isCrossing;
            if (beat.label === '•') {
              ctx.fillStyle = glyphDark ? '#0B0D12' : textPrimary;
              ctx.beginPath();
              ctx.arc(bx, by, Math.max(6, Math.round(r * 0.33)), 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.fillStyle = glyphDark ? '#0B0D12' : textPrimary;
              const fontSize = Math.max(16, Math.round(r * 0.88));
              ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(beat.label, bx, by + 1);
            }

            if (editable && beat.sourceIndex !== null) {
              ctx.fillStyle = isSelected ? selectedColor : mutedText;
              ctx.font = '700 10px "JetBrains Mono", monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              ctx.fillText(`#${beat.sourceIndex + 1}`, bx, by + r + 8);
            }

            ctx.restore();
          }

          // Entry countdown (3-2-1) or waiting indicator
          const totalCountdown = countdownStepMs * 3;
          if (nowMs < -totalCountdown) {
            const waitSec = Math.ceil(-nowMs / 1000);
            ctx.save();
            ctx.fillStyle = isDark
              ? 'rgba(148, 163, 184, 0.78)'
              : 'rgba(71, 85, 105, 0.8)';
            ctx.font = '600 13px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`Masuk dalam ${waitSec}d`, width / 2, height / 2);
            ctx.restore();
          } else if (nowMs < 0) {
            const countNum = Math.max(1, Math.ceil(-nowMs / countdownStepMs));
            ctx.save();
            ctx.fillStyle = isDark
              ? 'rgba(11, 13, 18, 0.55)'
              : 'rgba(248, 250, 252, 0.65)';
            ctx.beginPath();
            ctx.arc(width / 2, height / 2, 44, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = accent;
            ctx.font = '800 46px "Plus Jakarta Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(countNum), width / 2, height / 2 + 2);
            ctx.restore();
          }

          if (headerLabel) {
            ctx.save();
            ctx.fillStyle = isDark
              ? 'rgba(248, 250, 252, 0.78)'
              : 'rgba(15, 23, 42, 0.78)';
            ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(headerLabel, 22, 16);
            ctx.restore();
          }

          if (durationMs > 0 && nowMs >= 0) {
            const prog = Math.min(1, Math.max(0, nowMs / durationMs));
            ctx.fillStyle = 'rgba(245, 158, 11, 0.5)';
            ctx.fillRect(0, height - 3, width * prog, 3);
          }
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [
    beats,
    durationMs,
    currentMsRef,
    labelScale,
    isDark,
    offsetMs,
    loopStartMs,
    loopWrap,
    lookAheadMs,
    countdownStepMs,
    headerLabel,
    editable,
    selectedBeatIndex,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editable) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    onRequestPause?.();

    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const { targetX, travelSpan, centerY, baseRadius, nowMs } =
      hitGeometryRef.current;

    let hitIndex: number | null = null;
    let bestDist = baseRadius + 16;

    for (let i = 0; i < beats.length; i++) {
      const diff = beats[i].t - nowMs;
      if (diff > lookAheadMs || diff < -EDIT_PAST_KEEP_MS) continue;
      const bx = targetX + (diff / lookAheadMs) * travelSpan;
      const dist = Math.hypot(px - bx, py - centerY);
      if (dist <= bestDist) {
        bestDist = dist;
        hitIndex = i;
      }
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (hitIndex !== null) {
      onSelectBeat?.(hitIndex);
      dragRef.current = {
        pointerId: e.pointerId,
        mode: 'beat',
        index: hitIndex,
        startX: e.clientX,
        initialBeatT: beats[hitIndex].t,
        startGlobalMs: 0,
        moved: false,
      };
    } else {
      dragRef.current = {
        pointerId: e.pointerId,
        mode: 'pan',
        index: -1,
        startX: e.clientX,
        initialBeatT: 0,
        startGlobalMs: Math.max(0, currentMsRef.current),
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!editable || !drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const { travelSpan } = hitGeometryRef.current;
    const deltaMs = (dx / travelSpan) * lookAheadMs;

    if (drag.mode === 'beat') {
      const nextT = Math.min(
        Math.max(0, Math.round(drag.initialBeatT + deltaMs)),
        durationMs
      );
      onMoveBeat?.(drag.index, nextT);
    } else if (drag.mode === 'pan') {
      const nextGlobal = Math.max(0, Math.round(drag.startGlobalMs - deltaMs));
      onScrubGlobalMs?.(nextGlobal);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!editable || !drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.mode === 'beat' && drag.moved) {
      onMoveBeatCommit?.();
    }
  };

  return (
    <div
      ref={containerRef}
      style={mirrored ? { transform: 'rotate(180deg)' } : undefined}
      className="relative w-full h-full min-h-[140px] overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`block w-full h-full ${
          editable ? 'touch-none cursor-grab active:cursor-grabbing select-none' : ''
        }`}
      />
    </div>
  );
};

