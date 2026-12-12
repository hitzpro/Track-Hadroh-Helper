export type SnapDivision = 'none' | '1/4' | '1/8' | '1/16';

export function pickSupportedAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return undefined;
}

export function extractWaveformPeaks(
  buffer: AudioBuffer,
  bucketCount = 1600
): Float32Array {
  const channelCount = buffer.numberOfChannels;
  const length = buffer.length;
  const count = Math.min(bucketCount, Math.max(200, length));
  const peaks = new Float32Array(count);
  const blockSize = Math.max(1, Math.floor(length / count));

  const channels: Float32Array[] = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let globalMax = 0;
  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = Math.min(length, start + blockSize);
    let maxVal = 0;
    const step = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += step) {
      let sumAbs = 0;
      for (let c = 0; c < channelCount; c++) {
        sumAbs += Math.abs(channels[c][j]);
      }
      const avgAbs = sumAbs / channelCount;
      if (avgAbs > maxVal) maxVal = avgAbs;
    }
    peaks[i] = maxVal;
    if (maxVal > globalMax) globalMax = maxVal;
  }

  if (globalMax > 0.001) {
    for (let i = 0; i < count; i++) {
      peaks[i] = Math.min(1, peaks[i] / globalMax);
    }
  }

  return peaks;
}

export async function decodeAudioBlobToBuffer(
  blob: Blob,
  ctx: AudioContext
): Promise<AudioBuffer> {
  const arrayBuffer = await blob.arrayBuffer();
  return await ctx.decodeAudioData(arrayBuffer);
}

export function snapTimeMs(
  timeMs: number,
  bpm: number | null,
  division: SnapDivision
): number {
  if (!bpm || bpm <= 0 || division === 'none') {
    return Math.max(0, Math.round(timeMs));
  }
  const quarterMs = 60000 / bpm;
  const stepMs =
    division === '1/4'
      ? quarterMs
      : division === '1/8'
        ? quarterMs / 2
        : quarterMs / 4;
  return Math.max(0, Math.round(Math.round(timeMs / stepMs) * stepMs));
}

export function formatPreciseMs(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

export function getPlayableTrackData(track: {
  durationMs: number;
  startMs?: number;
  endMs?: number;
  loopStartMs?: number | null;
  beats: { t: number; label: '•' | 'D' | 'T' | 'K' | 'd' | 't' | 'k' }[];
}) {
  const start = Math.max(0, track.startMs ?? 0);
  const end =
    track.endMs != null && track.endMs > start
      ? Math.min(track.endMs, track.durationMs)
      : track.durationMs;
  const durationMs = Math.max(500, end - start);

  const beats = track.beats
    .filter((b) => b.t >= start - 30 && b.t <= end + 30)
    .map((b) => ({
      t: Math.max(0, b.t - start),
      label: b.label,
    }))
    .sort((a, b) => a.t - b.t);

  const loopStartMs =
    track.loopStartMs != null &&
    track.loopStartMs >= start &&
    track.loopStartMs < end
      ? track.loopStartMs - start
      : null;

  return { durationMs, beats, loopStartMs };
}
