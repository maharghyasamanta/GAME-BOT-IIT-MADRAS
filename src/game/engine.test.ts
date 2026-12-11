import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { IGRIS_PY_SOURCE, LEGEND3_PY_SOURCE, UNO_V5_PY_SOURCE } from './botSource';
import { createBotController } from './bots';
import { BotController, BotPerception, GameEngine, MatchSession, runMatch } from './engine';
import { DX, DY, generateMap } from './mapGen';
import { ADVANCE_MAPS, ALL_MAPS, buildConfigForSpec, createDefaultConfig, TOURNAMENT_MAPS } from './maps';
import { createZipBytes } from './zip';

test('SplitMix64 map generator matches all 20 official tournament map metrics exactly', () => {
  for (const spec of TOURNAMENT_MAPS) {
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const map = generateMap(cfg, 2, spec.seed);
    assert.equal(map.totalOre, spec.ore, `${spec.id} ore mismatch`);
    assert.equal(map.mineCount, spec.mines, `${spec.id} mines mismatch`);
    assert.equal(map.oilCount, spec.oil, `${spec.id} oil mismatch`);
    assert.equal(map.rockPct, spec.rock_pct, `${spec.id} rock_pct mismatch`);
    assert.equal(map.sites.length, 2, `${spec.id} should have 2 vaults`);
  }
});

test('4-player map symmetry produces 4 symmetric vaults', () => {
  const spec = TOURNAMENT_MAPS[8]; // m09 32x32
  const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
  const map = generateMap(cfg, 4, spec.seed);
  assert.equal(map.sites.length, 4);
  const [vx, vy] = map.sites[0];
  assert.deepEqual(map.sites[1], [spec.width - 1 - vx, vy]);
  assert.deepEqual(map.sites[2], [spec.width - 1 - vx, spec.height - 1 - vy]);
  assert.deepEqual(map.sites[3], [vx, spec.height - 1 - vy]);
});

test('Deterministic match execution produces identical replays and Conquest Heuristic wins on m01 and m06', () => {
  for (const mapId of ['m01', 'm06']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });

    const r1 = runMatch(spec.id, cfg, spec.seed, [
      createBotController('conquest_heuristic'),
      createBotController('starter_python'),
    ]);
    const r2 = runMatch(spec.id, cfg, spec.seed, [
      createBotController('conquest_heuristic'),
      createBotController('starter_python'),
    ]);

    assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
    assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
    assert.equal(r1.turns.length, r2.turns.length);
    assert.equal(r1.winner, 0, `${mapId}: Conquest Heuristic should defeat Starter Python`);
    assert.ok(
      r1.finalPlayers[0].bank > r1.finalPlayers[1].bank,
      `${mapId}: P0 (${r1.finalPlayers[0].bank}) > P1 (${r1.finalPlayers[1].bank})`
    );
  }
});

test('Legend defeats Starter Python (Focus + Armor) and outperforms Conquest Heuristic across benchmark maps', () => {
  for (const mapId of ['m01', 'm06', 'm12']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const vsPlus = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend'),
      createBotController('starter_python_plus'),
    ]);
    assert.equal(vsPlus.winner, 0, `${mapId}: Legend should beat Starter Python (Focus + Armor)`);
  }

  for (const mapId of ['m04', 'm09', 'm15']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const vsConquest = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend'),
      createBotController('conquest_heuristic'),
    ]);
    assert.equal(vsConquest.winner, 0, `${mapId}: Legend should beat Conquest Heuristic`);
  }
});

test('GameEngine enforces oil delay, R-scan revealedMasks, and invalid-action clamping', () => {
  const cfg = createDefaultConfig({ width: 20, height: 20, start_rovers: 1, start_bank: 200 });
  const engine = new GameEngine(cfg, 2, 11, [
    { name: 'P0', botId: 'conquest_heuristic' },
    { name: 'P1', botId: 'starter_cpp' },
  ]);
  const r0 = engine.rovers[0];
  // Force an oil cell east and a mine nearby within scan radius
  const eastX = r0.x + 1;
  const eastY = r0.y;
  const mineX = Math.min(cfg.width - 1, r0.x + 3);
  const mineY = r0.y;
  engine.rock[engine.idx(eastX, eastY)] = 0;
  engine.oil[engine.idx(eastX, eastY)] = 1;
  engine.hazard[engine.idx(eastX, eastY)] = 0;
  engine.rock[engine.idx(mineX, mineY)] = 0;
  engine.hazard[engine.idx(mineX, mineY)] = 1;

  // R scan reveals nearby mine in TurnSnapshot.revealedMasks
  engine.turn = 1;
  engine.step([
    { acts: new Map([[r0.id, { kind: 'R' }]]), spawn: null, upgrade: null },
    { acts: new Map(), spawn: null, upgrade: null },
  ]);
  const snap1 = engine.snapshot();
  assert.equal(snap1.revealedMasks[0][engine.idx(mineX, mineY)], 1, 'R scan must record revealed mine in snapshot');
  assert.equal(snap1.revealedMasks[1][engine.idx(mineX, mineY)], 0, 'Enemy snapshot must not share scanned mines');

  // Out-of-bounds move dir must safely no-op without NaN coordinates
  engine.turn = 2;
  engine.step([
    { acts: new Map([[r0.id, { kind: 'M', dir: 99 }]]), spawn: null, upgrade: null },
    { acts: new Map(), spawn: null, upgrade: null },
  ]);
  assert.equal(Number.isFinite(r0.x) && Number.isFinite(r0.y), true);

  // Entering oil sticks rover for next turn
  engine.turn = 3;
  engine.step([
    { acts: new Map([[r0.id, { kind: 'M', dir: 1 }]]), spawn: null, upgrade: null },
    { acts: new Map(), spawn: null, upgrade: null },
  ]);
  assert.equal(r0.x, eastX);
  assert.equal(r0.y, eastY);
  assert.equal(r0.stuck, true, 'Entering oil must stick rover for next turn');

  // Attempt to move again while stuck: must stay put and clear stuck
  engine.turn = 4;
  engine.step([
    { acts: new Map([[r0.id, { kind: 'M', dir: 3 }]]), spawn: null, upgrade: null },
    { acts: new Map(), spawn: null, upgrade: null },
  ]);
  assert.equal(r0.x, eastX);
  assert.equal(r0.stuck, false, 'Stuck flag clears after skipped turn');
});

test('LegendBot avoids dead-target overkill and handles standing on a known portal safely', () => {
  const cfg = createDefaultConfig({ width: 12, height: 12, portal_pairs: 1 });
  const N = 144;
  const rock = new Uint8Array(N);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const coins = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const portals: Array<[number, number]> = [[2 * 12 + 2, 9 * 12 + 9]];
  portalAt[2 * 12 + 2] = 0;
  portalAt[9 * 12 + 9] = 0;
  // Ore on the far side near (9, 8) and on (3, 2)
  ore[9 * 12 + 8] = 120;
  ore[2 * 12 + 4] = 80;

  const vis = new Uint8Array(N).fill(1);
  const sen = new Uint8Array(N).fill(1);
  const rev = new Uint8Array(N);
  const portalKnown = new Uint8Array([1]);

  const view: BotPerception = {
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 10,
    config: cfg,
    vaults: [
      [1, 1],
      [10, 10],
    ],
    players: [
      { bank: 100, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
      { bank: 100, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
    ],
    // Rover 1 stands directly on portal (2, 2); Rover 2 & 3 surround low-HP enemy at (6, 6)
    myRovers: [
      { id: 1, owner: 0, x: 2, y: 2, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 2, owner: 0, x: 5, y: 6, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 3, owner: 0, x: 7, y: 6, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    enemies: [
      { id: 99, owner: 1, x: 6, y: 6, hp: 20, maxHp: 100, cargo: 10, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    visibleMask: vis,
    sensedMask: sen,
    revealedHazards: rev,
    portalKnown,
    rock,
    hazard,
    oil,
    ore,
    coins,
    portalAt,
    portals,
  };

  const bot = createBotController('legend');
  const dec = bot.decide(view);

  // Standing on portal (2,2) must emit a legal move (0..3) rather than getting poisoned with firstDir = -1
  const r1Act = dec.acts.get(1);
  assert.ok(r1Act && r1Act.kind === 'M' && r1Act.dir !== undefined && r1Act.dir >= 0 && r1Act.dir <= 3);

  // Only ONE rover needs to attack enemy 99 (hp=20, dmg=20); the other must not overkill
  const attackers = [2, 3].filter((id) => dec.acts.get(id)?.kind === 'A');
  assert.equal(attackers.length, 1, 'Pass 1A/1B must not waste second attacker on dead enemy');
});

test('MatchSession isolates throwing bots without crashing the match', () => {
  const spec = TOURNAMENT_MAPS[0];
  const cfg = createDefaultConfig({ width: spec.width, height: spec.height, max_turns: 5 });
  const buggyBot: BotController = {
    id: 'starter_cpp',
    name: 'Buggy',
    decide() {
      throw new Error('simulated bot exception');
    },
  };
  const session = new MatchSession(spec.id, cfg, spec.seed, [
    createBotController('legend'),
    buggyBot,
  ]);
  const origErr = console.error;
  console.error = () => {};
  try {
    const done = session.advance(10);
    assert.equal(done, true);
    const replay = session.toReplay();
    assert.equal(replay.turns.length, 6);
  } finally {
    console.error = origErr;
  }
});

test('LegendBot Eliminator nature sieges enemy vault and eliminates opponent out of the game', () => {
  const bot = createBotController('legend');
  assert.equal((bot as unknown as { nature?: string }).nature, 'ELIMINATOR');

  // Verify Legend eliminates opponents via combat + vault drain in official tournament maps
  const m01 = TOURNAMENT_MAPS.find((m) => m.id === 'm01')!;
  const resM01 = runMatch(m01.id, createDefaultConfig({ width: m01.width, height: m01.height }), m01.seed, [
    createBotController('legend'),
    createBotController('conquest_heuristic'),
  ]);
  assert.equal(resM01.winner, 0);
  assert.equal(resM01.finalPlayers[1].eliminated, true, 'Legend should wipe out Conquest Heuristic on m01');
  assert.ok(resM01.finalPlayers[0].raided > 0, 'Legend should siphon coins by raiding the opponent vault');

  // Verify unit-level vault raid holding & breach under turret range
  const cfg = createDefaultConfig({ width: 12, height: 12, raid_rate: 25, turret_damage: 10, turret_range: 2 });
  const N = 144;
  const rock = new Uint8Array(N);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const coins = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const vis = new Uint8Array(N).fill(1);
  const sen = new Uint8Array(N).fill(1);
  const rev = new Uint8Array(N);
  const view: BotPerception = {
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 55,
    config: cfg,
    vaults: [
      [1, 1],
      [10, 10],
    ],
    players: [
      { bank: 300, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 1, WEAPON: 1, SENSOR: 0 } },
      { bank: 60, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
    ],
    myRovers: [
      { id: 1, owner: 0, x: 2, y: 2, hp: 100, maxHp: 112, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 2, owner: 0, x: 2, y: 3, hp: 100, maxHp: 112, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 3, owner: 0, x: 3, y: 2, hp: 100, maxHp: 112, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 4, owner: 0, x: 10, y: 10, hp: 100, maxHp: 140, cargo: 10, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 5, owner: 0, x: 9, y: 7, hp: 120, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 6, owner: 0, x: 8, y: 8, hp: 120, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 7, owner: 0, x: 7, y: 9, hp: 120, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    enemies: [],
    visibleMask: vis,
    sensedMask: sen,
    revealedHazards: rev,
    portalKnown: new Uint8Array(0),
    rock,
    hazard,
    oil,
    ore,
    coins,
    portalAt,
    portals: [],
  };
  const dec = createBotController('legend').decide(view);
  assert.equal(dec.acts.get(4), undefined, 'Healthy Raider on prey vault (10,10) must hold position to raid & block spawns');
});

test('Kuldeep OmniBot and KillerBot execute deterministic matches cleanly', () => {
  const spec = TOURNAMENT_MAPS[0];
  const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
  const r1 = runMatch(spec.id, cfg, spec.seed, [
    createBotController('omni_bot'),
    createBotController('killer_bot'),
  ]);
  const r2 = runMatch(spec.id, cfg, spec.seed, [
    createBotController('omni_bot'),
    createBotController('killer_bot'),
  ]);
  assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
  assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
  assert.ok(r1.turns.length > 10);
});

test('Legend 2.0 prioritizes weaker enemy targets relative to itself and collects coins to upgrade', () => {
  const cfg = createDefaultConfig({ width: 12, height: 12 });
  const N = 144;
  const rock = new Uint8Array(N);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const coins = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const vis = new Uint8Array(N).fill(1);
  const sen = new Uint8Array(N).fill(1);
  const rev = new Uint8Array(N);

  // Place dropped coins near rover 2 at (4, 4) -> coins at (4, 5)
  coins[5 * 12 + 4] = 45;

  const view: BotPerception = {
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 25,
    config: cfg,
    vaults: [
      [1, 1],
      [10, 10],
    ],
    players: [
      { bank: 400, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
      { bank: 200, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 1, SENSOR: 0 } },
    ],
    myRovers: [
      // Rover 1 at (6, 6) with hp=70 (myDmg=20). Adjacent to:
      // - Enemy 10 (STANDARD, hp=60, weapon Lv1 -> eDmg=30): stronger than Rover 1 (3 turns to kill vs 3 turns to die, higher dmg & lower hp margin)
      // - Enemy 11 (MINER, hp=80, dmg=0): strictly weaker than Rover 1
      { id: 1, owner: 0, x: 6, y: 6, hp: 70, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      // Rover 2 at (4, 4) next to dropped coins at (4, 5)
      { id: 2, owner: 0, x: 4, y: 4, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      // Extra miners so upgrade gate is active
      { id: 3, owner: 0, x: 2, y: 2, hp: 100, maxHp: 100, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 4, owner: 0, x: 2, y: 3, hp: 100, maxHp: 100, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
    ],
    enemies: [
      { id: 10, owner: 1, x: 6, y: 5, hp: 60, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 11, owner: 1, x: 7, y: 6, hp: 80, maxHp: 100, cargo: 20, maxCargo: 140, cls: 'MINER', stuck: false },
    ],
    visibleMask: vis,
    sensedMask: sen,
    revealedHazards: rev,
    portalKnown: new Uint8Array(0),
    rock,
    hazard,
    oil,
    ore,
    coins,
    portalAt,
    portals: [],
  };

  const bot = createBotController('legend_2');
  const dec = bot.decide(view);

  assert.deepEqual(
    dec.acts.get(1),
    { kind: 'A', target: 11 },
    'Rover 1 must attack the strictly weaker adjacent enemy (11) rather than stronger enemy (10)'
  );
  assert.deepEqual(
    dec.acts.get(2),
    { kind: 'M', dir: 2 },
    'Rover 2 must move south onto dropped coins at (4, 5)'
  );
  assert.equal(dec.upgrade, 'WEAPON', 'Legend 2.0 should invest coins into WEAPON upgrade');
});

test('Legend 2.0 executes deterministic matches and wins across benchmark maps', () => {
  for (const mapId of ['m01', 'm04', 'm06', 'm09']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const r1 = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend_2'),
      createBotController('conquest_heuristic'),
    ]);
    const r2 = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend_2'),
      createBotController('conquest_heuristic'),
    ]);
    assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
    assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
    assert.equal(r1.winner, 0, `${mapId}: Legend 2.0 should defeat Conquest Heuristic`);
  }

  const m01 = TOURNAMENT_MAPS.find((m) => m.id === 'm01')!;
  const m01Cfg = createDefaultConfig({ width: m01.width, height: m01.height });
  for (const opponent of ['starter_python_plus', 'omni_bot', 'killer_bot'] as const) {
    const res = runMatch(m01.id, m01Cfg, m01.seed, [
      createBotController('legend_2'),
      createBotController(opponent),
    ]);
    assert.equal(res.winner, 0, `m01: Legend 2.0 should defeat ${opponent}`);
  }
});

test('Legend 2.0 deploys all STANDARD rovers immediately on Turn 1 along predicted route', () => {
  const cfg = createDefaultConfig({ width: 16, height: 16 });
  const N = 256;
  const rock = new Uint8Array(N);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const coins = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const vis = new Uint8Array(N);
  for (let y = 0; y <= 6; y++) {
    for (let x = 0; x <= 6; x++) vis[y * 16 + x] = 1;
  }
  const view: BotPerception = {
    me: 0,
    playersCount: 2,
    width: 16,
    height: 16,
    maxTurns: 300,
    turn: 1,
    config: cfg,
    vaults: [
      [2, 2],
      [13, 13],
    ],
    players: [
      { bank: 100, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
      { bank: 100, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
    ],
    myRovers: [
      { id: 1, owner: 0, x: 2, y: 3, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 2, owner: 0, x: 3, y: 2, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    enemies: [],
    visibleMask: vis,
    sensedMask: new Uint8Array(N),
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock,
    hazard,
    oil,
    ore,
    coins,
    portalAt,
    portals: [],
  };
  // Place ore adjacent to rovers to verify Turn-1 STANDARD rovers do NOT stay home to mine
  ore[3 * 16 + 2] = 120;
  ore[2 * 16 + 3] = 120;

  const dec = createBotController('legend_2').decide(view);
  for (const r of view.myRovers) {
    const act = dec.acts.get(r.id);
    assert.ok(act && act.kind === 'M' && act.dir !== undefined, `Turn 1 STANDARD #${r.id} must move immediately`);
    const nx = r.x + (act.dir === 1 ? 1 : act.dir === 3 ? -1 : 0);
    const ny = r.y + (act.dir === 2 ? 1 : act.dir === 0 ? -1 : 0);
    const oldDist = Math.abs(r.x - 13) + Math.abs(r.y - 13);
    const newDist = Math.abs(nx - 13) + Math.abs(ny - 13);
    assert.ok(newDist < oldDist, `Turn 1 STANDARD #${r.id} must advance toward predicted enemy route`);
  }
});

test('Legend 2.0 mirrors visible obstacles across map symmetry to avoid unseen dead-ends', () => {
  const cfg = createDefaultConfig({ width: 12, height: 12, turret_range: 2 });
  const N = 144;
  const rockA = new Uint8Array(N);
  const rockB = new Uint8Array(N);
  // Visible rocks West/North of (5,5) at (0..4,5), (4,4), (5,4) do not obstruct East (6,5) or South (5,6),
  // but their 2P mirrors seal (7..11,6), (7,7), and (6,7) in unseen fog, making East (6,5) a dead-end pocket
  for (let x = 0; x <= 4; x++) rockB[5 * 12 + x] = 1;
  rockB[4 * 12 + 4] = 1;
  rockB[4 * 12 + 5] = 1;

  const vis = new Uint8Array(N);
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x <= 5; x++) vis[y * 12 + x] = 1;
  }

  const makeView = (rock: Uint8Array): BotPerception => ({
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 1,
    config: cfg,
    vaults: [
      [1, 1],
      [10, 10],
    ],
    players: [
      { bank: 100, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
      { bank: 100, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
    ],
    myRovers: [
      { id: 1, owner: 0, x: 5, y: 5, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    enemies: [],
    visibleMask: vis,
    sensedMask: new Uint8Array(N),
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock,
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt: new Int32Array(N).fill(-1),
    portals: [],
  });

  // Without mirrored rocks, (5,5) goes East (dir=1) on DX/DY tie-break
  const decOpen = createBotController('legend_2').decide(makeView(rockA));
  assert.deepEqual(decOpen.acts.get(1), { kind: 'M', dir: 1 });

  // With visible rocks at y=3, symmetry mirroring places wall at y'=8 in fog, routing South (dir=2)
  const decMirrored = createBotController('legend_2').decide(makeView(rockB));
  assert.deepEqual(
    decMirrored.acts.get(1),
    { kind: 'M', dir: 2 },
    'Legend 2.0 must route South around symmetry-mirrored wall in fog rather than walking into unseen East pocket'
  );
});

test('Legend 2.0 projects observed enemy movement vectors into fog to intercept', () => {
  const cfg = createDefaultConfig({ width: 12, height: 12 });
  const N = 144;
  const rock = new Uint8Array(N);
  // Block (7, 4) so South from (7, 3) is blocked; East (dir=1) intercepts (8, 4), while North (dir=0) chases stale (8, 2)
  rock[4 * 12 + 7] = 1;
  const portalAt = new Int32Array(N).fill(-1);

  const visSeen = new Uint8Array(N).fill(1);
  const visFog = new Uint8Array(N);
  // On Turn 12, only tiles near (7, 3) are visible; (8, 2) is in fog
  visFog[3 * 12 + 7] = 1;
  visFog[3 * 12 + 8] = 1;
  visFog[2 * 12 + 7] = 1;

  const basePlayers = [
    { bank: 300, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
    { bank: 200, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
  ];
  const baseRovers = [
    { id: 1, owner: 0, x: 7, y: 3, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD' as const, stuck: false },
    { id: 2, owner: 0, x: 2, y: 2, hp: 80, maxHp: 80, cargo: 0, maxCargo: 140, cls: 'MINER' as const, stuck: false },
    { id: 3, owner: 0, x: 2, y: 3, hp: 80, maxHp: 80, cargo: 0, maxCargo: 140, cls: 'MINER' as const, stuck: false },
    { id: 4, owner: 0, x: 3, y: 2, hp: 80, maxHp: 80, cargo: 0, maxCargo: 140, cls: 'MINER' as const, stuck: false },
  ];

  const bot = createBotController('legend_2');
  // Turn 10: enemy MINER at (8, 1)
  bot.decide({
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 10,
    config: cfg,
    vaults: [[1, 1], [10, 10]],
    players: basePlayers,
    myRovers: baseRovers,
    enemies: [{ id: 99, owner: 1, x: 8, y: 1, hp: 80, maxHp: 80, cargo: 10, maxCargo: 140, cls: 'MINER', stuck: false }],
    visibleMask: visSeen,
    sensedMask: visSeen,
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock,
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt,
    portals: [],
  });
  // Turn 11: enemy MINER moved South to (8, 2) -> dy = +1
  bot.decide({
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 11,
    config: cfg,
    vaults: [[1, 1], [10, 10]],
    players: basePlayers,
    myRovers: baseRovers,
    enemies: [{ id: 99, owner: 1, x: 8, y: 2, hp: 80, maxHp: 80, cargo: 10, maxCargo: 140, cls: 'MINER', stuck: false }],
    visibleMask: visSeen,
    sensedMask: visSeen,
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock,
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt,
    portals: [],
  });
  // Turn 12: enemy moved into fog; bot extrapolates South to (8, 4) and intercepts East (dir=1)
  const dec = bot.decide({
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 12,
    config: cfg,
    vaults: [[1, 1], [10, 10]],
    players: basePlayers,
    myRovers: baseRovers,
    enemies: [],
    visibleMask: visFog,
    sensedMask: visFog,
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock,
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt,
    portals: [],
  });
  assert.deepEqual(
    dec.acts.get(1),
    { kind: 'M', dir: 1 },
    'Legend 2.0 must move East to intercept projected enemy trajectory (8,4) instead of chasing stale (8,2)'
  );
});

test('Kuldeep KillerBot2 ("Lion") executes deterministic matches and outperforms KillerBot', () => {
  const spec = TOURNAMENT_MAPS[0];
  const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
  const r1 = runMatch(spec.id, cfg, spec.seed, [
    createBotController('killer_bot_2'),
    createBotController('killer_bot'),
  ]);
  const r2 = runMatch(spec.id, cfg, spec.seed, [
    createBotController('killer_bot_2'),
    createBotController('killer_bot'),
  ]);
  assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
  assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
  assert.ok(r1.turns.length > 10);
  assert.equal(r1.winner, 0, 'Killer Bot 2.0 should defeat original Killer Bot on m01');
});

test('4-player matches respect custom max_turns configuration', () => {
  const spec = TOURNAMENT_MAPS[8]; // m09 32x32
  const cfgShort = createDefaultConfig({ width: spec.width, height: spec.height, max_turns: 45 });
  const rShort = runMatch(spec.id, cfgShort, spec.seed, [
    createBotController('starter_cpp'),
    createBotController('starter_python'),
    createBotController('omni_bot'),
    createBotController('starter_python_plus'),
  ]);
  assert.equal(rShort.config.max_turns, 45);
  assert.equal(rShort.turns[rShort.turns.length - 1].turn, 45);
  assert.equal(rShort.finalPlayers.length, 4);

  const cfgLong = createDefaultConfig({ width: spec.width, height: spec.height, max_turns: 400 });
  const rLong = runMatch(spec.id, cfgLong, spec.seed, [
    createBotController('starter_cpp'),
    createBotController('starter_python'),
    createBotController('omni_bot'),
    createBotController('starter_python_plus'),
  ]);
  assert.equal(rLong.config.max_turns, 400);
  assert.ok(rLong.turns[rLong.turns.length - 1].turn > 300);
});

test('IgrisBot Adaptive Vanguard defeats Starter Python+, Conquest Heuristic, UNO v5, and APEX', () => {
  for (const mapId of ['m01', 'm06', 'm09']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    for (const opponent of ['starter_python_plus', 'uno_v5', 'apex_bot'] as const) {
      const res = runMatch(spec.id, cfg, spec.seed, [
        createBotController('igris'),
        createBotController(opponent),
      ]);
      assert.equal(res.winner, 0, `${mapId}: Igris should defeat ${opponent}`);
    }
  }

  // Deterministic replay & win against Conquest Heuristic
  const m06 = TOURNAMENT_MAPS.find((m) => m.id === 'm06')!;
  const m06Cfg = createDefaultConfig({ width: m06.width, height: m06.height });
  const r1 = runMatch(m06.id, m06Cfg, m06.seed, [
    createBotController('igris'),
    createBotController('conquest_heuristic'),
  ]);
  const r2 = runMatch(m06.id, m06Cfg, m06.seed, [
    createBotController('igris'),
    createBotController('conquest_heuristic'),
  ]);
  assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
  assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
  assert.equal(r1.winner, 0, 'm06: Igris should defeat Conquest Heuristic');
  assert.equal(r1.finalPlayers[0].levels.ARMOR, 3, 'm06: Igris must reach ARMOR Lv.3');
  assert.equal(r1.finalPlayers[0].levels.WEAPON, 3, 'm06: Igris must reach WEAPON Lv.3');
});

test('IgrisBot upgrades ARMOR Lv.3 under combat loss danger and retreats low-HP knights', () => {
  const cfg = createDefaultConfig({ width: 12, height: 12 });
  const N = 144;
  const view: BotPerception = {
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 60,
    config: cfg,
    vaults: [
      [1, 1],
      [10, 10],
    ],
    players: [
      { bank: 700, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 2, WEAPON: 0, SENSOR: 0 } },
      { bank: 300, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 1, WEAPON: 2, SENSOR: 0 } },
    ],
    myRovers: [
      // At ARMOR Lv.2, STANDARD maxHp = 180. Two engaged injured rovers trigger loss-reactive ARMOR Lv.3;
      // Rover 1 (25 HP < 34% & <= 1.6x enemy WEAPON=2 threat) retreats toward vault (1,1)
      { id: 1, owner: 0, x: 5, y: 5, hp: 25, maxHp: 180, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 2, owner: 0, x: 4, y: 3, hp: 80, maxHp: 180, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 3, owner: 0, x: 2, y: 2, hp: 180, maxHp: 180, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 4, owner: 0, x: 2, y: 3, hp: 180, maxHp: 180, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 5, owner: 0, x: 3, y: 2, hp: 180, maxHp: 180, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
    ],
    enemies: [
      { id: 99, owner: 1, x: 5, y: 4, hp: 100, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    visibleMask: new Uint8Array(N).fill(1),
    sensedMask: new Uint8Array(N).fill(1),
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock: new Uint8Array(N),
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt: new Int32Array(N).fill(-1),
    portals: [],
  };

  const dec = createBotController('igris').decide(view);
  assert.equal(dec.upgrade, 'ARMOR', 'Igris with ARMOR Lv.2, 700 bank, and engaged injured rovers must prioritize ARMOR Lv.3');
  const r1Act = dec.acts.get(1);
  assert.ok(r1Act && r1Act.kind === 'M' && (r1Act.dir === 2 || r1Act.dir === 3), 'Low-HP STANDARD (<30% of maxHp) must retreat toward vault (1,1)');
});

test('IgrisBot allocates upgrades dynamically across WEAPON, SENSOR, and CARGO by win condition', () => {
  const N = 144;

  // 1) WEAPON next in fighting plan with 6 rovers and ARMOR Lv.1
  const cfgWeapon = createDefaultConfig({ width: 12, height: 12 });
  const decWeapon = createBotController('igris').decide({
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 40,
    config: cfgWeapon,
    vaults: [[1, 1], [10, 10]],
    players: [
      { bank: 260, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 1, WEAPON: 0, SENSOR: 0 } },
      { bank: 200, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 2, WEAPON: 2, SENSOR: 0 } },
    ],
    myRovers: [
      { id: 1, owner: 0, x: 2, y: 2, hp: 100, maxHp: 140, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 2, owner: 0, x: 2, y: 3, hp: 100, maxHp: 140, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 3, owner: 0, x: 3, y: 2, hp: 100, maxHp: 140, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 4, owner: 0, x: 5, y: 5, hp: 140, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 5, owner: 0, x: 5, y: 6, hp: 140, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 6, owner: 0, x: 6, y: 5, hp: 140, maxHp: 140, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    enemies: [],
    visibleMask: new Uint8Array(N).fill(1),
    sensedMask: new Uint8Array(N).fill(1),
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock: new Uint8Array(N),
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt: new Int32Array(N).fill(-1),
    portals: [],
  });
  assert.equal(decWeapon.upgrade, 'WEAPON', 'Igris should invest in WEAPON when out-teched with 6 rovers');

  // 2) SENSOR post-Combat Lv.3 when fog/hazards require vision with >= 9 rovers
  const cfgSensor = createDefaultConfig({ width: 12, height: 12, hazard_pct: 5 });
  const visFog = new Uint8Array(N);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) visFog[y * 12 + x] = 1;
  const decSensor = createBotController('igris').decide({
    me: 0,
    playersCount: 2,
    width: 12,
    height: 12,
    maxTurns: 300,
    turn: 70,
    config: cfgSensor,
    vaults: [[1, 1], [10, 10]],
    players: [
      { bank: 500, alive: true, levels: { CARGO: 3, DRILL: 3, ARMOR: 3, WEAPON: 3, SENSOR: 0 } },
      { bank: 200, alive: true, levels: { CARGO: 0, DRILL: 0, ARMOR: 1, WEAPON: 0, SENSOR: 1 } },
    ],
    myRovers: [
      { id: 1, owner: 0, x: 2, y: 2, hp: 200, maxHp: 220, cargo: 0, maxCargo: 266, cls: 'MINER', stuck: false },
      { id: 2, owner: 0, x: 2, y: 3, hp: 200, maxHp: 220, cargo: 0, maxCargo: 266, cls: 'MINER', stuck: false },
      { id: 3, owner: 0, x: 3, y: 2, hp: 200, maxHp: 220, cargo: 0, maxCargo: 266, cls: 'MINER', stuck: false },
      { id: 4, owner: 0, x: 3, y: 3, hp: 220, maxHp: 220, cargo: 0, maxCargo: 114, cls: 'STANDARD', stuck: false },
      { id: 5, owner: 0, x: 3, y: 4, hp: 220, maxHp: 220, cargo: 0, maxCargo: 114, cls: 'STANDARD', stuck: false },
      { id: 6, owner: 0, x: 4, y: 3, hp: 220, maxHp: 220, cargo: 0, maxCargo: 114, cls: 'STANDARD', stuck: false },
      { id: 7, owner: 0, x: 4, y: 4, hp: 220, maxHp: 220, cargo: 0, maxCargo: 114, cls: 'STANDARD', stuck: false },
      { id: 8, owner: 0, x: 1, y: 2, hp: 220, maxHp: 220, cargo: 0, maxCargo: 114, cls: 'STANDARD', stuck: false },
      { id: 9, owner: 0, x: 2, y: 1, hp: 220, maxHp: 220, cargo: 0, maxCargo: 114, cls: 'STANDARD', stuck: false },
    ],
    enemies: [],
    visibleMask: visFog,
    sensedMask: visFog,
    revealedHazards: new Uint8Array(N),
    portalKnown: new Uint8Array(0),
    rock: new Uint8Array(N),
    hazard: new Uint8Array(N),
    oil: new Uint8Array(N),
    ore: new Int32Array(N),
    coins: new Int32Array(N),
    portalAt: new Int32Array(N).fill(-1),
    portals: [],
  });
  assert.equal(decSensor.upgrade, 'SENSOR', 'Igris should select SENSOR when >=9 rovers and fog/hazards require vision');

  // 3) CARGO Lv.1 on peaceful rich ore economy opener with >= 6 rovers
  const N24 = 24 * 24;
  const farOre = new Int32Array(N24);
  farOre[9 * 24 + 8] = 600;
  farOre[8 * 24 + 9] = 600;
  farOre[9 * 24 + 9] = 600;
  const decCargo = createBotController('igris').decide({
    me: 0,
    playersCount: 2,
    width: 24,
    height: 24,
    maxTurns: 300,
    turn: 20,
    config: createDefaultConfig({ width: 24, height: 24 }),
    vaults: [[1, 1], [22, 22]],
    players: [
      { bank: 400, alive: true, levels: { CARGO: 0, DRILL: 1, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
      { bank: 100, alive: true, levels: { CARGO: 1, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 } },
    ],
    myRovers: [
      { id: 1, owner: 0, x: 2, y: 2, hp: 100, maxHp: 100, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 2, owner: 0, x: 2, y: 3, hp: 100, maxHp: 100, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 3, owner: 0, x: 3, y: 2, hp: 100, maxHp: 100, cargo: 0, maxCargo: 140, cls: 'MINER', stuck: false },
      { id: 4, owner: 0, x: 3, y: 3, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 5, owner: 0, x: 4, y: 3, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
      { id: 6, owner: 0, x: 3, y: 4, hp: 100, maxHp: 100, cargo: 0, maxCargo: 60, cls: 'STANDARD', stuck: false },
    ],
    enemies: [],
    visibleMask: new Uint8Array(N24).fill(1),
    sensedMask: new Uint8Array(N24).fill(1),
    revealedHazards: new Uint8Array(N24),
    portalKnown: new Uint8Array(0),
    rock: new Uint8Array(N24),
    hazard: new Uint8Array(N24),
    oil: new Uint8Array(N24),
    ore: farOre,
    coins: new Int32Array(N24),
    portalAt: new Int32Array(N24).fill(-1),
    portals: [],
  });
  assert.equal(decCargo.upgrade, 'CARGO', 'Igris should select CARGO on peaceful rich ore opener with >=6 rovers');
});

import {
  aggregateStandings,
  formatBattleResultsCsv,
  runMapBattleSync,
} from './tournamentRunner';
import { BotProfileId } from './types';

test('tournamentRunner aggregates 2P and 4P map results, skips snapshot allocation, and exports valid CSV', () => {
  const subset = TOURNAMENT_MAPS.slice(0, 3); // m01, m02, m03
  const labels: Record<BotProfileId, string> = {
    igris: 'Igris',
    legend: 'Legend',
    legend_2: 'Legend 2.0',
    legend_3: 'Legend 3.0',
    conquest_heuristic: 'Conquest Heuristic',
    starter_python_plus: 'Starter Python+',
    starter_python: 'Starter Python',
    starter_cpp: 'Starter C++',
    omni_bot: 'Omni Bot',
    killer_bot: 'Killer Bot',
    killer_bot_2: 'Killer Bot 2.0',
    uno_v3: 'UNO v3',
    uno_v4: 'UNO v4',
    uno_v5: 'UNO v5',
    apex_bot: 'APEX / Killer 3.0',
  };

  const results2p = subset.map((spec) =>
    runMapBattleSync(spec, 2, 120, ['legend', 'starter_python'])
  );
  assert.equal(results2p.length, 3);
  for (let i = 0; i < subset.length; i++) {
    assert.equal(results2p[i].mapId, subset[i].id);
    assert.equal(results2p[i].players.length, 2);
    assert.ok(results2p[i].turnsPlayed > 0 && results2p[i].turnsPlayed <= 120);
  }

  const standings2p = aggregateStandings(results2p, 2, ['legend', 'starter_python'], labels);
  assert.equal(standings2p.length, 2);
  assert.equal(standings2p[0].wins + standings2p[0].ties + standings2p[0].losses, 3);
  assert.ok(standings2p[0].totalBank >= 0);

  const csv = formatBattleResultsCsv(results2p);
  const csvLines = csv.trim().split('\n');
  assert.equal(csvLines.length, 4);
  assert.ok(csvLines[0].includes('P0_Bank') && csvLines[0].includes('P1_Bank'));

  // Verify 4P batch summary + advanceWithBudget bounded execution
  const m01 = TOURNAMENT_MAPS[0];
  const sum4p = runMapBattleSync(m01, 4, 60, ['igris', 'legend', 'conquest_heuristic', 'starter_cpp']);
  assert.equal(sum4p.players.length, 4);
  assert.equal(sum4p.turnsPlayed, 60);

  const cfg = createDefaultConfig({ width: m01.width, height: m01.height, max_turns: 40 });
  const budgeted = new MatchSession(
    m01.id,
    cfg,
    m01.seed,
    [createBotController('legend'), createBotController('starter_python')],
    { recordSnapshots: false }
  );
  while (!budgeted.advanceWithBudget(10, 50)) {
    // loop until completion
  }
  assert.equal(budgeted.turns.length, 0, 'recordSnapshots: false must not retain turn snapshot arrays');
  assert.equal(budgeted.isFinished, true);
});

test('Kuldeep UNO v3, UNO v4, UNO v5, and APEX bots execute deterministic 2P and 4P matches cleanly', () => {
  const m01 = TOURNAMENT_MAPS[0];
  const cfg2p = createDefaultConfig({ width: m01.width, height: m01.height });

  for (const [a, b] of [
    ['uno_v3', 'uno_v4'],
    ['uno_v5', 'apex_bot'],
  ] as const) {
    const r1 = runMatch(m01.id, cfg2p, m01.seed, [
      createBotController(a),
      createBotController(b),
    ]);
    const r2 = runMatch(m01.id, cfg2p, m01.seed, [
      createBotController(a),
      createBotController(b),
    ]);
    assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
    assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
    assert.equal(r1.turns.length, r2.turns.length);
    assert.ok(r1.turns.length > 10);
  }

  const m09 = TOURNAMENT_MAPS[8];
  const cfg4p = createDefaultConfig({ width: m09.width, height: m09.height, max_turns: 80 });
  const r4p1 = runMatch(m09.id, cfg4p, m09.seed, [
    createBotController('uno_v3'),
    createBotController('uno_v4'),
    createBotController('uno_v5'),
    createBotController('apex_bot'),
  ]);
  const r4p2 = runMatch(m09.id, cfg4p, m09.seed, [
    createBotController('uno_v3'),
    createBotController('uno_v4'),
    createBotController('uno_v5'),
    createBotController('apex_bot'),
  ]);
  assert.equal(r4p1.finalPlayers.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(r4p1.finalPlayers[i].bank, r4p2.finalPlayers[i].bank);
  }
  assert.ok(r4p1.turns.length > 10);
});

test('Python uno_v5.py matches UNO v5 TypeScript bot decisions turn-for-turn on 2P and 4P maps', () => {
  const formatInit = (view: BotPerception): string => {
    const cfgEntries = Object.entries(view.config);
    const lines = [
      `INIT ${view.me} ${view.playersCount} ${view.width} ${view.height} ${view.maxTurns}`,
      `CONFIG ${cfgEntries.length}`,
      ...cfgEntries.map(([k, v]) => `${k} ${v}`),
      `VAULTS ${view.vaults.length}`,
      ...view.vaults.map(([vx, vy], p) => `${p} ${vx} ${vy}`),
      'END',
    ];
    return lines.join('\n') + '\n';
  };

  const formatTurn = (view: BotPerception): string => {
    const rovers = [...view.myRovers, ...view.enemies].sort((a, b) => a.id - b.id);
    const cells: string[] = [];
    for (let i = 0; i < view.width * view.height; i++) {
      if (!view.visibleMask[i]) continue;
      const t = view.rock[i]
        ? '#'
        : view.portalAt[i] >= 0
          ? 'P'
          : view.hazard[i] && (view.sensedMask[i] || view.revealedHazards[i])
            ? 'H'
            : view.oil[i]
              ? '~'
              : '.';
      cells.push(`${i % view.width} ${Math.trunc(i / view.width)} ${t} ${view.ore[i]} ${view.coins[i]}`);
    }
    const portals: string[] = [];
    for (let k = 0; k < view.portals.length; k++) {
      if (!view.portalKnown[k]) continue;
      const [a, b] = view.portals[k];
      portals.push(`${a % view.width} ${Math.trunc(a / view.width)} ${b % view.width} ${Math.trunc(b / view.width)}`);
    }
    return [
      `TURN ${view.turn}`,
      `PLAYERS ${view.players.length}`,
      ...view.players.map(
        (pl, q) =>
          `${q} ${pl.bank} ${pl.alive ? 1 : 0} ${pl.levels.CARGO} ${pl.levels.DRILL} ${pl.levels.ARMOR} ${pl.levels.WEAPON} ${pl.levels.SENSOR}`
      ),
      `ROVERS ${rovers.length}`,
      ...rovers.map((r) => `${r.id} ${r.owner} ${r.x} ${r.y} ${r.hp} ${r.cargo} ${r.cls} ${r.stuck ? 1 : 0}`),
      `CELLS ${cells.length}`,
      ...cells,
      `PORTALS ${portals.length}`,
      ...portals,
      'WARNINGS 0',
      'END',
    ].join('\n') + '\n';
  };

    const normalizeDecisions = (dec: { acts: Map<number, { kind: string; dir?: number; target?: number; amount?: number }>; spawn: string | null; upgrade: string | null }) => {
    const acts = [...dec.acts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([id, act]) => [id, act]);
    return JSON.stringify({ acts, spawn: dec.spawn, upgrade: dec.upgrade });
  };

  const parsePythonLine = (line: string) => {
    const parts = line.split(';').filter(Boolean);
    const turn = Number(parts[0]);
    const acts = new Map<number, { kind: string; dir?: number; target?: number; amount?: number }>();
    let spawn: string | null = null;
    let upgrade: string | null = null;
    const dirMap: Record<string, number> = { N: 0, E: 1, S: 2, W: 3 };
    for (let i = 1; i < parts.length; i++) {
      const tok = parts[i].split(' ');
      const op = tok[0];
      if (op === 'S') spawn = tok[1];
      else if (op === 'U') upgrade = tok[1];
      else if (op === 'M') acts.set(Number(tok[1]), { kind: 'M', dir: dirMap[tok[2]] });
      else if (op === 'A') acts.set(Number(tok[1]), { kind: 'A', target: Number(tok[2]) });
      else if (op === 'T') {
        const act: { kind: string; target?: number; amount?: number } = { kind: 'T', target: Number(tok[2]) };
        if (tok[3] !== undefined) act.amount = Number(tok[3]);
        acts.set(Number(tok[1]), act);
      }
      else if (op === 'X') acts.set(Number(tok[1]), { kind: 'X' });
      else if (op === 'R') acts.set(Number(tok[1]), { kind: 'R' });
    }
    return { turn, dec: { acts, spawn, upgrade } };
  };

  const verifyParity = (
    botId: BotProfileId,
    pyScript: string,
    mapIdx: number,
    playersCount: number,
    seat: number,
    botIds: BotProfileId[],
    maxTurns: number
  ) => {
    const spec = TOURNAMENT_MAPS[mapIdx];
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height, max_turns: maxTurns });
    const realBot = createBotController(botId);
    const transcript: string[] = [];
    const expected: Array<{ turn: number; serialized: string }> = [];
    let initialized = false;

    const spyBot: BotController = {
      id: botId,
      name: `${botId} Spy`,
      decide(view) {
        if (!initialized) {
          transcript.push(formatInit(view));
          initialized = true;
        }
        transcript.push(formatTurn(view));
        const dec = realBot.decide(view);
        expected.push({ turn: view.turn, serialized: normalizeDecisions(dec) });
        return dec;
      },
    };

    const bots = botIds.map((id, idx) => (idx === seat ? spyBot : createBotController(id)));
    runMatch(spec.id, cfg, spec.seed, bots);

    const stdout = execFileSync('python3', [pyScript], {
      input: transcript.join(''),
      encoding: 'utf8',
    });
    const outLines = stdout.trim().split(/\r?\n/);
    assert.equal(outLines[0], 'READY');
    assert.equal(outLines.length - 1, expected.length, `Turn count mismatch between TS and Python (${botId})`);

    for (let i = 0; i < expected.length; i++) {
      const parsed = parsePythonLine(outLines[i + 1]);
      assert.equal(parsed.turn, expected[i].turn, `Turn number mismatch at index ${i}`);
      assert.equal(
        normalizeDecisions(parsed.dec),
        expected[i].serialized,
        `Decision mismatch on ${botId} turn ${expected[i].turn} (${spec.id}, ${playersCount}P)`
      );
    }
  };

  // Full 300-turn 2P parity on m01 and 80-turn 4P parity on m09 for UNO v5, Legend 3.0, and Igris
  verifyParity('uno_v5', 'src/game/bots/KULDEEP/uno_v5.py', 0, 2, 0, ['uno_v5', 'starter_python'], 300);
  verifyParity('uno_v5', 'src/game/bots/KULDEEP/uno_v5.py', 8, 4, 2, ['uno_v3', 'uno_v4', 'uno_v5', 'apex_bot'], 80);
  verifyParity('legend_3', 'src/game/bots/MAHARGHYA/legend3.py', 0, 2, 0, ['legend_3', 'starter_python'], 300);
  verifyParity('legend_3', 'src/game/bots/MAHARGHYA/legend3.py', 8, 4, 2, ['uno_v5', 'igris', 'legend_3', 'apex_bot'], 80);
  verifyParity('igris', 'src/game/bots/MAHARGHYA/igris.py', 0, 2, 0, ['igris', 'starter_python'], 300);
  verifyParity('igris', 'src/game/bots/MAHARGHYA/igris.py', 8, 4, 1, ['legend_3', 'igris', 'uno_v5', 'apex_bot'], 80);
});

test('Legend 3.0 defeats Starter Python+, Conquest Heuristic, APEX, and UNO v5 with deterministic replays', () => {
  for (const mapId of ['m01', 'm06', 'm09']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    for (const opponent of ['starter_python_plus', 'conquest_heuristic', 'apex_bot'] as const) {
      const r1 = runMatch(spec.id, cfg, spec.seed, [
        createBotController('legend_3'),
        createBotController(opponent),
      ]);
      const r2 = runMatch(spec.id, cfg, spec.seed, [
        createBotController('legend_3'),
        createBotController(opponent),
      ]);
      assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
      assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
      assert.equal(r1.winner, 0, `${mapId}: Legend 3.0 should defeat ${opponent}`);
    }
  }
  for (const mapId of ['m01', 'm09']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const res = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend_3'),
      createBotController('uno_v5'),
    ]);
    assert.equal(res.winner, 0, `${mapId}: Legend 3.0 should defeat uno_v5`);
  }
});

test('createZipBytes produces valid archives for legend3.py, igris.py, and uno_v5.py executable by Python zipfile', () => {
  const bundles: Array<{ file: string; source: string }> = [
    { file: 'legend3.py', source: LEGEND3_PY_SOURCE },
    { file: 'igris.py', source: IGRIS_PY_SOURCE },
    { file: 'uno_v5.py', source: UNO_V5_PY_SOURCE },
  ];

  for (const { file, source } of bundles) {
    const zipBytes = createZipBytes([
      { name: 'bot.cmd', content: `python3 ${file}\n`, mode: 0o100755 },
      { name: file, content: source, mode: 0o100755 },
    ]);

    const pyVerifier = `
import io, subprocess, sys, tempfile, zipfile
expected_file = ${JSON.stringify(file)}
data = sys.stdin.buffer.read()
with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
    assert zf.testzip() is None, "CRC check failed"
    names = zf.namelist()
    assert names == ["bot.cmd", expected_file], names
    with tempfile.TemporaryDirectory() as d:
        zf.extractall(d)
        cmd = open(f"{d}/bot.cmd", "r", encoding="utf-8").read().strip().split()
        init_txt = (
            "INIT 0 2 12 12 300\\n"
            "CONFIG 28\\n"
            "spawn_cost 100\\nminer_cost 115\\ncarrier_cost 75\\nscout_cost 70\\n"
            "miner_hp 80\\nminer_cargo 140\\nminer_mine 200\\nminer_attack 50\\n"
            "carrier_hp 120\\ncarrier_cargo 300\\ncarrier_mine 0\\ncarrier_attack 50\\n"
            "scout_hp 60\\nscout_cargo 50\\nscout_mine 50\\nscout_attack 50\\n"
            "base_hp 100\\nbase_cargo 60\\nbase_mine 10\\nbase_attack 20\\n"
            "up_hp 40\\nup_cargo 30\\nup_mine 5\\nup_attack 10\\n"
            "up_cost_1 150\\nup_cost_2 300\\nup_cost_3 600\\nmax_level 3\\n"
            "VAULTS 2\\n0 1 1\\n1 10 10\\nEND\\n"
        )
        proc = subprocess.run(cmd, cwd=d, input=init_txt, text=True, capture_output=True, timeout=5)
        assert proc.returncode == 0, proc.stderr
        assert proc.stdout.strip() == "READY", proc.stdout
print("ZIP_OK")
`;
    const out = execFileSync('python3', ['-c', pyVerifier], {
      input: Buffer.from(zipBytes),
      encoding: 'utf8',
    });
    assert.equal(out.trim(), 'ZIP_OK', `ZIP execution failed for ${file}`);
  }
});

test('All 20 Advance Floating Portal maps generate disconnected floating islands linked exclusively by portals', () => {
  assert.equal(ADVANCE_MAPS.length, 20);
  for (const spec of ADVANCE_MAPS) {
    assert.equal(spec.category, 'advance', `${spec.id} must be under advance category`);
    assert.equal(spec.archetype, 'floating_portals', `${spec.id} must use floating_portals archetype`);
    assert.ok(ALL_MAPS.some((m) => m.id === spec.id), `${spec.id} must be registered in ALL_MAPS`);

    const cfg = buildConfigForSpec(spec);
    for (const players of [2, 4] as const) {
      const m = generateMap(cfg, players, spec.seed);
      assert.equal(m.sites.length, players, `${spec.id} (${players}P) vault count`);
      assert.ok(m.portals.length >= 2, `${spec.id} (${players}P) must have >= 2 portal pairs`);

      if (players === 2) {
        assert.equal(m.totalOre, spec.ore, `${spec.id} ore mismatch`);
        assert.equal(m.mineCount, spec.mines, `${spec.id} mines mismatch`);
        assert.equal(m.oilCount, spec.oil, `${spec.id} oil mismatch`);
        assert.equal(m.rockPct, spec.rock_pct, `${spec.id} rock_pct mismatch`);
      }

      const W = m.width;
      const H = m.height;
      const N = W * H;
      const idx = (x: number, y: number) => y * W + x;

      // 1) Land-only BFS from vault 0 must NOT reach any other player's vault (true floating islands)
      const landSeen = new Uint8Array(N);
      const s0 = idx(m.sites[0][0], m.sites[0][1]);
      const lq = [s0];
      landSeen[s0] = 1;
      for (let h = 0; h < lq.length; h++) {
        const c = lq[h];
        const x = c % W;
        const y = Math.trunc(c / W);
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
            const ni = idx(nx, ny);
            if (!m.rock[ni] && !landSeen[ni]) {
              landSeen[ni] = 1;
              lq.push(ni);
            }
          }
        }
      }
      for (let p = 1; p < players; p++) {
        const sp = idx(m.sites[p][0], m.sites[p][1]);
        assert.equal(landSeen[sp], 0, `${spec.id} (${players}P): vault ${p} must be separated by rock from vault 0`);
      }

      // 2) Portal-aware BFS from vault 0 must reach every vault and every open tile
      const portalSeen = new Uint8Array(N);
      const pq = [s0];
      portalSeen[s0] = 1;
      for (let h = 0; h < pq.length; h++) {
        const c = pq[h];
        const x = c % W;
        const y = Math.trunc(c / W);
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
            const ni = idx(nx, ny);
            if (!m.rock[ni] && !portalSeen[ni]) {
              portalSeen[ni] = 1;
              pq.push(ni);
            }
          }
        }
        const pIdx = m.portalAt[c];
        if (pIdx >= 0) {
          const [pa, pb] = m.portals[pIdx];
          const dst = pa === c ? pb : pa;
          if (!m.rock[dst] && !portalSeen[dst]) {
            portalSeen[dst] = 1;
            pq.push(dst);
          }
        }
      }
      for (let p = 0; p < players; p++) {
        const sp = idx(m.sites[p][0], m.sites[p][1]);
        assert.equal(portalSeen[sp], 1, `${spec.id} (${players}P): vault ${p} must be reachable via portals`);
      }
      for (let i = 0; i < N; i++) {
        if (!m.rock[i]) {
          assert.equal(portalSeen[i], 1, `${spec.id} (${players}P): open cell ${i} must be reachable via portals`);
        }
      }
    }
  }

  // Verify live match execution triggers real portal warps & deterministic replays
  const a01 = ADVANCE_MAPS[0];
  const cfg = buildConfigForSpec(a01);
  const r1 = runMatch(a01.id, cfg, a01.seed, [
    createBotController('legend_3'),
    createBotController('igris'),
  ]);
  const r2 = runMatch(a01.id, cfg, a01.seed, [
    createBotController('legend_3'),
    createBotController('igris'),
  ]);
  assert.equal(r1.finalPlayers[0].bank, r2.finalPlayers[0].bank);
  assert.equal(r1.finalPlayers[1].bank, r2.finalPlayers[1].bank);
  const warpCount = r1.turns.reduce(
    (sum, t) => sum + t.events.filter((ev) => ev.type === 'warp').length,
    0
  );
  assert.ok(warpCount > 20, `Expected active portal traversal on ${a01.id}, got ${warpCount} warps`);
});

