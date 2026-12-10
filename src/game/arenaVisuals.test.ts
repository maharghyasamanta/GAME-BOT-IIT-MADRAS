import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeRoverFacingRadians,
  getOreCrystalCount,
  getTileCrystals,
  tileHash,
} from './arenaVisuals';
import { generateMap } from './mapGen';
import { createDefaultConfig, TOURNAMENT_MAPS } from './maps';
import { Rover, TurnSnapshot } from './types';

test('getOreCrystalCount scales crystal shard count from 0 to 5 based on ore density', () => {
  assert.equal(getOreCrystalCount(0), 0);
  assert.equal(getOreCrystalCount(25), 1);
  assert.equal(getOreCrystalCount(80), 2);
  assert.equal(getOreCrystalCount(130), 3);
  assert.equal(getOreCrystalCount(190), 4);
  assert.equal(getOreCrystalCount(260), 5);
});

test('getTileCrystals produces deterministic shard layouts per tile coordinate', () => {
  const c1 = getTileCrystals(7, 9, 180);
  const c2 = getTileCrystals(7, 9, 180);
  const cOther = getTileCrystals(8, 9, 180);

  assert.equal(c1.length, 4);
  assert.deepEqual(c1, c2);
  assert.notDeepEqual(c1[0], cOther[0]);
  assert.equal(tileHash(4, 5, 1), tileHash(4, 5, 1));
});

test('computeRoverFacingRadians derives cardinal angle from movement and combat events', () => {
  const spec = TOURNAMENT_MAPS[0];
  const cfg = createDefaultConfig({ width: spec.width, height: spec.height });
  const map = generateMap(cfg, 2, spec.seed);

  const baseRover: Rover = {
    id: 10,
    owner: 0,
    x: 5,
    y: 5,
    hp: 100,
    maxHp: 100,
    cargo: 0,
    maxCargo: 60,
    cls: 'MINER',
    stuck: false,
  };

  const makeSnap = (turn: number, rovers: Rover[], events: TurnSnapshot['events'] = []): TurnSnapshot => ({
    turn,
    rovers,
    ore: new Int32Array(map.width * map.height),
    coins: new Int32Array(map.width * map.height),
    hazard: new Uint8Array(map.width * map.height),
    players: [],
    events,
    visibleMasks: [],
    sensedMasks: [],
    revealedMasks: [],
  });

  // Moved East from (4,5) to (5,5) -> PI / 2
  const prevEast = makeSnap(1, [{ ...baseRover, x: 4, y: 5 }]);
  const curEast = makeSnap(2, [baseRover]);
  assert.equal(computeRoverFacingRadians(baseRover, prevEast, curEast, map), Math.PI / 2);

  // Moved North from (5,6) to (5,5) -> 0
  const prevNorth = makeSnap(1, [{ ...baseRover, x: 5, y: 6 }]);
  const curNorth = makeSnap(2, [baseRover]);
  assert.equal(computeRoverFacingRadians(baseRover, prevNorth, curNorth, map), 0);

  // Attacked target to West (4,5) -> -PI / 2
  const targetRover: Rover = { ...baseRover, id: 22, owner: 1, x: 4, y: 5 };
  const curAtk = makeSnap(
    2,
    [baseRover, targetRover],
    [{ type: 'atk', roverId: 10, targetId: 22, owner: 0 }]
  );
  assert.equal(computeRoverFacingRadians(baseRover, prevEast, curAtk, map), -Math.PI / 2);
});
