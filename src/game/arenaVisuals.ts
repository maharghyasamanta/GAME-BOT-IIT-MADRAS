import { GeneratedMap, Rover, TurnSnapshot } from './types';

export interface CrystalShardSpec {
  offsetX: number; // -0.32 .. 0.32 of cell
  offsetY: number; // -0.32 .. 0.32 of cell
  angle: number;   // radians
  length: number;  // 0.22 .. 0.36 of cell
  width: number;   // 0.10 .. 0.15 of cell
}

/**
 * Deterministic 32-bit hash for tile coordinates so visual micro-details
 * (crystal placement, rock speckles) never flicker across turns.
 */
export function tileHash(x: number, y: number, salt = 0): number {
  let h = (x * 374761393 + y * 668265263 + salt * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Maps tile ore amount to 0..5 visual crystal shards matching the reference visualizer.
 */
export function getOreCrystalCount(oreAmount: number): number {
  if (oreAmount <= 0) return 0;
  if (oreAmount <= 45) return 1;
  if (oreAmount <= 95) return 2;
  if (oreAmount <= 155) return 3;
  if (oreAmount <= 215) return 4;
  return 5;
}

const CRYSTAL_ANCHORS: ReadonlyArray<ReadonlyArray<[number, number]>> = [
  [],
  [[0, 0]],
  [
    [-0.17, 0.03],
    [0.17, -0.03],
  ],
  [
    [-0.2, 0.08],
    [0.0, -0.14],
    [0.2, 0.06],
  ],
  [
    [-0.2, -0.12],
    [0.18, -0.12],
    [-0.16, 0.15],
    [0.18, 0.14],
  ],
  [
    [-0.22, -0.14],
    [0.21, -0.14],
    [0.0, 0.0],
    [-0.2, 0.17],
    [0.21, 0.16],
  ],
];

export function getTileCrystals(x: number, y: number, oreAmount: number): CrystalShardSpec[] {
  const count = getOreCrystalCount(oreAmount);
  if (count === 0) return [];
  const anchors = CRYSTAL_ANCHORS[count];
  const shards: CrystalShardSpec[] = [];

  for (let s = 0; s < count; s++) {
    const h = tileHash(x, y, s + 1);
    const jx = (((h & 0xff) / 255) - 0.5) * 0.07;
    const jy = ((((h >>> 8) & 0xff) / 255) - 0.5) * 0.07;
    const angle = ((((h >>> 16) & 0xff) / 255) - 0.5) * 0.65;
    const lenScale = 0.25 + (((h >>> 24) & 0xff) / 255) * 0.09;
    const widScale = 0.11 + (((h >>> 12) & 0x3f) / 63) * 0.035;

    shards.push({
      offsetX: anchors[s][0] + jx,
      offsetY: anchors[s][1] + jy,
      angle,
      length: lenScale,
      width: widScale,
    });
  }
  return shards;
}

/**
 * Returns cardinal facing angle in radians:
 * 0 = North (-Y), PI/2 = East (+X), PI = South (+Y), -PI/2 = West (-X)
 */
export function computeRoverFacingRadians(
  rover: Rover,
  prevSnapshot: TurnSnapshot | null,
  currentSnapshot: TurnSnapshot,
  map: GeneratedMap
): number {
  // 1. Check if rover attacked or transferred to a target on this turn
  for (const ev of currentSnapshot.events) {
    if ((ev.type === 'atk' || ev.type === 'xfer') && ev.roverId === rover.id) {
      const target =
        currentSnapshot.rovers.find((r) => r.id === ev.targetId) ??
        prevSnapshot?.rovers.find((r) => r.id === ev.targetId);
      if (target) {
        const dx = target.x - rover.x;
        const dy = target.y - rover.y;
        if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) {
          return dx > 0 ? Math.PI / 2 : -Math.PI / 2;
        }
        if (dy !== 0) {
          return dy > 0 ? Math.PI : 0;
        }
      }
    }
  }

  // 2. Compare against previous turn snapshot position
  if (prevSnapshot) {
    const prev = prevSnapshot.rovers.find((r) => r.id === rover.id);
    if (prev && (prev.x !== rover.x || prev.y !== rover.y)) {
      const dx = rover.x - prev.x;
      const dy = rover.y - prev.y;
      if (Math.abs(dx) >= Math.abs(dy)) {
        return dx > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      return dy > 0 ? Math.PI : 0;
    }
  }

  // 3. Default orientation based on rover class/spawn side relative to arena center
  const site = map.sites[rover.owner];
  if (site) {
    const [, vy] = site;
    return vy < map.height / 2 ? Math.PI : 0;
  }
  return Math.PI;
}
