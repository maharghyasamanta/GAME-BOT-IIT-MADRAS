import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ArrowUpDown, Download, Eye, Play, RotateCcw, Square } from 'lucide-react';
import { TEAM_COLORS } from './ArenaCanvas';
import { BOT_PROFILES } from '../game/bots';
import { MatchSession } from '../game/engine';
import { ADVANCE_MAPS, ALL_MAPS, EXTENDED_1V1_MAPS, TOURNAMENT_MAPS } from '../game/maps';
import {
  MapBattleSummary,
  aggregateStandings,
  createMapBattleSession,
  formatBattleResultsCsv,
  summarizeSession,
} from '../game/tournamentRunner';
import { BotProfileId, TournamentMapSpec } from '../game/types';

interface AllMapsBattlesViewProps {
  playerCount: 2 | 4;
  turns4p: number;
  botSelections: BotProfileId[];
  onPlayerCountChange: (count: 2 | 4) => void;
  onTurns4pChange: (turns: number) => void;
  onBotChange: (playerIdx: number, botId: BotProfileId) => void;
  onSwapBots2p?: () => void;
  onWatchMap: (mapId: string, swapped?: boolean) => void;
}

type SortKey = 'mapId' | 'winner' | 'turns' | 'p0' | 'p1' | 'p2' | 'p3';
type OutcomeFilter = 'all' | 'ties' | 'p0' | 'p1' | 'p2' | 'p3';
type MapPoolId = 'official' | 'advance' | 'symmetric' | 'asymmetric' | 'extended' | 'all';
type SideMode2p = 'asym_both' | 'all_both' | 'swapped' | 'normal';

interface BattleTask {
  spec: TournamentMapSpec;
  swapped: boolean;
}

const ALL_MAPS_CACHE = new Map<string, MapBattleSummary[]>();

export const AllMapsBattlesView: React.FC<AllMapsBattlesViewProps> = ({
  playerCount,
  turns4p,
  botSelections,
  onPlayerCountChange,
  onTurns4pChange,
  onBotChange,
  onSwapBots2p,
  onWatchMap,
}) => {
  const effectiveMaxTurns = playerCount === 4 ? turns4p : 300;
  const activeBots = useMemo(
    () => Array.from({ length: playerCount }, (_, i) => botSelections[i] ?? 'conquest_heuristic'),
    [playerCount, botSelections]
  );

  const botLabels = useMemo(() => {
    const rec = {} as Record<BotProfileId, string>;
    for (const bp of BOT_PROFILES) rec[bp.id] = bp.label;
    return rec;
  }, []);

  const [turnsDraft, setTurnsDraft] = useState<string>(String(turns4p));
  useEffect(() => {
    setTurnsDraft(String(turns4p));
  }, [turns4p]);

  const [mapPool, setMapPool] = useState<MapPoolId>('official');
  const [sideMode2p, setSideMode2p] = useState<SideMode2p>('asym_both');

  const poolMaps = useMemo<TournamentMapSpec[]>(() => {
    switch (mapPool) {
      case 'advance':
        return ADVANCE_MAPS;
      case 'symmetric':
        return EXTENDED_1V1_MAPS.filter((m) => m.category === 'symmetric');
      case 'asymmetric':
        return EXTENDED_1V1_MAPS.filter((m) => m.category === 'asymmetric');
      case 'extended':
        return EXTENDED_1V1_MAPS;
      case 'all':
        return ALL_MAPS;
      case 'official':
      default:
        return TOURNAMENT_MAPS;
    }
  }, [mapPool]);

  const battleTasks = useMemo<BattleTask[]>(() => {
    const tasks: BattleTask[] = [];
    for (const spec of poolMaps) {
      if (playerCount !== 2 || sideMode2p === 'normal') {
        tasks.push({ spec, swapped: false });
      } else if (sideMode2p === 'swapped') {
        tasks.push({ spec, swapped: true });
      } else if (sideMode2p === 'all_both') {
        tasks.push({ spec, swapped: false }, { spec, swapped: true });
      } else {
        // 'asym_both': run both P0@S0 and P0@S1 on every asymmetric map
        const isAsym = spec.symmetry === 'asymmetric' || spec.category === 'asymmetric';
        tasks.push({ spec, swapped: false });
        if (isAsym) {
          tasks.push({ spec, swapped: true });
        }
      }
    }
    return tasks;
  }, [poolMaps, playerCount, sideMode2p]);

  const effectiveSideMode = playerCount === 2 ? sideMode2p : 'normal';
  const matchupKey = useMemo(
    () => `${mapPool}:${effectiveSideMode}:${playerCount}:${effectiveMaxTurns}:${activeBots.join(',')}`,
    [mapPool, effectiveSideMode, playerCount, effectiveMaxTurns, activeBots]
  );

  const [results, setResults] = useState<MapBattleSummary[]>(() => ALL_MAPS_CACHE.get(matchupKey) ?? []);
  const [isRunning, setIsRunning] = useState<boolean>(
    () => (ALL_MAPS_CACHE.get(matchupKey)?.length ?? 0) < battleTasks.length
  );
  const [runNonce, setRunNonce] = useState<number>(0);
  const [activeProgress, setActiveProgress] = useState<{
    mapIndex: number;
    mapId: string;
    swapped: boolean;
    turn: number;
    totalTurns: number;
  } | null>(null);

  const [searchText, setSearchText] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('mapId');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const configSignature = useMemo(() => `${matchupKey}:${runNonce}`, [matchupKey, runNonce]);

  const pausedRef = useRef(false);
  const resumeStateRef = useRef<{
    signature: string;
    nextMapIdx: number;
    session: MatchSession | null;
    sessionStartMs: number;
    doneResults: MapBattleSummary[];
  } | null>(null);

  useEffect(() => {
    const cached = ALL_MAPS_CACHE.get(matchupKey);
    if (cached && cached.length > 0) {
      setResults(cached);
      const allDone = cached.length >= battleTasks.length;
      setIsRunning(!allDone);
      pausedRef.current = allDone;
      resumeStateRef.current = {
        signature: configSignature,
        nextMapIdx: cached.length,
        session: null,
        sessionStartMs: 0,
        doneResults: cached,
      };
      const nextTask = battleTasks[cached.length] ?? battleTasks[0];
      setActiveProgress(
        allDone
          ? null
          : {
              mapIndex: cached.length,
              mapId: nextTask.spec.id,
              swapped: nextTask.swapped,
              turn: 0,
              totalTurns: effectiveMaxTurns,
            }
      );
    } else {
      setResults([]);
      setIsRunning(true);
      pausedRef.current = false;
      resumeStateRef.current = {
        signature: configSignature,
        nextMapIdx: 0,
        session: null,
        sessionStartMs: 0,
        doneResults: [],
      };
      setActiveProgress({
        mapIndex: 0,
        mapId: battleTasks[0].spec.id,
        swapped: battleTasks[0].swapped,
        turn: 0,
        totalTurns: effectiveMaxTurns,
      });
    }
    if (outcomeFilter !== 'all' && outcomeFilter !== 'ties') {
      const idx = Number(outcomeFilter.slice(1));
      if (idx >= playerCount) setOutcomeFilter('all');
    }
  }, [configSignature, battleTasks]);

  useEffect(() => {
    if (!isRunning) {
      pausedRef.current = true;
      return;
    }
    pausedRef.current = false;
    let cancelled = false;
    let timerId: number | null = null;

    if (!resumeStateRef.current || resumeStateRef.current.signature !== configSignature) {
      resumeStateRef.current = {
        signature: configSignature,
        nextMapIdx: 0,
        session: null,
        sessionStartMs: 0,
        doneResults: [],
      };
    }

    const stepBatch = () => {
      if (cancelled || pausedRef.current) return;
      const state = resumeStateRef.current;
      if (!state) return;

      const sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let completedAny = false;

      while (!cancelled && !pausedRef.current && state.nextMapIdx < battleTasks.length) {
        const task = battleTasks[state.nextMapIdx];
        if (!state.session) {
          state.session = createMapBattleSession(
            task.spec,
            playerCount,
            effectiveMaxTurns,
            activeBots,
            undefined,
            task.swapped
          );
          state.sessionStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        }

        const elapsedSlice = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - sliceStart;
        const remainingBudget = Math.max(2, 12 - elapsedSlice);
        const finished = state.session.advanceWithBudget(16, remainingBudget);

        if (finished) {
          const mapElapsed = Math.max(
            1,
            Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - state.sessionStartMs)
          );
          const summary = summarizeSession(state.session, mapElapsed, task.swapped, task.spec.symmetry);
          state.doneResults = [...state.doneResults, summary];
          state.session = null;
          state.nextMapIdx++;
          completedAny = true;
        }

        const totalElapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - sliceStart;
        if (totalElapsed >= 12) break;
      }

      if (completedAny) {
        if (ALL_MAPS_CACHE.size >= 8 && !ALL_MAPS_CACHE.has(matchupKey)) {
          const firstKey = ALL_MAPS_CACHE.keys().next().value;
          if (firstKey !== undefined) ALL_MAPS_CACHE.delete(firstKey);
        }
        ALL_MAPS_CACHE.set(matchupKey, state.doneResults);
        setResults(state.doneResults);
      }

      if (state.nextMapIdx >= battleTasks.length) {
        setActiveProgress(null);
        setIsRunning(false);
        return;
      }

      const curTask = battleTasks[state.nextMapIdx];
      setActiveProgress({
        mapIndex: state.nextMapIdx,
        mapId: curTask.spec.id,
        swapped: curTask.swapped,
        turn: state.session ? state.session.engine.turn : 0,
        totalTurns: effectiveMaxTurns,
      });

      timerId = window.setTimeout(stepBatch, 8);
    };

    timerId = window.setTimeout(stepBatch, 8);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isRunning, configSignature, matchupKey, playerCount, effectiveMaxTurns, activeBots, battleTasks]);

  const standings = useMemo(
    () => aggregateStandings(results, playerCount, activeBots, botLabels),
    [results, playerCount, activeBots, botLabels]
  );

  const overallLeaderIdx = useMemo(() => {
    if (results.length === 0) return -1;
    let bestIdx = 0;
    for (let i = 1; i < standings.length; i++) {
      if (
        standings[i].wins > standings[bestIdx].wins ||
        (standings[i].wins === standings[bestIdx].wins && standings[i].totalBank > standings[bestIdx].totalBank)
      ) {
        bestIdx = i;
      }
    }
    return bestIdx;
  }, [standings, results.length]);

  const tieCount = useMemo(() => results.filter((r) => r.winner === -1).length, [results]);

  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const filtered = results.filter((r) => {
      if (outcomeFilter === 'ties' && r.winner !== -1) return false;
      if (outcomeFilter.startsWith('p')) {
        const targetIdx = Number(outcomeFilter.slice(1));
        if (r.winner !== targetIdx) return false;
      }
      if (!q) return true;
      const sideLabel = r.swapped ? 'swapped p0@s1 p1@s0' : 'normal p0@s0 p1@s1';
      return (
        r.mapId.toLowerCase().includes(q) ||
        `${r.width}x${r.height}`.includes(q) ||
        String(r.seed).includes(q) ||
        sideLabel.includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      let va: number | string = a.mapId;
      let vb: number | string = b.mapId;
      if (sortKey === 'winner') {
        va = a.winner;
        vb = b.winner;
      } else if (sortKey === 'turns') {
        va = a.turnsPlayed;
        vb = b.turnsPlayed;
      } else if (sortKey === 'p0' || sortKey === 'p1' || sortKey === 'p2' || sortKey === 'p3') {
        const pIdx = Number(sortKey.slice(1));
        va = a.players[pIdx]?.bank ?? -1;
        vb = b.players[pIdx]?.bank ?? -1;
      }
      if (va < vb) return sortAsc ? -1 : 1;
      if (va > vb) return sortAsc ? 1 : -1;
      if (a.mapId !== b.mapId) return a.mapId < b.mapId ? -1 : 1;
      return (a.swapped ? 1 : 0) - (b.swapped ? 1 : 0);
    });
  }, [results, searchText, outcomeFilter, sortKey, sortAsc]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'mapId');
    }
  };

  const commitTurns4p = useCallback(
    (rawValue: string) => {
      const parsed = Math.round(Number(rawValue));
      const clamped = Number.isFinite(parsed) ? Math.min(2000, Math.max(20, parsed)) : turns4p;
      setTurnsDraft(String(clamped));
      if (clamped !== turns4p) onTurns4pChange(clamped);
    },
    [turns4p, onTurns4pChange]
  );

  const handleRunOrStop = () => {
    if (isRunning) {
      setIsRunning(false);
      return;
    }
    if (results.length >= battleTasks.length) {
      ALL_MAPS_CACHE.delete(matchupKey);
      setRunNonce((n) => n + 1);
    } else {
      setIsRunning(true);
    }
  };

  const handleRerunAll = () => {
    ALL_MAPS_CACHE.delete(matchupKey);
    setRunNonce((n) => n + 1);
  };

  const handleExportCsv = () => {
    if (results.length === 0) return;
    const csv = formatBattleResultsCsv(results);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `code-conquest-${playerCount}p-all-maps.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const sortHeader = (label: string, key: SortKey, align: 'left' | 'right' = 'right') => (
    <button
      type="button"
      onClick={() => handleSort(key)}
      className={`inline-flex items-center gap-1 font-semibold text-xs text-slate-400 hover:text-slate-100 whitespace-nowrap shrink-0 transition-colors ${
        align === 'right' ? 'justify-end w-full' : ''
      }`}
    >
      <span>{label}</span>
      <ArrowUpDown className="w-3 h-3 text-slate-500" />
    </button>
  );

  const totalMaps = poolMaps.length;
  const totalBattles = battleTasks.length;
  const hasSwappedRuns = results.some((r) => Boolean(r.swapped));
  const pctDone = activeProgress
    ? Math.min(
        100,
        Math.round(
          ((activeProgress.mapIndex + activeProgress.turn / Math.max(1, activeProgress.totalTurns)) / totalBattles) * 100
        )
      )
    : results.length === totalBattles
      ? 100
      : Math.round((results.length / totalBattles) * 100);

  return (
    <div className="max-w-[1440px] mx-auto w-full px-4 sm:px-6 py-5 space-y-4">
      {/* Matchup Setup & Batch Runner Bar */}
      <section className="bg-[#111622] border border-[#1e2738] rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-lg font-display font-semibold text-slate-100">
              All-Map Battle Results ({totalMaps} Maps{totalBattles !== totalMaps ? ` · ${totalBattles} Battles` : ''})
            </h2>
            <p className="text-sm text-slate-400">
              Simulate one lineup across official, advance floating-portal, symmetric 1v1, asymmetric 1v1, or all {ALL_MAPS.length} arenas—with automatic P0↔P1 spawn swapping on asymmetric maps.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              aria-label="Map pool"
              value={mapPool}
              onChange={(e) => setMapPool(e.target.value as MapPoolId)}
              className="px-2.5 py-1.5 text-xs font-medium bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
            >
              <option value="official">Official 20 (m01–m20)</option>
              <option value="advance">Advance Maps — Floating Portals ({ADVANCE_MAPS.length})</option>
              <option value="symmetric">Symmetric 1v1 (98)</option>
              <option value="asymmetric">Asymmetric 1v1 (30)</option>
              <option value="extended">All Extended 1v1 (128)</option>
              <option value="all">All Maps ({ALL_MAPS.length})</option>
            </select>

            {playerCount === 2 && (
              <select
                aria-label="2P side mode"
                value={sideMode2p}
                onChange={(e) => setSideMode2p(e.target.value as SideMode2p)}
                className="px-2.5 py-1.5 text-xs font-medium bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
              >
                <option value="asym_both">Asym: Both Sides (P0↔P1)</option>
                <option value="all_both">All Maps: Both Sides (P0↔P1)</option>
                <option value="swapped">Swapped Only (P0@S1 / P1@S0)</option>
                <option value="normal">Normal Only (P0@S0 / P1@S1)</option>
              </select>
            )}

            <div className="inline-flex rounded-lg border border-[#263248] bg-[#0b0f17] p-0.5">
              {([2, 4] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => onPlayerCountChange(cnt)}
                  className={`px-3 py-1 text-xs font-mono font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                    playerCount === cnt
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>

            {playerCount === 4 && (
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-slate-400 whitespace-nowrap">Turns:</span>
                <div className="inline-flex rounded-lg border border-[#263248] bg-[#0b0f17] p-0.5">
                  {([200, 300, 500, 800] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTurnsDraft(String(t));
                        onTurns4pChange(t);
                      }}
                      className={`px-2 py-1 text-xs font-mono rounded-md whitespace-nowrap transition-colors ${
                        turns4p === t
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={20}
                  max={2000}
                  step={50}
                  value={turnsDraft}
                  onChange={(e) => setTurnsDraft(e.target.value)}
                  onBlur={() => commitTurns4p(turnsDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitTurns4p(turnsDraft);
                  }}
                  aria-label="All battles 4P max turns"
                  className="w-20 px-2 py-1 text-right text-xs font-mono bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-md focus:outline-none focus:border-sky-500 tabular-nums"
                />
              </div>
            )}

            <button
              type="button"
              onClick={handleRunOrStop}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                isRunning
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {isRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>
                {isRunning
                  ? 'Stop Run'
                  : results.length >= totalBattles
                    ? `Re-run All ${totalBattles}`
                    : results.length > 0
                      ? 'Resume Run'
                      : `Run ${totalBattles} Battles`}
              </span>
            </button>

            {results.length > 0 && !isRunning && results.length < totalBattles && (
              <button
                type="button"
                onClick={handleRerunAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#263248] bg-[#161e2e] text-slate-200 hover:bg-[#1c263b] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restart</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={results.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#263248] bg-[#161e2e] text-slate-200 hover:bg-[#1c263b] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Bot Lineup Selectors */}
        <div className="pt-3 border-t border-[#1e2738] space-y-2.5">
          {playerCount === 2 && onSwapBots2p && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                {sideMode2p === 'asym_both'
                  ? 'Asymmetric maps automatically run both P0@S0 vs P1@S1 and P0@S1 vs P1@S0.'
                  : sideMode2p === 'all_both'
                    ? 'Every map runs twice: Normal (P0@S0 vs P1@S1) and Swapped (P0@S1 vs P1@S0).'
                    : sideMode2p === 'swapped'
                      ? 'Swapped mode: Player 0 spawns at Vault 1 and Player 1 spawns at Vault 0.'
                      : 'Normal mode: Player 0 spawns at Vault 0 and Player 1 spawns at Vault 1.'}
              </span>
              <button
                type="button"
                onClick={onSwapBots2p}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:border-sky-500 hover:text-sky-300 whitespace-nowrap shrink-0 transition-colors"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Swap P0 ↔ P1</span>
              </button>
            </div>
          )}
          <div
            className={`grid gap-3 ${
              playerCount === 4 ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2'
            }`}
          >
            {activeBots.map((botId, idx) => (
              <div key={idx}>
                <label
                  htmlFor={`all-maps-bot-p${idx}`}
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                    style={{ backgroundColor: TEAM_COLORS[idx].fill }}
                  />
                  <span>Player {idx}</span>
                </label>
                <select
                  id={`all-maps-bot-p${idx}`}
                  value={botId}
                  onChange={(e) => onBotChange(idx, e.target.value as BotProfileId)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-md focus:outline-none focus:border-sky-500"
                >
                  {BOT_PROFILES.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      {bp.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>

        {/* Progress Strip */}
        <div className="pt-2 border-t border-[#1e2738] space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-400">
            <span>
              {isRunning && activeProgress
                ? `Simulating ${activeProgress.mapId}${activeProgress.swapped ? ' [P0@S1]' : ''} (${activeProgress.mapIndex + 1} of ${totalBattles}) · Turn ${activeProgress.turn} / ${activeProgress.totalTurns}`
                : results.length === totalBattles
                  ? `Completed ${totalBattles} / ${totalBattles} battles (${totalMaps} maps) · ${effectiveMaxTurns} max turns · ${tieCount} ties`
                  : `Paused at ${results.length} / ${totalBattles} battles`}
            </span>
            <span className="text-slate-100 font-semibold">{pctDone}%</span>
          </div>
          <div className="w-full h-1.5 bg-[#0b0f17] rounded-full overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-transform duration-150 origin-left"
              style={{ transform: `scaleX(${pctDone / 100})` }}
            />
          </div>
        </div>
      </section>

      {/* Aggregate Standings Across Completed Maps */}
      <section
        className={`grid gap-3 ${
          playerCount === 4 ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2'
        }`}
      >
        {standings.map((st) => {
          const tc = TEAM_COLORS[st.playerIndex % TEAM_COLORS.length];
          const isLeader = overallLeaderIdx === st.playerIndex && st.mapsCompleted > 0;
          return (
            <div
              key={st.playerIndex}
              className="bg-[#111622] border border-[#1e2738] rounded-xl p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: tc.fill }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-mono text-slate-400">Player {st.playerIndex}</div>
                    <div className="text-sm font-semibold text-slate-100 truncate">{st.label}</div>
                  </div>
                </div>
                {isLeader && (
                  <span className="text-xs font-semibold text-emerald-400 whitespace-nowrap shrink-0">
                    Leading
                  </span>
                )}
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xl font-mono font-bold text-slate-100 tabular-nums">
                  {st.wins} <span className="text-xs font-sans font-medium text-slate-400">wins</span>
                </div>
                <div className="text-xs font-mono text-slate-400 tabular-nums">
                  {st.winRatePct.toFixed(1)}% · {st.ties}T / {st.losses}L
                </div>
              </div>

              <div className="pt-2 border-t border-[#1e2738] grid grid-cols-2 gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-400">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Avg Bank</span>
                  <span className="text-slate-200 font-medium">{st.avgBank.toLocaleString()}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Avg Rank</span>
                  <span className="text-slate-200 font-medium">
                    {st.mapsCompleted > 0 ? `#${st.avgRank.toFixed(2)}` : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Total Bank</span>
                  <span className="text-slate-300">{st.totalBank.toLocaleString()}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Kills / Elim</span>
                  <span className="text-slate-300">
                    {st.totalKills} / {st.wipeoutsSuffered}
                  </span>
                </div>
                {playerCount === 2 && ((st.runsAsS0 ?? 0) > 0 && (st.runsAsS1 ?? 0) > 0) && (
                  <div className="col-span-2 pt-1 mt-1 border-t border-[#182030] flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Spawn Split</span>
                    <span className="text-slate-300">
                      S0: {st.winsAsS0 ?? 0}/{st.runsAsS0 ?? 0}W · S1: {st.winsAsS1 ?? 0}/{st.runsAsS1 ?? 0}W
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {/* Per-Map Results Table */}
      <section className="bg-[#111622] border border-[#1e2738] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1e2738] bg-[#151c2a] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-baseline gap-2.5">
            <h3 className="text-sm font-semibold text-slate-100">Per-Map Results</h3>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {filteredRows.length} of {results.length} battles shown
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#263248] bg-[#0b0f17] p-0.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  ...Array.from({ length: playerCount }, (_, i) => ({
                    id: `p${i}` as OutcomeFilter,
                    label: `P${i} Won`,
                  })),
                  { id: 'ties', label: 'Ties' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOutcomeFilter(opt.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                    outcomeFilter === opt.id
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter map ID, size, or seed..."
              aria-label="Filter battle results by map"
              className="w-52 px-2.5 py-1 text-xs bg-[#0b0f17] text-slate-100 placeholder:text-slate-500 border border-[#263248] rounded-md focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-[#131926] border-b border-[#1e2738]">
                <th className="py-2.5 px-3 text-left">{sortHeader('Map', 'mapId', 'left')}</th>
                <th className="py-2.5 px-3 text-left">{sortHeader('Winner', 'winner', 'left')}</th>
                <th className="py-2.5 px-3 text-right">{sortHeader('Turns', 'turns')}</th>
                {activeBots.map((_, idx) => (
                  <th key={idx} className="py-2.5 px-3 text-right">
                    {sortHeader(`P${idx} Bank`, `p${idx}` as SortKey)}
                  </th>
                ))}
                <th className="py-2.5 px-3 text-right font-semibold text-xs text-slate-400 whitespace-nowrap">
                  Arena
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a2232]">
              {filteredRows.map((row) => {
                const winnerPlayer = row.winner >= 0 ? row.players[row.winner] : null;
                const winnerColor = row.winner >= 0 ? TEAM_COLORS[row.winner % TEAM_COLORS.length].fill : null;
                const hadElim = row.players.some((pl) => pl.eliminated);
                const rowKey = `${row.mapId}:${row.swapped ? 'swap' : 'norm'}`;
                const showSideTag = hasSwappedRuns || row.symmetry === 'asymmetric';

                return (
                  <tr key={rowKey} className="hover:bg-[#161e2e] transition-colors">
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="font-mono font-semibold text-slate-100">{row.mapId}</span>
                      {showSideTag && (
                        <span
                          className={`ml-2 text-[11px] font-mono ${
                            row.swapped ? 'text-amber-400' : 'text-sky-400'
                          }`}
                          title={
                            row.swapped
                              ? 'Swapped sides: Player 0 spawned at Vault 1, Player 1 spawned at Vault 0'
                              : 'Normal sides: Player 0 spawned at Vault 0, Player 1 spawned at Vault 1'
                          }
                        >
                          {row.swapped ? 'P0@S1' : 'P0@S0'}
                        </span>
                      )}
                      <span className="ml-2 text-xs font-mono text-slate-400 tabular-nums">
                        {row.width}×{row.height}
                      </span>
                    </td>

                    <td className="py-2 px-3 whitespace-nowrap">
                      {winnerPlayer && winnerColor ? (
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                            style={{ backgroundColor: winnerColor }}
                          />
                          <span className="text-xs font-medium text-slate-200">
                            P{row.winner} · {botLabels[winnerPlayer.botId] ?? winnerPlayer.botId}
                          </span>
                          {hadElim && row.turnsPlayed < row.maxTurns && (
                            <span className="text-xs font-mono text-emerald-400">Wipeout</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs font-mono text-slate-400">Tie</span>
                      )}
                    </td>

                    <td className="py-2 px-3 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {row.turnsPlayed}
                      {row.turnsPlayed < row.maxTurns ? ` / ${row.maxTurns}` : ''}
                    </td>

                    {row.players.map((pl) => {
                      const isWin = row.winner === pl.index;
                      const spawnTag =
                        playerCount === 2 && hasSwappedRuns ? `S${pl.spawnSlot ?? pl.index} · ` : '';
                      return (
                        <td
                          key={pl.index}
                          className="py-2 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap"
                        >
                          <div className={isWin ? 'font-bold text-slate-100' : 'text-slate-300'}>
                            {pl.bank.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {pl.eliminated ? (
                              <span className="text-rose-400">
                                {spawnTag}Elim T{pl.elimTurn}
                              </span>
                            ) : (
                              <span>
                                {spawnTag}#{pl.rank} · {pl.kills}K
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}

                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onWatchMap(row.mapId, Boolean(row.swapped))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:border-sky-500 hover:text-sky-300 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Watch</span>
                      </button>
                    </td>
                  </tr>
                );
              })}

              {results.length === 0 && (
                <tr>
                  <td
                    colSpan={playerCount + 4}
                    className="py-10 text-center text-sm text-slate-400"
                  >
                    {isRunning
                      ? `Running first battle (${activeProgress?.mapId ?? battleTasks[0].spec.id}) — results will stream in row by row...`
                      : `Click "Run ${totalBattles} Battles" to simulate this lineup.`}
                  </td>
                </tr>
              )}

              {results.length > 0 && filteredRows.length === 0 && (
                <tr>
                  <td
                    colSpan={playerCount + 4}
                    className="py-8 text-center text-sm text-slate-400 space-y-2"
                  >
                    <div>No map battles match the current filter.</div>
                    <button
                      type="button"
                      onClick={() => {
                        setOutcomeFilter('all');
                        setSearchText('');
                      }}
                      className="px-3 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:bg-[#1c263b]"
                    >
                      Clear filters
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
