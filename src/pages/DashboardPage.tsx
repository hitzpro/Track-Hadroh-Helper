import { Download, MoreHorizontal, Play, Upload } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteCombo,
  deleteTrackWithCleanup,
  duplicateCombo,
  duplicateTrack,
  exportCombosBackup,
  exportSoloTracksBackup,
  formatDurationMs,
  getCombosUsingTrack,
  importCombosBackup,
  importSoloTracksBackup,
  listCombos,
  listTracks,
  resolveComboLaneTrack,
} from '../db/database';
import type { Combo, Track } from '../types/models';
import { getPlayableTrackData } from '../utils/audioSample';

interface DashboardPageProps {
  navigate: (to: string) => void;
}

interface DeleteConfirmState {
  type: 'track' | 'combo';
  id: string;
  name: string;
  affectedCombos: Combo[];
}

interface TransferFeedback {
  scope: 'track' | 'combo';
  type: 'success' | 'error';
  message: string;
}

const PAGE_SIZE = 5;

function downloadJsonFile(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ navigate }) => {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState<'track' | 'combo'>('track');

  const [trackQuery, setTrackQuery] = useState('');
  const [comboQuery, setComboQuery] = useState('');
  const [trackPage, setTrackPage] = useState(1);
  const [comboPage, setComboPage] = useState(1);

  const [expandedMenuKey, setExpandedMenuKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<TransferFeedback | null>(null);

  const trackFileInputRef = useRef<HTMLInputElement | null>(null);
  const comboFileInputRef = useRef<HTMLInputElement | null>(null);

  const [deleteDialog, setDeleteDialog] = useState<DeleteConfirmState | null>(
    null
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [trackRows, comboRows] = await Promise.all([
        listTracks(),
        listCombos(),
      ]);
      setTracks(trackRows);
      setCombos(comboRows);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleDuplicateTrack = async (trackId: string) => {
    setExpandedMenuKey(null);
    await duplicateTrack(trackId);
    await loadData();
  };

  const handleDuplicateCombo = async (comboId: string) => {
    setExpandedMenuKey(null);
    await duplicateCombo(comboId);
    await loadData();
  };

  const requestDeleteTrack = async (track: Track) => {
    setExpandedMenuKey(null);
    const affected = await getCombosUsingTrack(track.id);
    setDeleteDialog({
      type: 'track',
      id: track.id,
      name: track.name,
      affectedCombos: affected,
    });
  };

  const requestDeleteCombo = (combo: Combo) => {
    setExpandedMenuKey(null);
    setDeleteDialog({
      type: 'combo',
      id: combo.id,
      name: combo.name,
      affectedCombos: [],
    });
  };

  const confirmDelete = async () => {
    if (!deleteDialog) return;
    if (deleteDialog.type === 'track') {
      await deleteTrackWithCleanup(deleteDialog.id);
    } else {
      await deleteCombo(deleteDialog.id);
    }
    setDeleteDialog(null);
    await loadData();
  };

  const handleExportTracks = async () => {
    try {
      const payload = await exportSoloTracksBackup();
      downloadJsonFile(
        `beat-karaoke-track-${new Date().toISOString().slice(0, 10)}.json`,
        payload
      );
      setFeedback({
        scope: 'track',
        type: 'success',
        message: `${payload.tracks.length} track solo diekspor.`,
      });
    } catch {
      setFeedback({
        scope: 'track',
        type: 'error',
        message: 'Gagal mengekspor track solo.',
      });
    }
  };

  const handleImportTracks = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const count = await importSoloTracksBackup(text);
      await loadData();
      setFeedback({
        scope: 'track',
        type: 'success',
        message: `${count} track solo diimpor.`,
      });
    } catch (err) {
      setFeedback({
        scope: 'track',
        type: 'error',
        message:
          err instanceof Error ? err.message : 'File track solo tidak valid.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleExportCombos = async () => {
    try {
      const payload = await exportCombosBackup();
      downloadJsonFile(
        `beat-karaoke-gabungan-${new Date().toISOString().slice(0, 10)}.json`,
        payload
      );
      setFeedback({
        scope: 'combo',
        type: 'success',
        message: `${payload.combos.length} gabungan diekspor.`,
      });
    } catch {
      setFeedback({
        scope: 'combo',
        type: 'error',
        message: 'Gagal mengekspor gabungan.',
      });
    }
  };

  const handleImportCombos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const count = await importCombosBackup(text);
      await loadData();
      setFeedback({
        scope: 'combo',
        type: 'success',
        message: `${count} gabungan diimpor.`,
      });
    } catch (err) {
      setFeedback({
        scope: 'combo',
        type: 'error',
        message:
          err instanceof Error ? err.message : 'File gabungan tidak valid.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const trackMap = useMemo(
    () => new Map(tracks.map((t) => [t.id, t])),
    [tracks]
  );

  const filteredTracks = useMemo(() => {
    const q = trackQuery.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter((t) => t.name.toLowerCase().includes(q));
  }, [tracks, trackQuery]);

  const filteredCombos = useMemo(() => {
    const q = comboQuery.trim().toLowerCase();
    if (!q) return combos;
    return combos.filter((c) => {
      if (c.name.toLowerCase().includes(q)) return true;
      return c.lanes.some((l) => {
        const tr = resolveComboLaneTrack(l, trackMap);
        return (tr?.name || '').toLowerCase().includes(q);
      });
    });
  }, [combos, comboQuery, trackMap]);

  const trackTotalPages = Math.max(
    1,
    Math.ceil(filteredTracks.length / PAGE_SIZE)
  );
  const safeTrackPage = Math.min(trackPage, trackTotalPages);
  const pagedTracks = filteredTracks.slice(
    (safeTrackPage - 1) * PAGE_SIZE,
    safeTrackPage * PAGE_SIZE
  );

  const comboTotalPages = Math.max(
    1,
    Math.ceil(filteredCombos.length / PAGE_SIZE)
  );
  const safeComboPage = Math.min(comboPage, comboTotalPages);
  const pagedCombos = filteredCombos.slice(
    (safeComboPage - 1) * PAGE_SIZE,
    safeComboPage * PAGE_SIZE
  );

  return (
    <div className="space-y-4">
      <input
        ref={trackFileInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleImportTracks}
        className="hidden"
      />
      <input
        ref={comboFileInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleImportCombos}
        className="hidden"
      />

      {/* Mobile Switch Track / Gabungan */}
      <div className="lg:hidden grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-1">
        <button
          type="button"
          onClick={() => setMobileTab('track')}
          className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            mobileTab === 'track'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Track ({tracks.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('combo')}
          className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            mobileTab === 'combo'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Gabungan ({combos.length})
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Track List */}
        <section
          className={`lg:col-span-7 space-y-3 ${
            mobileTab === 'track' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Track
              </h1>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {filteredTracks.length}
                {trackQuery.trim() ? ` / ${tracks.length}` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleExportTracks}
                disabled={tracks.length === 0}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Ekspor</span>
              </button>
              <button
                type="button"
                onClick={() => trackFileInputRef.current?.click()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Impor</span>
              </button>
            </div>
          </div>

          {feedback?.scope === 'track' && (
            <div
              role="status"
              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
                feedback.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="underline shrink-0 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="search"
              value={trackQuery}
              onChange={(e) => {
                setTrackQuery(e.target.value);
                setTrackPage(1);
              }}
              placeholder="Cari track..."
              aria-label="Cari track"
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
            {trackQuery && (
              <button
                type="button"
                onClick={() => {
                  setTrackQuery('');
                  setTrackPage(1);
                }}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>

          {loading ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
              Memuat...
            </p>
          ) : tracks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 px-5 py-8 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Belum ada track.
              </p>
            </div>
          ) : filteredTracks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 px-5 py-8 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Track tidak ditemukan.
              </p>
            </div>
          ) : (
            <>
              <ul className="space-y-3">
                {pagedTracks.map((track) => {
                  const menuKey = `t:${track.id}`;
                  const isExpanded = expandedMenuKey === menuKey;

                  return (
                    <li
                      key={track.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                            {track.name}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            <span>{track.beats.length} ketukan</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatDurationMs(
                                (track.endMs ?? track.durationMs) -
                                  (track.startMs ?? 0)
                              )}
                            </span>
                            {track.loopStartMs !== null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-cyan-600 dark:text-cyan-400">
                                  loop |
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/play/track/${encodeURIComponent(track.id)}`
                              )
                            }
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap cursor-pointer"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Putar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMenuKey((prev) =>
                                prev === menuKey ? null : menuKey
                              )
                            }
                            aria-label={`Menu ${track.name}`}
                            aria-expanded={isExpanded}
                            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                              isExpanded
                                ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                            }`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedMenuKey(null);
                              navigate(`/track/${encodeURIComponent(track.id)}`);
                            }}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateTrack(track.id)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap cursor-pointer"
                          >
                            Duplikat
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteTrack(track)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap cursor-pointer"
                          >
                            Hapus
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {trackTotalPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setTrackPage((p) => Math.max(1, p - 1))}
                    disabled={safeTrackPage <= 1}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    Sebelumnya
                  </button>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {safeTrackPage} / {trackTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setTrackPage((p) => Math.min(trackTotalPages, p + 1))
                    }
                    disabled={safeTrackPage >= trackTotalPages}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    Berikutnya
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Gabungan List */}
        <section
          className={`lg:col-span-5 space-y-3 ${
            mobileTab === 'combo' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Gabungan
              </h2>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {filteredCombos.length}
                {comboQuery.trim() ? ` / ${combos.length}` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleExportCombos}
                disabled={combos.length === 0}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Ekspor</span>
              </button>
              <button
                type="button"
                onClick={() => comboFileInputRef.current?.click()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Impor</span>
              </button>
            </div>
          </div>

          {feedback?.scope === 'combo' && (
            <div
              role="status"
              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
                feedback.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="underline shrink-0 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="search"
              value={comboQuery}
              onChange={(e) => {
                setComboQuery(e.target.value);
                setComboPage(1);
              }}
              placeholder="Cari gabungan..."
              aria-label="Cari gabungan"
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
            {comboQuery && (
              <button
                type="button"
                onClick={() => {
                  setComboQuery('');
                  setComboPage(1);
                }}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>

          {loading ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
              Memuat...
            </p>
          ) : combos.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 px-5 py-8 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Belum ada gabungan.
              </p>
            </div>
          ) : filteredCombos.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 px-5 py-8 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Gabungan tidak ditemukan.
              </p>
            </div>
          ) : (
            <>
              <ul className="space-y-3">
                {pagedCombos.map((combo) => {
                  const laneNames = combo.lanes
                    .map(
                      (l) =>
                        resolveComboLaneTrack(l, trackMap)?.name || 'Track hilang'
                    )
                    .join(' + ');
                  const maxEndMs = combo.lanes.reduce((max, lane) => {
                    const t = resolveComboLaneTrack(lane, trackMap);
                    const p = t ? getPlayableTrackData(t) : null;
                    return Math.max(max, lane.offsetMs + (p?.durationMs ?? 0));
                  }, 0);

                  const menuKey = `c:${combo.id}`;
                  const isExpanded = expandedMenuKey === menuKey;

                  return (
                    <li
                      key={combo.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                            {combo.name}
                          </h3>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono tabular-nums">
                              {combo.lanes.length} lane
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatDurationMs(maxEndMs)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{laneNames}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/play/combo/${encodeURIComponent(combo.id)}`
                              )
                            }
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap cursor-pointer"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Putar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMenuKey((prev) =>
                                prev === menuKey ? null : menuKey
                              )
                            }
                            aria-label={`Menu ${combo.name}`}
                            aria-expanded={isExpanded}
                            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                              isExpanded
                                ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                            }`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedMenuKey(null);
                              navigate(`/combo/${encodeURIComponent(combo.id)}`);
                            }}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateCombo(combo.id)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap cursor-pointer"
                          >
                            Duplikat
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteCombo(combo)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap cursor-pointer"
                          >
                            Hapus
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {comboTotalPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setComboPage((p) => Math.max(1, p - 1))}
                    disabled={safeComboPage <= 1}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    Sebelumnya
                  </button>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {safeComboPage} / {comboTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setComboPage((p) => Math.min(comboTotalPages, p + 1))
                    }
                    disabled={safeComboPage >= comboTotalPages}
                    className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    Berikutnya
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {deleteDialog && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131720] p-6 shadow-xl">
            <h3
              id="delete-dialog-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Hapus {deleteDialog.name}?
            </h3>

            {deleteDialog.affectedCombos.length > 0 && (
              <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                Dipakai di gabungan:{' '}
                {deleteDialog.affectedCombos.map((c) => c.name).join(', ')}.
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteDialog(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="min-h-[44px] rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 cursor-pointer"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
