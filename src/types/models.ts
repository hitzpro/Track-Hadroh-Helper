export type BeatLabel = '•' | 'D' | 'T' | 'K' | 'd' | 't' | 'k';

export type DefaultLabelType = 'dot' | 'letter';
export type LabelCase = 'upper' | 'lower';
export type PlayStyle = 'falling' | 'horizontal';
export type ThemeMode = 'dark' | 'light';
export type LabelScale = 'normal' | 'large';

export interface BeatMarker {
  /** Time position in milliseconds from start of track */
  t: number;
  label: BeatLabel;
}

export interface TrackLabelStyle {
  default: DefaultLabelType;
  case: LabelCase;
}

export interface Track {
  id: string;
  name: string;
  durationMs: number;
  bpm: number | null;
  startMs?: number;
  endMs?: number;
  loopStartMs?: number | null;
  labelStyle: TrackLabelStyle;
  beats: BeatMarker[];
  createdAt: number;
  updatedAt: number;
}

export interface ComboLane {
  trackId?: string;
  offsetMs: number;
  name?: string;
  durationMs?: number;
  startMs?: number;
  endMs?: number;
  loopStartMs?: number | null;
  labelStyle?: TrackLabelStyle;
  beats?: BeatMarker[];
  tickSound?: boolean;
}

export interface Combo {
  id: string;
  name: string;
  bpm: number | null;
  lanes: ComboLane[];
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  id: 'default';
  theme: ThemeMode;
  playStyle: PlayStyle;
  defaultLabel: DefaultLabelType;
  defaultCase: LabelCase;
  tapOffsetMs: number;
  labelScale: LabelScale;
}

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  tracks: Track[];
  combos: Combo[];
  settings: Omit<AppSettings, 'id'>;
}
