import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Code2,
  Eye,
  Grid3X3,
  Layers,
  Map as MapIcon,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Swords,
  Trophy,
} from 'lucide-react';
import { AllMapsBattlesView } from './components/AllMapsBattlesView';
import { ArenaCanvas, buildTileInspection, MapLayerOptions, TEAM_COLORS } from './components/ArenaCanvas';
import { PythonBotView } from './components/PythonBotView';
import { ScoreTrajectory } from './components/ScoreTrajectory';
import { TournamentMapsView } from './components/TournamentMapsView';
import { BOT_PROFILES, createBotController } from './game/bots';
import { MatchSession } from './game/engine';
import { TOURNAMENT_MAPS, createDefaultConfig } from './game/maps';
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
      return { label: 'DEPOSIT', detail: `P${ev.owner} R#${ev.roverId} banked +${ev.amount}`, tone: 'text-emerald-700' };
    case 'atk':
      return { label: 'ATTACK', detail: `P${ev.owner} R#${ev.roverId} hit R#${ev.targetId}`, tone: 'text-rose-700' };
    case 'die':
      return { label: 'DESTROYED', detail: `R#${ev.roverId} lost (${ev.cause})`, tone: 'text-rose-700' };
    case 'haz':
      return { label: 'MINE', detail: `R#${ev.roverId} detonated mine at (${ev.x}, ${ev.y})`, tone: 'text-amber-700' };
    case 'up':
      return { label: 'UPGRADE', detail: `P${ev.player} ${ev.upgrade} Lv.${ev.level}`, tone: 'text-sky-700' };
    case 'spawn':
      return { label: 'SPAWN', detail: `P${ev.owner} built ${ev.cls} R#${ev.roverId}`, tone: 'text-slate-700' };
    case 'warp':
      return { label: 'PORTAL', detail: `R#${ev.roverId} warped`, tone: 'text-purple-700' };
    case 'raid':
      return { label: 'RAID', detail: `R#${ev.roverId} stole ${ev.amount} from P${ev.fromPlayer}`, tone: 'text-amber-700' };
    case 'scan':
      return { label: 'SCAN', detail: `P${ev.player} R#${ev.roverId} scanned mines`, tone: 'text-sky-700' };
    case 'xfer':
      return { label: 'TRANSFER', detail: `R#${ev.roverId} -> R#${ev.targetId} (${ev.amount})`, tone: 'text-slate-600' };
    case 'turret':
      return { label: 'TURRET', detail: `Vault P${ev.vaultOwner} shot R#${ev.roverId}`, tone: 'text-rose-600' };
    case 'pick':
      return { label: 'PICKUP', detail: `R#${ev.roverId} collected +${ev.amount} coins`, tone: 'text-amber-700' };
    case 'elim':
      return { label: 'ELIMINATED', detail: `P${ev.player} (${ev.reason})`, tone: 'text-rose-800' };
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
    'legend',
    'conquest_heuristic',
    'starter_python_plus',
    'starter_cpp',
  ]);
  const [runNonce, setRunNonce] = useState(0);

  // Simulation & replay state
  const sessionRef = useRef<MatchSession | null>(null);
  const [replay, setReplay] = useState<MatchReplay>(() => {
    const spec = TOURNAMENT_MAPS[0];
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const session = new MatchSession(spec.id, cfg, spec.seed, [
      createBotController('legend'),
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
    () => TOURNAMENT_MAPS.find((m) => m.id === selectedMapId) ?? TOURNAMENT_MAPS[0],
    [selectedMapId]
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
    const cfg = createDefaultConfig({
      width: activeMapSpec.width,
      height: activeMapSpec.height,
      max_turns: effectiveMaxTurns,
    });
    const bots = Array.from({ length: playerCount }, (_, i) =>
      createBotController(botSelections[i] ?? 'conquest_heuristic')
    );
    const session = new MatchSession(activeMapSpec.id, cfg, effectiveSeed, bots);
    sessionRef.current = session;

    setTurnIdx(0);
    setIsPlaying(false);
    setHoverCoords(null);
    setSelectedCoords(null);
    setReplay(session.toReplay());
    setSimProgress({ computed: 0, total: cfg.max_turns, done: false });
    setSessionToken((n) => n + 1);
  }, [activeMapSpec, effectiveSeed, playerCount, effectiveMaxTurns, botSelections, runNonce]);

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

  const turnIdxRef = useRef(clampedTurnIdx);
  const maxComputedRef = useRef(maxComputedIdx);
  const simDoneRef = useRef(simProgress.done);
  turnIdxRef.current = clampedTurnIdx;
  maxComputedRef.current = maxComputedIdx;
  simDoneRef.current = simProgress.done;

  // Playback timer (pure state updates outside updater functions)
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

  const inspectedTile = useMemo(() => {
    const active = hoverCoords ?? selectedCoords;
    if (!active) return null;
    return buildTileInspection(replay.initialMap, currentSnapshot, effectivePerspective, active[0], active[1]);
  }, [hoverCoords, selectedCoords, replay.initialMap, currentSnapshot, effectivePerspective]);

  const handleSelectMapFromTable = useCallback((mapId: string) => {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId);
    setSelectedMapId(mapId);
    setUseCustomSeed(false);
    if (spec) setCustomSeed(spec.seed);
    setActiveTab('arena');
  }, []);

  const handleRerun = () => {
    setRunNonce((n) => n + 1);
  };

  const handleBotChange = useCallback((playerIdx: number, botId: BotProfileId) => {
    setBotSelections((prev) => {
      const next = [...prev];
      next[playerIdx] = botId;
      return next;
    });
  }, []);

  const handlePlayerCountChange = useCallback((cnt: 2 | 4) => {
    setPlayerCount(cnt);
    setLayers((prev) => (prev.perspective >= cnt ? { ...prev, perspective: -1 } : prev));
  }, []);

  const handleTurns4pChange = useCallback((nextTurns: number) => {
    const clamped = Math.min(2000, Math.max(20, Math.round(nextTurns)));
    setTurns4p(clamped);
    setTurns4pInput(String(clamped));
  }, []);

  const playerNames = replay.finalPlayers.map((p) => p.name);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Application Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-2 md:py-0 md:h-14 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shrink-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded bg-slate-900 text-amber-400 flex items-center justify-center font-mono font-bold text-xs">
            CC
          </div>
          <h1 className="font-display font-bold text-base tracking-tight text-slate-900 whitespace-nowrap">
            Code Conquest Studio
          </h1>
        </div>

        <nav
          className="order-3 md:order-2 w-full md:w-auto flex items-center gap-1 overflow-x-auto pb-0.5 md:pb-0"
          aria-label="Workspace sections"
        >
          <button
            type="button"
            onClick={() => setActiveTab('arena')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'arena'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Swords className="w-4 h-4" />
            <span>Arena</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('maps')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'maps'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <MapIcon className="w-4 h-4" />
            <span>Maps (20)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('all_battles')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'all_battles'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>All Battles</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bot')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'bot'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Code2 className="w-4 h-4" />
            <span>Python Bot</span>
          </button>
        </nav>

        <div className="order-2 md:order-3 flex items-center gap-2 shrink-0">
          {activeTab === 'arena' && (
            <button
              type="button"
              onClick={handleRerun}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-sky-600 text-white hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Match</span>
            </button>
          )}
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
          onWatchMap={handleSelectMapFromTable}
        />
      )}

      {activeTab === 'bot' && <PythonBotView />}

      {activeTab === 'arena' && (
        <main className="flex-1 max-w-[1480px] w-full mx-auto px-4 sm:px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Configuration & Layers Rail */}
          <aside className="order-3 lg:order-1 lg:col-span-3 xl:col-span-2 bg-white border border-slate-200 rounded-md p-3.5 space-y-4">
            <div>
              <label
                htmlFor="map-select"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
              >
                Tournament Map
              </label>
              <select
                id="map-select"
                value={selectedMapId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedMapId(id);
                  setUseCustomSeed(false);
                  const found = TOURNAMENT_MAPS.find((m) => m.id === id);
                  if (found) setCustomSeed(found.seed);
                }}
                className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-500"
              >
                {TOURNAMENT_MAPS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} ({m.width}×{m.height}, s{m.seed})
                  </option>
                ))}
              </select>
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] font-mono tabular-nums">
                <div className="bg-slate-50 border border-slate-100 rounded px-2 py-1">
                  <div className="text-[10px] text-slate-400 uppercase">Ore</div>
                  <div className="font-semibold text-slate-900">{replay.initialMap.totalOre.toLocaleString()}</div>
                </div>
                <div className="bg-slate-50 border border-slate-100 rounded px-2 py-1">
                  <div className="text-[10px] text-slate-400 uppercase">Rock</div>
                  <div className="font-semibold text-slate-900">{replay.initialMap.rockPct}%</div>
                </div>
                <div className="bg-slate-50 border border-slate-100 rounded px-2 py-1">
                  <div className="text-[10px] text-slate-400 uppercase">Mines</div>
                  <div className="font-semibold text-slate-900">{replay.initialMap.mineCount}</div>
                </div>
                <div className="bg-slate-50 border border-slate-100 rounded px-2 py-1">
                  <div className="text-[10px] text-slate-400 uppercase">Oil</div>
                  <div className="font-semibold text-slate-900">{replay.initialMap.oilCount}</div>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                  Players
                </span>
                <div className="inline-flex rounded border border-slate-200 overflow-hidden">
                  {([2, 4] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => {
                        setPlayerCount(cnt);
                        setLayers((prev) => (prev.perspective >= cnt ? { ...prev, perspective: -1 } : prev));
                      }}
                      className={`px-2 py-0.5 text-xs font-mono font-medium whitespace-nowrap shrink-0 ${
                        playerCount === cnt
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {cnt}P
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 mt-2">
                {Array.from({ length: playerCount }).map((_, idx) => (
                  <div key={idx}>
                    <label
                      htmlFor={`bot-p${idx}`}
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                        style={{ backgroundColor: TEAM_COLORS[idx].fill }}
                      />
                      <span>Player {idx}</span>
                    </label>
                    <select
                      id={`bot-p${idx}`}
                      value={botSelections[idx]}
                      onChange={(e) => handleBotChange(idx, e.target.value as BotProfileId)}
                      className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-500"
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

              {playerCount === 4 && (
                <div className="mt-3 pt-2.5 border-t border-slate-100">
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="turns-4p-input"
                      className="text-xs font-medium text-slate-700"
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
                      className="w-20 px-2 py-0.5 text-right text-xs font-mono bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-500 tabular-nums"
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
                        className={`py-1 text-[11px] font-mono rounded border whitespace-nowrap ${
                          turns4p === t
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 pt-3">
              <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1.5">
                <span>Custom Seed</span>
                <input
                  type="checkbox"
                  checked={useCustomSeed}
                  onChange={(e) => setUseCustomSeed(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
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
                  className="w-full px-2.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-500"
                />
              )}
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                <Eye className="w-3.5 h-3.5 text-slate-500" />
                <span>Perspective</span>
              </div>
              <select
                aria-label="Fog of war perspective"
                value={effectivePerspective}
                onChange={(e) => setLayers((prev) => ({ ...prev, perspective: Number(e.target.value) }))}
                className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-sky-500"
              >
                <option value={-1}>Omniscient (Full Map)</option>
                {Array.from({ length: playerCount }).map((_, idx) => (
                  <option key={idx} value={idx}>
                    Player {idx} Fog of War
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 uppercase tracking-wider mt-3 mb-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                <span>Map Layers</span>
              </div>
              <div className="space-y-1.5 text-xs text-slate-700">
                {(
                  [
                    ['showOre', 'Ore Deposits'],
                    ['showMines', 'Concealed Mines'],
                    ['showOil', 'Oil Slicks'],
                    ['showPortals', 'Portal Links'],
                    ['showGrid', 'Tile Grid'],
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
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                  </label>
                ))}
              </div>
            </div>
          </aside>

          {/* Center Interactive Arena Stage */}
          <section className="order-1 lg:order-2 lg:col-span-9 xl:col-span-6 space-y-2.5">
            {/* Arena Status Strip */}
            <div className="bg-white border border-slate-200 rounded-md px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono font-semibold text-slate-900">
                  {replay.mapId} · {replay.width}×{replay.height} · Seed {replay.seed}
                </span>
                <span className="text-slate-400">|</span>
                <span className="font-mono text-slate-700 tabular-nums">
                  Turn <strong className="text-slate-900">{currentSnapshot.turn}</strong> / {replay.config.max_turns}
                </span>
              </div>

              <div className="flex items-center gap-2 text-xs">
                {!simProgress.done ? (
                  <span className="font-mono text-sky-700 tabular-nums">
                    Simulating {simProgress.computed}/{simProgress.total}…
                  </span>
                ) : replay.winner >= 0 ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                    <Trophy className="w-3.5 h-3.5 text-amber-500" />
                    <span>
                      {clampedTurnIdx >= maxComputedIdx ? 'Winner' : 'Final'}: <strong>P{replay.winner}</strong> (
                      {replay.finalPlayers[replay.winner].bank.toLocaleString()})
                    </span>
                  </span>
                ) : (
                  <span className="font-mono text-slate-600">Tie Match</span>
                )}
              </div>
            </div>

            {/* Canvas */}
            <ArenaCanvas
              map={replay.initialMap}
              snapshot={currentSnapshot}
              layers={effectiveLayers}
              turretRange={replay.config.turret_range}
              selectedCoords={selectedCoords}
              onSelectCoords={setSelectedCoords}
              hoverCoords={hoverCoords}
              onHoverCoords={setHoverCoords}
            />

            {/* Playback Dock */}
            <div className="bg-white border border-slate-200 rounded-md px-3 py-2 flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setTurnIdx(0);
                  }}
                  aria-label="Jump to turn 0"
                  className="p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-100"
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
                  className="p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-100"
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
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
                  className="p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-100"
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
                  className="p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-100"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex-1 min-w-[140px] flex items-center gap-2">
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
                  className="w-full accent-sky-600 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-600 tabular-nums w-16 text-right shrink-0">
                  {currentSnapshot.turn}/{maxComputedIdx}
                </span>
              </div>

              <div className="inline-flex rounded border border-slate-200 overflow-hidden shrink-0">
                {([1, 4, 10] as const).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSpeed(sp)}
                    className={`px-2 py-1 text-xs font-mono whitespace-nowrap shrink-0 ${
                      speed === sp
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* Tile & Legend Strip */}
            <div className="bg-white border border-slate-200 rounded-md px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              {inspectedTile ? (
                <div className="flex flex-wrap items-center gap-3 font-mono text-slate-700 tabular-nums">
                  <span className="font-semibold text-slate-900">
                    ({inspectedTile.x}, {inspectedTile.y})
                  </span>
                  <span>{inspectedTile.terrain}</span>
                  {inspectedTile.visible && inspectedTile.ore > 0 && (
                    <span className="text-amber-700 font-medium">Ore: {inspectedTile.ore}</span>
                  )}
                  {inspectedTile.visible && inspectedTile.coins > 0 && (
                    <span className="text-amber-600 font-medium">Coins: {inspectedTile.coins}</span>
                  )}
                  {inspectedTile.rover && (
                    <span className="text-sky-700 font-medium">
                      P{inspectedTile.rover.owner} {inspectedTile.rover.cls} #{inspectedTile.rover.id} · HP{' '}
                      {inspectedTile.rover.hp}/{inspectedTile.rover.maxHp} · Cargo {inspectedTile.rover.cargo}/
                      {inspectedTile.rover.maxCargo}
                      {inspectedTile.rover.stuck ? ' · STUCK' : ''}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-slate-500">
                  <Grid3X3 className="w-3.5 h-3.5" />
                  <span>Hover or click any cell to inspect terrain, ore, coins, or rover telemetry.</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-mono">
                <span>S Standard</span>
                <span>M Miner</span>
                <span>C Carrier</span>
                <span>K Scout</span>
              </div>
            </div>
          </section>

          {/* Right Scoreboard, Trajectory & Events Deck */}
          <aside className="order-2 lg:order-3 lg:col-span-12 xl:col-span-4 space-y-3">
            {/* Standings Table */}
            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                  Live Standings
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  Turn {currentSnapshot.turn}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {currentSnapshot.players.map((pl, idx) => {
                  const tc = TEAM_COLORS[idx % TEAM_COLORS.length];
                  return (
                    <div key={idx} className="px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: tc.fill }}
                          />
                          <span className="text-sm font-medium text-slate-900 truncate">
                            {playerNames[idx]}
                          </span>
                          {!pl.alive && (
                            <span className="text-[10px] font-mono font-semibold text-rose-700 uppercase">
                              ELIM
                            </span>
                          )}
                        </div>
                        <span className="text-base font-mono font-bold text-slate-900 tabular-nums">
                          {pl.bank.toLocaleString()}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 tabular-nums">
                        <div className="flex items-center gap-3">
                          <span>Rovers: {pl.roverCount}</span>
                          <span>Cargo: {pl.cargoHeld}</span>
                          <span>Mined: {pl.mined.toLocaleString()}</span>
                          <span>Kills: {pl.kills}</span>
                        </div>
                        <div className="flex items-center gap-1 text-slate-500" title="Upgrades: Cargo / Drill / Armor / Weapon / Sensor">
                          {UPGRADE_NAMES.map((u) => (
                            <span key={u}>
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
            />

            {/* Turn Events Log */}
            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                  Turn {currentSnapshot.turn} Events
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {currentSnapshot.events.length}
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                {currentSnapshot.events.length === 0 ? (
                  <div className="px-3.5 py-4 text-xs text-slate-500">
                    No combat, deposit, spawn, or hazard events recorded on turn {currentSnapshot.turn}.
                  </div>
                ) : (
                  currentSnapshot.events.slice(0, 24).map((ev, i) => {
                    const fmt = formatEvent(ev);
                    return (
                      <div key={i} className="px-3.5 py-1.5 flex items-baseline justify-between gap-2 text-xs">
                        <span className={`font-mono font-semibold text-[11px] shrink-0 ${fmt.tone}`}>
                          {fmt.label}
                        </span>
                        <span className="font-mono text-slate-600 truncate">{fmt.detail}</span>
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
