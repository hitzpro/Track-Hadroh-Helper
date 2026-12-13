import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  BackupPayload,
  Combo,
  ComboLane,
  Track,
} from '../types/models';

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'default',
  theme: 'dark',
  playStyle: 'horizontal',
  defaultLabel: 'dot',
  defaultCase: 'upper',
  tapOffsetMs: 0,
  labelScale: 'normal',
};

class BeatKaraokeDatabase extends Dexie {
  tracks!: Table<Track, string>;
  combos!: Table<Combo, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('BeatKaraokeInstrumenDB');
    this.version(1).stores({
      tracks: 'id, name, createdAt, updatedAt',
      combos: 'id, name, createdAt, updatedAt',
      settings: 'id',
    });
  }
}

export const db = new BeatKaraokeDatabase();

export function createId(prefix: 't' | 'c'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export async function getSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('default');
  if (existing) {
    return { ...DEFAULT_SETTINGS, ...existing };
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function updateSettings(
  patch: Partial<Omit<AppSettings, 'id'>>
): Promise<AppSettings> {
  const current = await getSettings();
  const next: AppSettings = { ...current, ...patch, id: 'default' };
  await db.settings.put(next);
  return next;
}

export async function listTracks(): Promise<Track[]> {
  return db.tracks.orderBy('updatedAt').reverse().toArray();
}

export async function getTrack(id: string): Promise<Track | undefined> {
  return db.tracks.get(id);
}

export async function saveTrack(track: Track): Promise<void> {
  const sortedBeats = [...track.beats].sort((a, b) => a.t - b.t);
  await db.tracks.put({
    ...track,
    beats: sortedBeats,
    updatedAt: Date.now(),
  });
}

export async function listCombos(): Promise<Combo[]> {
  return db.combos.orderBy('updatedAt').reverse().toArray();
}

export async function getCombo(id: string): Promise<Combo | undefined> {
  return db.combos.get(id);
}

export async function saveCombo(combo: Combo): Promise<void> {
  await db.combos.put({
    ...combo,
    updatedAt: Date.now(),
  });
}

export function resolveComboLaneTrack(
  lane: ComboLane,
  trackMap: Map<string, Track>
): Track | null {
  if (Array.isArray(lane.beats) && typeof lane.durationMs === 'number') {
    return {
      id: lane.trackId || 'embedded',
      name: lane.name || 'Track',
      durationMs: lane.durationMs,
      bpm: null,
      startMs: lane.startMs ?? 0,
      endMs: lane.endMs ?? lane.durationMs,
      loopStartMs: lane.loopStartMs ?? null,
      labelStyle: lane.labelStyle ?? { default: 'dot', case: 'upper' },
      beats: lane.beats,
      createdAt: 0,
      updatedAt: 0,
    };
  }
  if (lane.trackId) {
    return trackMap.get(lane.trackId) ?? null;
  }
  return null;
}

export async function getCombosUsingTrack(trackId: string): Promise<Combo[]> {
  const all = await db.combos.toArray();
  return all.filter((combo) =>
    combo.lanes.some((lane) => !Array.isArray(lane.beats) && lane.trackId === trackId)
  );
}

export async function duplicateTrack(trackId: string): Promise<Track | null> {
  const source = await db.tracks.get(trackId);
  if (!source) return null;
  const now = Date.now();
  const copy: Track = {
    ...source,
    id: createId('t'),
    name: `${source.name} (Salinan)`,
    beats: source.beats.map((b) => ({ ...b })),
    labelStyle: { ...source.labelStyle },
    createdAt: now,
    updatedAt: now,
  };
  await db.tracks.add(copy);
  return copy;
}

export async function deleteTrackWithCleanup(trackId: string): Promise<void> {
  await db.transaction('rw', db.tracks, db.combos, async () => {
    await db.tracks.delete(trackId);
    const affectedCombos = await getCombosUsingTrack(trackId);
    for (const combo of affectedCombos) {
      const remainingLanes = combo.lanes.filter(
        (l) => Array.isArray(l.beats) || l.trackId !== trackId
      );
      if (remainingLanes.length < 2) {
        await db.combos.delete(combo.id);
      } else {
        await db.combos.update(combo.id, {
          lanes: remainingLanes,
          updatedAt: Date.now(),
        });
      }
    }
  });
}

export async function duplicateCombo(comboId: string): Promise<Combo | null> {
  const source = await db.combos.get(comboId);
  if (!source) return null;
  const now = Date.now();
  const copy: Combo = {
    ...source,
    id: createId('c'),
    name: `${source.name} (Salinan)`,
    lanes: source.lanes.map((l) => ({
      ...l,
      beats: l.beats ? l.beats.map((b) => ({ ...b })) : undefined,
      labelStyle: l.labelStyle ? { ...l.labelStyle } : undefined,
    })),
    createdAt: now,
    updatedAt: now,
  };
  await db.combos.add(copy);
  return copy;
}

export async function deleteCombo(comboId: string): Promise<void> {
  await db.combos.delete(comboId);
}

export interface SoloTracksBackup {
  version: 1;
  kind: 'tracks';
  exportedAt: number;
  tracks: Track[];
}

export interface CombosBackup {
  version: 1;
  kind: 'combos';
  exportedAt: number;
  combos: Combo[];
}

export async function exportBackupData(): Promise<BackupPayload> {
  const [tracks, combos, settings] = await Promise.all([
    db.tracks.toArray(),
    db.combos.toArray(),
    getSettings(),
  ]);
  const { id: _ignored, ...settingsWithoutId } = settings;
  return {
    version: 1,
    exportedAt: Date.now(),
    tracks,
    combos,
    settings: settingsWithoutId,
  };
}

export async function exportSoloTracksBackup(): Promise<SoloTracksBackup> {
  const tracks = await db.tracks.toArray();
  return {
    version: 1,
    kind: 'tracks',
    exportedAt: Date.now(),
    tracks,
  };
}

export async function exportCombosBackup(): Promise<CombosBackup> {
  const [rawCombos, rawTracks] = await Promise.all([
    db.combos.toArray(),
    db.tracks.toArray(),
  ]);
  const trackMap = new Map(rawTracks.map((t) => [t.id, t]));

  // Ensure legacy combos referencing solo trackIds carry embedded lane data when exported standalone
  const combos: Combo[] = rawCombos.map((combo) => ({
    ...combo,
    lanes: combo.lanes.map((lane) => {
      if (Array.isArray(lane.beats) && typeof lane.durationMs === 'number') {
        return lane;
      }
      const resolved = resolveComboLaneTrack(lane, trackMap);
      if (!resolved) return lane;
      return {
        ...lane,
        name: resolved.name,
        durationMs: resolved.durationMs,
        startMs: resolved.startMs,
        endMs: resolved.endMs,
        loopStartMs: resolved.loopStartMs,
        labelStyle: resolved.labelStyle,
        beats: resolved.beats,
      };
    }),
  }));

  return {
    version: 1,
    kind: 'combos',
    exportedAt: Date.now(),
    combos,
  };
}

export async function importSoloTracksBackup(rawText: string): Promise<number> {
  const parsed = JSON.parse(rawText) as {
    kind?: string;
    tracks?: unknown;
  };
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Format file tidak valid.');
  }
  if (parsed.kind === 'combos' && !Array.isArray(parsed.tracks)) {
    throw new Error(
      'File ini khusus data Gabungan. Gunakan Impor di menu Gabungan.'
    );
  }
  if (!Array.isArray(parsed.tracks)) {
    throw new Error('File tidak berisi data Track solo.');
  }

  const validTracks: Track[] = parsed.tracks.filter(
    (t): t is Track =>
      Boolean(
        t &&
          typeof t === 'object' &&
          typeof (t as Track).id === 'string' &&
          typeof (t as Track).name === 'string' &&
          Array.isArray((t as Track).beats)
      )
  );

  if (validTracks.length === 0) {
    throw new Error('Tidak ada data Track solo yang valid di file ini.');
  }

  await db.tracks.bulkPut(validTracks);
  return validTracks.length;
}

export async function importCombosBackup(rawText: string): Promise<number> {
  const parsed = JSON.parse(rawText) as {
    kind?: string;
    combos?: unknown;
  };
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Format file tidak valid.');
  }
  if (parsed.kind === 'tracks' && !Array.isArray(parsed.combos)) {
    throw new Error(
      'File ini khusus data Track solo. Gunakan Impor di menu Track.'
    );
  }
  if (!Array.isArray(parsed.combos)) {
    throw new Error('File tidak berisi data Gabungan.');
  }

  const validCombos: Combo[] = parsed.combos.filter(
    (c): c is Combo =>
      Boolean(
        c &&
          typeof c === 'object' &&
          typeof (c as Combo).id === 'string' &&
          typeof (c as Combo).name === 'string' &&
          Array.isArray((c as Combo).lanes)
      )
  );

  if (validCombos.length === 0) {
    throw new Error('Tidak ada data Gabungan yang valid di file ini.');
  }

  await db.combos.bulkPut(validCombos);
  return validCombos.length;
}

export async function importBackupData(rawText: string): Promise<{
  tracksImported: number;
  combosImported: number;
}> {
  const parsed = JSON.parse(rawText) as Partial<BackupPayload>;
  if (
    !parsed ||
    !Array.isArray(parsed.tracks) ||
    !Array.isArray(parsed.combos)
  ) {
    throw new Error('Format file backup tidak valid.');
  }

  const validTracks: Track[] = parsed.tracks.filter(
    (t): t is Track =>
      Boolean(t && typeof t.id === 'string' && typeof t.name === 'string' && Array.isArray(t.beats))
  );
  const validCombos: Combo[] = parsed.combos.filter(
    (c): c is Combo =>
      Boolean(c && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.lanes))
  );

  await db.transaction('rw', db.tracks, db.combos, db.settings, async () => {
    await db.tracks.bulkPut(validTracks);
    await db.combos.bulkPut(validCombos);
    if (parsed.settings && typeof parsed.settings === 'object') {
      const current = await getSettings();
      await db.settings.put({
        ...current,
        ...parsed.settings,
        id: 'default',
      });
    }
  });

  return {
    tracksImported: validTracks.length,
    combosImported: validCombos.length,
  };
}

export async function clearAllData(): Promise<void> {
  await db.transaction('rw', db.tracks, db.combos, async () => {
    await db.tracks.clear();
    await db.combos.clear();
  });
}

export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
