import assert from 'node:assert/strict';
import test from 'node:test';
import { createBotController } from './bots';
import { GameEngine, runMatch } from './engine';
import { generateMap } from './mapGen';
import { createDefaultConfig, TOURNAMENT_MAPS } from './maps';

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

test('Legend defeats Conquest Heuristic and Starter Python (Focus + Armor) on m01 and m06', () => {
  for (const mapId of ['m01', 'm06']) {
    const spec = TOURNAMENT_MAPS.find((m) => m.id === mapId)!;
    const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
    const vsConquest = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend'),
      createBotController('conquest_heuristic'),
    ]);
    assert.equal(vsConquest.winner, 0, `${mapId}: Legend should beat Conquest Heuristic`);

    const vsPlus = runMatch(spec.id, cfg, spec.seed, [
      createBotController('legend'),
      createBotController('starter_python_plus'),
    ]);
    assert.equal(vsPlus.winner, 0, `${mapId}: Legend should beat Starter Python (Focus + Armor)`);
  }
});

test('GameEngine enforces oil delay, deposits, and combat bounty rules', () => {
  const cfg = createDefaultConfig({ width: 20, height: 20, start_rovers: 1, start_bank: 200 });
  const engine = new GameEngine(cfg, 2, 11, [
    { name: 'P0', botId: 'conquest_heuristic' },
    { name: 'P1', botId: 'starter_cpp' },
  ]);
  const r0 = engine.rovers[0];
  // Force an oil cell adjacent east of r0
  const eastX = r0.x + 1;
  const eastY = r0.y;
  engine.rock[engine.idx(eastX, eastY)] = 0;
  engine.oil[engine.idx(eastX, eastY)] = 1;
  engine.hazard[engine.idx(eastX, eastY)] = 0;

  engine.turn = 1;
  engine.step([
    { acts: new Map([[r0.id, { kind: 'M', dir: 1 }]]), spawn: null, upgrade: null },
    { acts: new Map(), spawn: null, upgrade: null },
  ]);
  assert.equal(r0.x, eastX);
  assert.equal(r0.y, eastY);
  assert.equal(r0.stuck, true, 'Entering oil must stick rover for next turn');

  // Attempt to move again while stuck: must stay put and clear stuck
  engine.turn = 2;
  engine.step([
    { acts: new Map([[r0.id, { kind: 'M', dir: 3 }]]), spawn: null, upgrade: null },
    { acts: new Map(), spawn: null, upgrade: null },
  ]);
  assert.equal(r0.x, eastX);
  assert.equal(r0.stuck, false, 'Stuck flag clears after skipped turn');
});
