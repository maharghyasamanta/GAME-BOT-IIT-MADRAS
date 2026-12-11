import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  Grid3X3,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trophy,
} from 'lucide-react';
import { AllMapsBattlesView } from './components/AllMapsBattlesView';
import { ArenaCanvas, buildTileInspection, MapLayerOptions, TEAM_COLORS } from './components/ArenaCanvas';
import { PythonBotView } from './components/PythonBotView';
import { ScoreTrajectory } from './components/ScoreTrajectory';
import { TournamentMapsView } from './components/TournamentMapsView';
import { BOT_PROFILES, createBotController } from './game/bots';
import { MatchSession } from './game/engine';
import {
  ADVANCE_MAPS,
  ALL_MAPS,
  ARCHETYPE_LABELS,
  EXTENDED_1V1_MAPS,
  SYMMETRY_LABELS,
  TOURNAMENT_MAPS,
  buildConfigForSpec,
} from './game/maps';
import { BotProfileId, MatchReplay, TurnEvent, UPGRADE_NAMES } from './game/types';

type WorkspaceTab = 'arena' | 'maps' | 'all_battles' | 'bot';

const UPGRADE_ABBR: Record<string, string> = {
  CARGO: 'C',
  DRILL: 'D',
  ARMOR: 'A',
  WEAPON: 'W',
  SENSOR: 'S',
};

function formatEvent(ev: TurnEvent): { label: string; detail: string; tone: string } {
  switch (ev.type) {
    case 'dep':
      return { label: 'DEPOSIT', detail: `P${ev.owner} R#${ev.roverId} banked +${ev.amount}`, tone: 'text-emerald-400' };
    case 'atk':
      return { label: 'ATTACK', detail: `P${ev.owner} R#${ev.roverId} hit R#${ev.targetId}`, tone: 'text-rose-400' };
    case 'die':
      return { label: 'DESTROYED', detail: `R#${ev.roverId} lost (${ev.cause})`, tone: 'text-rose-400' };
    case 'haz':
      return { label: 'MINE', detail: `R#${ev.roverId} detonated mine at (${ev.x}, ${ev.y})`, tone: 'text-amber-400' };
    case 'up':
      return { label: 'UPGRADE', detail: `P${ev.player} ${ev.upgrade} Lv.${ev.level}`, tone: 'text-sky-400' };
    case 'spawn':
      return { label: 'SPAWN', detail: `P${ev.owner} built ${ev.cls} R#${ev.roverId}`, tone: 'text-slate-300' };
    case 'warp':
      return { label: 'PORTAL', detail: `R#${ev.roverId} warped`, tone: 'text-purple-400' };
    case 'raid':
      return { label: 'RAID', detail: `R#${ev.roverId} stole ${ev.amount} from P${ev.fromPlayer}`, tone: 'text-amber-400' };
    case 'scan':
      return { label: 'SCAN', detail: `P${ev.player} R#${ev.roverId} scanned mines`, tone: 'text-sky-400' };
    case 'xfer':
      return { label: 'TRANSFER', detail: `R#${ev.roverId} -> R#${ev.targetId} (${ev.amount})`, tone: 'text-slate-300' };
    case 'turret':
      return { label: 'TURRET', detail: `Vault P${ev.vaultOwner} shot R#${ev.roverId}`, tone: 'text-rose-400' };
    case 'pick':
      return { label: 'PICKUP', detail: `R#${ev.roverId} collected +${ev.amount} coins`, tone: 'text-amber-300' };
    case 'elim':
      return { label: 'ELIMINATED', detail: `P${ev.player} (${ev.reason})`, tone: 'text-rose-400' };
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('arena');

  // Match setup state
  const [selectedMapId, setSelectedMapId] = useState<string>('m01');
  const [useCustomSeed, setUseCustomSeed] = useState(false);
  const [customSeed, setCustomSeed] = useState<number>(11);
  const [playerCount, setPlayerCount] = useState<2 | 4>(2);
  const [turns4p, setTurns4p] = useState<number>(300);
  const [turns4pInput, setTurns4pInput] = useState<string>('300');
  const [botSelections, setBotSelections] = useState<BotProfileId[]>([
    'legend_3',
    'conquest_heuristic',
    'starter_python_plus',
    'starter_cpp',
  ]);
  const [arenaSwapped2p, setArenaSwapped2p] = useState(false);
  const [runNonce, setRunNonce] = useState(0);

  // Simulation & replay state
  const sessionRef = useRef<MatchSession | null>(null);
  const [replay, setReplay] = useState<MatchReplay>(() => {
    const spec = ALL_MAPS[0];
    const cfg = buildConfigForSpec(spec);
    const session = new MatchSession(spec.id, cfg, spec.seed, [
      createBotController('legend_3'),
      createBotController('conquest_heuristic'),
    ]);
    sessionRef.current = session;
    return session.toReplay();
  });
  const [simProgress, setSimProgress] = useState<{ computed: number; total: number; done: boolean }>({
    computed: 0,
    total: 300,
    done: false,
  });

  // Playback & UI inspection state
  const [turnIdx, setTurnIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 4 | 10>(4);
  const [hoverCoords, setHoverCoords] = useState<[number, number] | null>(null);
  const [selectedCoords, setSelectedCoords] = useState<[number, number] | null>(null);
  const [layers, setLayers] = useState<MapLayerOptions>({
    perspective: -1,
    showOre: true,
    showMines: true,
    showOil: true,
    showPortals: true,
    showGrid: true,
  });

  const activeMapSpec = useMemo(
    () => ALL_MAPS.find((m) => m.id === selectedMapId) ?? ALL_MAPS[0],
    [selectedMapId]
  );

  const symmetric1v1Maps = useMemo(
    () => EXTENDED_1V1_MAPS.filter((m) => m.category === 'symmetric'),
    []
  );
  const asymmetric1v1Maps = useMemo(
    () => EXTENDED_1V1_MAPS.filter((m) => m.category === 'asymmetric'),
    []
  );

  const effectiveSeed = useCustomSeed ? customSeed : activeMapSpec.seed;
  const effectiveMaxTurns = playerCount === 4 ? turns4p : 300;
  const effectivePerspective = layers.perspective >= playerCount ? -1 : layers.perspective;
  const effectiveLayers = useMemo(
    () =>
      effectivePerspective === layers.perspective
        ? layers
        : { ...layers, perspective: effectivePerspective },
    [layers, effectivePerspective]
  );
  const [sessionToken, setSessionToken] = useState(0);

  // Initialize a fresh Arena simulation session whenever setup changes
  useEffect(() => {
    const cfg = buildConfigForSpec(activeMapSpec, {
      max_turns: effectiveMaxTurns,
    });
    const effectiveSwap = playerCount === 2 && arenaSwapped2p;
    const bots = Array.from({ length: playerCount }, (_, i) => {
      const idx = effectiveSwap ? 1 - i : i;
      return createBotController(botSelections[idx] ?? 'conquest_heuristic');
    });
    const session = new MatchSession(activeMapSpec.id, cfg, effectiveSeed, bots);
    sessionRef.current = session;

    setTurnIdx(0);
    setIsPlaying(false);
    setHoverCoords(null);
    setSelectedCoords(null);
    setReplay(session.toReplay());
    setSimProgress({ computed: 0, total: cfg.max_turns, done: false });
    setSessionToken((n) => n + 1);
  }, [activeMapSpec, effectiveSeed, playerCount, effectiveMaxTurns, botSelections, arenaSwapped2p, runNonce]);

  // Incrementally advance the Arena session in ~12ms slices while Arena tab is active
  useEffect(() => {
    if (activeTab !== 'arena') return;
    const session = sessionRef.current;
    if (!session || session.isFinished) return;

    let cancelled = false;
    let timerId: number | null = null;

    const pump = () => {
      if (cancelled) return;
      const done = session.advanceWithBudget(12, 12);
      setReplay(session.toReplay());
      setSimProgress({
        computed: session.engine.turn,
        total: session.cfg.max_turns,
        done,
      });
      if (!done) {
        timerId = window.setTimeout(pump, 16);
      }
    };

    timerId = window.setTimeout(pump, 16);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeTab, sessionToken]);

  const maxComputedIdx = Math.max(0, replay.turns.length - 1);
  const clampedTurnIdx = Math.min(turnIdx, maxComputedIdx);
  const currentSnapshot = replay.turns[clampedTurnIdx] ?? replay.turns[0];
  const prevSnapshot = clampedTurnIdx > 0 ? replay.turns[clampedTurnIdx - 1] : null;

  const turnIdxRef = useRef(clampedTurnIdx);
  const maxComputedRef = useRef(maxComputedIdx);
  const simDoneRef = useRef(simProgress.done);
  turnIdxRef.current = clampedTurnIdx;
  maxComputedRef.current = maxComputedIdx;
  simDoneRef.current = simProgress.done;

  // Playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const intervalMs = speed === 1 ? 220 : speed === 4 ? 70 : 28;
    const id = window.setInterval(() => {
      const cur = turnIdxRef.current;
      const maxAvailable = maxComputedRef.current;
      if (cur < maxAvailable) {
        setTurnIdx(cur + 1);
      } else if (simDoneRef.current) {
        setIsPlaying(false);
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isPlaying, speed]);

  // Keyboard shortcuts for playback in Arena view (Space to toggle play, Left/Right to step turns)
  useEffect(() => {
    if (activeTab !== 'arena') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!isPlaying && turnIdxRef.current >= maxComputedRef.current && simDoneRef.current) {
          setTurnIdx(0);
        }
        setIsPlaying((p) => !p);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setTurnIdx((t) => Math.max(0, t - 1));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setTurnIdx((t) => Math.min(maxComputedRef.current, t + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, isPlaying]);

  const inspectedTile = useMemo(() => {
    const active = hoverCoords ?? selectedCoords;
    if (!active) return null;
    return buildTileInspection(replay.initialMap, currentSnapshot, effectivePerspective, active[0], active[1]);
  }, [hoverCoords, selectedCoords, replay.initialMap, currentSnapshot, effectivePerspective]);

  const handleSelectMapFromTable = useCallback((mapId: string, swapped = false) => {
    const spec = ALL_MAPS.find((m) => m.id === mapId);
    setSelectedMapId(mapId);
    setArenaSwapped2p(Boolean(swapped));
    setUseCustomSeed(false);
    if (spec) setCustomSeed(spec.seed);
    setActiveTab('arena');
  }, []);

  const handleRerun = () => {
    if (activeTab !== 'arena') {
      setActiveTab('arena');
    }
    setRunNonce((n) => n + 1);
  };

  const handleBotChange = useCallback((playerIdx: number, botId: BotProfileId) => {
    setBotSelections((prev) => {
      const next = [...prev];
      next[playerIdx] = botId;
      return next;
    });
  }, []);

  const handleSwapBots2p = useCallback(() => {
    setBotSelections((prev) => {
      const next = [...prev];
      const tmp = next[0];
      next[0] = next[1];
      next[1] = tmp;
      return next;
    });
  }, []);

  const handlePlayerCountChange = useCallback((cnt: 2 | 4) => {
    setPlayerCount(cnt);
    if (cnt === 4) setArenaSwapped2p(false);
    setLayers((prev) => (prev.perspective >= cnt ? { ...prev, perspective: -1 } : prev));
  }, []);

  const handleTurns4pChange = useCallback((nextTurns: number) => {
    const clamped = Math.min(2000, Math.max(20, Math.round(nextTurns)));
    setTurns4p(clamped);
    setTurns4pInput(String(clamped));
  }, []);

  const playerNames = replay.finalPlayers.map((p) => p.name);

  return (
    <div className="min-h-screen flex flex-col bg-[#090d14] text-slate-100">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-[#0d121d] border-b border-[#1e2738] px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sm:gap-8 shrink-0">
        {/* Zone 1: Single wordmark */}
        <a
          href="#arena"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('arena');
          }}
          className="font-display font-bold text-base sm:text-lg tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          Code Conquest Studio
        </a>

        {/* Zone 2: 4 concise single-line text navigation links */}
        <nav
          className="flex items-center gap-4 sm:gap-6 overflow-x-auto text-sm font-medium"
          aria-label="Workspace sections"
        >
          {(
            [
              { id: 'arena', label: 'Arena' },
              { id: 'maps', label: `Maps (${ALL_MAPS.length})` },
              { id: 'all_battles', label: 'All Battles' },
              { id: 'bot', label: 'Python Bot' },
            ] as const
          ).map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  isActive
                    ? 'border-sky-400 text-slate-100 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleRerun}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Match</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {activeTab === 'maps' && (
        <TournamentMapsView
          activeMapId={selectedMapId}
          onSelectMap={handleSelectMapFromTable}
        />
      )}

      {activeTab === 'all_battles' && (
        <AllMapsBattlesView
          playerCount={playerCount}
          turns4p={turns4p}
          botSelections={botSelections}
          onPlayerCountChange={handlePlayerCountChange}
          onTurns4pChange={handleTurns4pChange}
          onBotChange={handleBotChange}
          onSwapBots2p={handleSwapBots2p}
          onWatchMap={handleSelectMapFromTable}
        />
      )}

      {activeTab === 'bot' && <PythonBotView />}

      {activeTab === 'arena' && (
        <main className="flex-1 max-w-[1520px] w-full mx-auto px-3 sm:px-5 py-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
          {/* Left Configuration & Layers Rail */}
          <aside className="order-3 lg:order-1 lg:col-span-3 xl:col-span-2 bg-[#111622] border border-[#1e2738] rounded-xl p-3.5 space-y-3.5">
            <div>
              <label
                htmlFor="map-select"
                className="block text-xs font-semibold text-slate-300 tracking-wide mb-1.5"
              >
                Arena Map ({ALL_MAPS.length})
              </label>
              <select
                id="map-select"
                value={selectedMapId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedMapId(id);
                  setUseCustomSeed(false);
                  const found = ALL_MAPS.find((m) => m.id === id);
                  if (found) setCustomSeed(found.seed);
                }}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
              >
                <optgroup label={`Official Tournament (${TOURNAMENT_MAPS.length})`}>
                  {TOURNAMENT_MAPS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} ({m.width}×{m.height}, s{m.seed})
                    </option>
                  ))}
                </optgroup>
                <optgroup label={`Advance Maps — Floating Portals (${ADVANCE_MAPS.length})`}>
                  {ADVANCE_MAPS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.name} ({m.width}×{m.height})
                    </option>
                  ))}
                </optgroup>
                <optgroup label={`Symmetric 1v1 (${symmetric1v1Maps.length})`}>
                  {symmetric1v1Maps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.name} ({m.width}×{m.height})
                    </option>
                  ))}
                </optgroup>
                <optgroup label={`Asymmetric 1v1 (${asymmetric1v1Maps.length})`}>
                  {asymmetric1v1Maps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.name} ({m.width}×{m.height})
                    </option>
                  ))}
                </optgroup>
              </select>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono">
                <span
                  className={
                    activeMapSpec.category === 'advance'
                      ? 'text-purple-300 font-semibold truncate'
                      : 'text-slate-300 truncate'
                  }
                >
                  {activeMapSpec.category === 'advance' ? 'Advance · ' : ''}
                  {ARCHETYPE_LABELS[activeMapSpec.archetype ?? 'tournament']}
                </span>
                <span
                  className={
                    activeMapSpec.symmetry === 'asymmetric' ? 'text-amber-400' : 'text-sky-400'
                  }
                >
                  {SYMMETRY_LABELS[activeMapSpec.symmetry ?? 'rotational']}
                </span>
              </div>

              <div className="mt-2.5 pt-2.5 border-t border-[#1a2232] grid grid-cols-2 gap-y-2 gap-x-3 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500">Ore</div>
                  <div className="font-semibold text-amber-400">{replay.initialMap.totalOre.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Rock</div>
                  <div className="font-semibold text-slate-200">{replay.initialMap.rockPct}%</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Mines</div>
                  <div className="font-semibold text-rose-400">{replay.initialMap.mineCount}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Oil</div>
                  <div className="font-semibold text-emerald-400">{replay.initialMap.oilCount}</div>
                </div>
              </div>
            </div>

            <div className="border-t border-[#1e2738] pt-3.5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-300 tracking-wide">
                  Players
                </span>
                <div className="inline-flex rounded-lg border border-[#263248] bg-[#0b0f17] p-0.5">
                  {([2, 4] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => handlePlayerCountChange(cnt)}
                      className={`px-2.5 py-0.5 text-xs font-mono font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                        playerCount === cnt
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {cnt}P
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 mt-2">
                {Array.from({ length: playerCount }).map((_, idx) => {
                  const spawnVault = playerCount === 2 && arenaSwapped2p ? 1 - idx : idx;
                  return (
                    <div key={idx}>
                      <label
                        htmlFor={`bot-p${idx}`}
                        className="flex items-center justify-between gap-1.5 text-xs font-medium text-slate-300 mb-1"
                      >
                        <span className="flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                            style={{ backgroundColor: TEAM_COLORS[spawnVault].fill }}
                          />
                          <span>Player {idx}</span>
                        </span>
                        {playerCount === 2 && arenaSwapped2p && (
                          <span className="text-[10px] font-mono text-amber-400">
                            Vault {spawnVault}
                          </span>
                        )}
                      </label>
                      <select
                        id={`bot-p${idx}`}
                        value={botSelections[idx]}
                        onChange={(e) => handleBotChange(idx, e.target.value as BotProfileId)}
                        className="w-full px-2 py-1.5 text-xs bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
                      >
                        {BOT_PROFILES.map((bp) => (
                          <option key={bp.id} value={bp.id}>
                            {bp.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}

                {playerCount === 2 && (
                  <button
                    type="button"
                    onClick={() => setArenaSwapped2p((s) => !s)}
                    className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap transition-colors ${
                      arenaSwapped2p
                        ? 'border-amber-500/60 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                        : 'border-[#263248] bg-[#0b0f17] text-slate-300 hover:border-sky-500 hover:text-sky-300'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>{arenaSwapped2p ? 'Swapped (P0@S1 / P1@S0)' : 'Swap P0 ↔ P1 Spawns'}</span>
                  </button>
                )}
              </div>

              {playerCount === 4 && (
                <div className="mt-3 pt-3 border-t border-[#1a2232]">
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="turns-4p-input"
                      className="text-xs font-medium text-slate-300"
                    >
                      Turns (4P)
                    </label>
                    <input
                      id="turns-4p-input"
                      type="number"
                      min={20}
                      max={2000}
                      step={50}
                      value={turns4pInput}
                      onChange={(e) => setTurns4pInput(e.target.value)}
                      onBlur={() => {
                        const parsed = Math.round(Number(turns4pInput));
                        const clamped = Number.isFinite(parsed) ? Math.min(2000, Math.max(20, parsed)) : turns4p;
                        setTurns4p(clamped);
                        setTurns4pInput(String(clamped));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const parsed = Math.round(Number(turns4pInput));
                          const clamped = Number.isFinite(parsed) ? Math.min(2000, Math.max(20, parsed)) : turns4p;
                          setTurns4p(clamped);
                          setTurns4pInput(String(clamped));
                        }
                      }}
                      aria-label="4P max turns"
                      className="w-20 px-2 py-0.5 text-right text-xs font-mono bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-md focus:outline-none focus:border-sky-500 tabular-nums"
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {([200, 300, 500, 800] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setTurns4p(t);
                          setTurns4pInput(String(t));
                        }}
                        className={`py-1 text-[11px] font-mono rounded-md border whitespace-nowrap transition-colors ${
                          turns4p === t
                            ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                            : 'bg-[#0b0f17] text-slate-400 border-[#263248] hover:text-slate-200'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-[#1e2738] pt-3.5">
              <label className="flex items-center justify-between text-xs font-medium text-slate-300 mb-1.5 cursor-pointer">
                <span>Custom Seed</span>
                <input
                  type="checkbox"
                  checked={useCustomSeed}
                  onChange={(e) => setUseCustomSeed(e.target.checked)}
                  className="rounded border-[#263248] bg-[#0b0f17] text-sky-500 focus:ring-sky-500"
                />
              </label>
              {useCustomSeed && (
                <input
                  type="number"
                  min={1}
                  max={999999}
                  value={customSeed}
                  onChange={(e) => setCustomSeed(Math.max(1, Number(e.target.value) || 1))}
                  aria-label="Custom map seed"
                  className="w-full px-2.5 py-1 text-xs font-mono bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
                />
              )}
            </div>

            <div className="border-t border-[#1e2738] pt-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 tracking-wide mb-2">
                <Eye className="w-3.5 h-3.5 text-slate-400" />
                <span>Perspective</span>
              </div>
              <select
                aria-label="Fog of war perspective"
                value={effectivePerspective}
                onChange={(e) => setLayers((prev) => ({ ...prev, perspective: Number(e.target.value) }))}
                className="w-full px-2 py-1.5 text-xs bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
              >
                <option value={-1}>Omniscient (Full Map)</option>
                {Array.from({ length: playerCount }).map((_, idx) => (
                  <option key={idx} value={idx}>
                    Player {idx} Fog of War
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 tracking-wide mt-3.5 mb-2">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span>Map Layers</span>
              </div>
              <div className="space-y-1.5 text-xs text-slate-300">
                {(
                  [
                    ['showOre', 'Ore Crystals'],
                    ['showMines', 'Hazard Mines'],
                    ['showOil', 'Oil Slicks'],
                    ['showPortals', 'Warp Portals'],
                    ['showGrid', 'Tactical Grid'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between cursor-pointer select-none">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={layers[key]}
                      onChange={(e) =>
                        setLayers((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="rounded border-[#263248] bg-[#0b0f17] text-sky-500 focus:ring-sky-500"
                    />
                  </label>
                ))}
              </div>
            </div>
          </aside>

          {/* Center Interactive Arena Stage */}
          <section className="order-1 lg:order-2 lg:col-span-6 xl:col-span-7 space-y-2.5 min-w-0">
            {/* Arena Status Strip */}
            <div className="bg-[#111622] border border-[#1e2738] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="font-mono font-semibold text-slate-100">
                  {replay.mapId} · {replay.width}×{replay.height} · Seed {replay.seed}
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="font-mono text-slate-300 tabular-nums">
                  Turn <strong className="text-slate-100">{currentSnapshot.turn}</strong> / {replay.config.max_turns}
                </span>
              </div>

              <div className="flex items-center gap-2 text-xs">
                {!simProgress.done ? (
                  <span className="font-mono text-sky-400 tabular-nums">
                    Simulating {simProgress.computed}/{simProgress.total}…
                  </span>
                ) : replay.winner >= 0 ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                    <Trophy className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {clampedTurnIdx >= maxComputedIdx ? 'Winner' : 'Final'}: <strong className="text-slate-100">P{replay.winner}</strong> (
                      {replay.finalPlayers[replay.winner].bank.toLocaleString()})
                    </span>
                  </span>
                ) : (
                  <span className="font-mono text-slate-400">Tie Match</span>
                )}
              </div>
            </div>

            {/* Tactical Arena Canvas */}
            <ArenaCanvas
              map={replay.initialMap}
              snapshot={currentSnapshot}
              prevSnapshot={prevSnapshot}
              layers={effectiveLayers}
              turretRange={replay.config.turret_range}
              selectedCoords={selectedCoords}
              onSelectCoords={setSelectedCoords}
              hoverCoords={hoverCoords}
              onHoverCoords={setHoverCoords}
            />

            {/* Playback Dock */}
            <div className="bg-[#111622] border border-[#1e2738] rounded-xl px-3.5 py-2.5 flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setTurnIdx(0);
                  }}
                  aria-label="Jump to turn 0"
                  className="p-1.5 rounded-md border border-[#263248] bg-[#161e2e] text-slate-300 hover:text-slate-100 hover:border-slate-500 transition-colors"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setTurnIdx((t) => Math.max(0, t - 1));
                  }}
                  aria-label="Step back one turn"
                  className="p-1.5 rounded-md border border-[#263248] bg-[#161e2e] text-slate-300 hover:text-slate-100 hover:border-slate-500 transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isPlaying && clampedTurnIdx >= maxComputedIdx && simProgress.done) {
                      setTurnIdx(0);
                    }
                    setIsPlaying((p) => !p);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setTurnIdx((t) => Math.min(maxComputedIdx, t + 1));
                  }}
                  aria-label="Step forward one turn"
                  className="p-1.5 rounded-md border border-[#263248] bg-[#161e2e] text-slate-300 hover:text-slate-100 hover:border-slate-500 transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setTurnIdx(maxComputedIdx);
                  }}
                  aria-label="Jump to latest turn"
                  className="p-1.5 rounded-md border border-[#263248] bg-[#161e2e] text-slate-300 hover:text-slate-100 hover:border-slate-500 transition-colors"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex-1 min-w-[140px] flex items-center gap-2.5">
                <input
                  type="range"
                  min={0}
                  max={maxComputedIdx}
                  value={clampedTurnIdx}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setTurnIdx(Number(e.target.value));
                  }}
                  aria-label="Turn scrubber"
                  className="w-full accent-sky-400 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-400 tabular-nums w-16 text-right shrink-0">
                  {currentSnapshot.turn}/{maxComputedIdx}
                </span>
              </div>

              <div className="inline-flex rounded-lg border border-[#263248] bg-[#0b0f17] p-0.5 shrink-0">
                {([1, 4, 10] as const).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSpeed(sp)}
                    className={`px-2 py-1 text-xs font-mono rounded-md whitespace-nowrap shrink-0 transition-colors ${
                      speed === sp
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* Tile Telemetry & Visual Sprite Legend Strip */}
            <div className="bg-[#111622] border border-[#1e2738] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              {inspectedTile ? (
                <div className="flex flex-wrap items-center gap-2.5 font-mono text-slate-300 tabular-nums">
                  <span className="font-semibold text-slate-100">
                    ({inspectedTile.x}, {inspectedTile.y})
                  </span>
                  <span className="text-slate-500" aria-hidden="true">·</span>
                  <span>
                    {inspectedTile.terrain}
                    {inspectedTile.portalPair !== null ? ` #${inspectedTile.portalPair}` : ''}
                    {inspectedTile.vaultOwner !== null ? ` P${inspectedTile.vaultOwner}` : ''}
                  </span>
                  {inspectedTile.visible && inspectedTile.ore > 0 && (
                    <>
                      <span className="text-slate-500" aria-hidden="true">·</span>
                      <span className="text-amber-400 font-medium">Ore {inspectedTile.ore}</span>
                    </>
                  )}
                  {inspectedTile.visible && inspectedTile.coins > 0 && (
                    <>
                      <span className="text-slate-500" aria-hidden="true">·</span>
                      <span className="text-yellow-300 font-medium">Coins {inspectedTile.coins}</span>
                    </>
                  )}
                  {inspectedTile.rover && (
                    <>
                      <span className="text-slate-500" aria-hidden="true">·</span>
                      <span className="text-sky-300 font-medium">
                        P{inspectedTile.rover.owner} {inspectedTile.rover.cls} #{inspectedTile.rover.id} · HP{' '}
                        {inspectedTile.rover.hp}/{inspectedTile.rover.maxHp} · Cargo {inspectedTile.rover.cargo}/
                        {inspectedTile.rover.maxCargo}
                        {inspectedTile.rover.stuck ? ' · STUCK' : ''}
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-slate-400">
                  <Grid3X3 className="w-3.5 h-3.5 text-slate-500" />
                  <span>Hover or click any cell to inspect terrain, crystal ore, portals, or rover telemetry.</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono">
                <span>Miner (Drill)</span>
                <span aria-hidden="true">·</span>
                <span>Standard (Blaster)</span>
                <span aria-hidden="true">·</span>
                <span>Carrier (Gold Bay)</span>
                <span aria-hidden="true">·</span>
                <span>Scout (Sensor)</span>
              </div>
            </div>
          </section>

          {/* Right Scoreboard, Trajectory & Events Deck */}
          <aside className="order-2 lg:order-3 lg:col-span-3 xl:col-span-3 space-y-3 min-w-0">
            {/* Standings Table */}
            <div className="bg-[#111622] border border-[#1e2738] rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1e2738] bg-[#151c2a] flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200 tracking-wide">
                  Live Standings
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  Turn {currentSnapshot.turn}
                </span>
              </div>
              <div className="divide-y divide-[#1a2232]">
                {currentSnapshot.players.map((pl, idx) => {
                  const tc = TEAM_COLORS[idx % TEAM_COLORS.length];
                  return (
                    <div key={idx} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: tc.fill }}
                          />
                          <span className="text-sm font-medium text-slate-100 truncate">
                            {playerNames[idx]}
                          </span>
                          {!pl.alive && (
                            <span className="text-[11px] font-mono font-semibold text-rose-400">
                              ELIM
                            </span>
                          )}
                        </div>
                        <span className="text-base font-mono font-bold text-slate-100 tabular-nums">
                          {pl.bank.toLocaleString()}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                        <div className="flex items-center gap-2.5">
                          <span>Rovers {pl.roverCount}</span>
                          <span aria-hidden="true">·</span>
                          <span>Cargo {pl.cargoHeld}</span>
                          <span aria-hidden="true">·</span>
                          <span>Mined {pl.mined.toLocaleString()}</span>
                          <span aria-hidden="true">·</span>
                          <span>Kills {pl.kills}</span>
                        </div>
                        <div
                          className="flex items-center gap-1.5 text-slate-400"
                          title="Upgrades: Cargo / Drill / Armor / Weapon / Sensor"
                        >
                          {UPGRADE_NAMES.map((u) => (
                            <span
                              key={u}
                              className={pl.levels[u] > 0 ? 'text-sky-300 font-semibold' : 'text-slate-500'}
                            >
                              {UPGRADE_ABBR[u]}
                              {pl.levels[u]}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Trajectory Chart */}
            <ScoreTrajectory
              turns={replay.turns}
              currentTurnIdx={clampedTurnIdx}
              playerNames={playerNames}
              onSeekTurn={(nextIdx) => {
                setIsPlaying(false);
                setTurnIdx(nextIdx);
              }}
            />

            {/* Turn Events Log */}
            <div className="bg-[#111622] border border-[#1e2738] rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1e2738] bg-[#151c2a] flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200 tracking-wide">
                  Turn {currentSnapshot.turn} Events
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {currentSnapshot.events.length}
                </span>
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-[#1a2232]">
                {currentSnapshot.events.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-slate-400">
                    No combat, deposit, spawn, or hazard events recorded on turn {currentSnapshot.turn}.
                  </div>
                ) : (
                  currentSnapshot.events.slice(0, 24).map((ev, i) => {
                    const fmt = formatEvent(ev);
                    return (
                      <div key={i} className="px-4 py-1.5 flex items-baseline justify-between gap-2 text-xs">
                        <span className={`font-mono font-semibold text-[11px] shrink-0 ${fmt.tone}`}>
                          {fmt.label}
                        </span>
                        <span className="font-mono text-slate-300 truncate">{fmt.detail}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
        </main>
      )}
    </div>
  );
}
