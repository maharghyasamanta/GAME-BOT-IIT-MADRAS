import { GameConfig, GeneratedMap, MapArchetype, MapSymmetry } from './types';

export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const DIR_CHARS = ['N', 'E', 'S', 'W'] as const;

const MASK64 = 0xffffffffffffffffn;
const MUL_SEED = 0x2545f4914f6cdd1dn;
const INC = 0x9e3779b97f4a7c15n;
const MUL1 = 0xbf58476d1ce4e5b9n;
const MUL2 = 0x94d049bb133111ebn;

/**
 * Exact 64-bit SplitMix64 port of Config::Rng in config.hpp.
 * Guarantees bit-for-bit identical tournament maps across platforms.
 */
export class SplitMix64 {
  private s: bigint;

  constructor(seed: number | bigint) {
    const s0 = BigInt(seed) & MASK64;
    this.s = (s0 * MUL_SEED + INC) & MASK64;
  }

  next(): bigint {
    this.s = (this.s + INC) & MASK64;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * MUL1) & MASK64;
    z = ((z ^ (z >> 27n)) * MUL2) & MASK64;
    return (z ^ (z >> 31n)) & MASK64;
  }

  range(lo: number, hi: number): number {
    const span = BigInt(Math.max(1, hi - lo + 1));
    return lo + Number(this.next() % span);
  }

  pct(): number {
    return this.range(0, 99);
  }
}

export function getOrbit(
  x: number,
  y: number,
  W: number,
  H: number,
  P: number,
  symmetry: MapSymmetry = 'rotational'
): Array<[number, number]> {
  if (P === 4) {
    return [
      [x, y],
      [W - 1 - x, y],
      [W - 1 - x, H - 1 - y],
      [x, H - 1 - y],
    ];
  }
  if (P === 1) {
    return [[x, y]];
  }
  switch (symmetry) {
    case 'horizontal':
      return [
        [x, y],
        [W - 1 - x, y],
      ];
    case 'vertical':
      return [
        [x, y],
        [x, H - 1 - y],
      ];
    case 'diagonal':
      if (W === H) {
        return [
          [x, y],
          [W - 1 - y, H - 1 - x],
        ];
      }
      return [
        [x, y],
        [W - 1 - x, H - 1 - y],
      ];
    case 'quad':
      return [
        [x, y],
        [W - 1 - x, y],
        [W - 1 - x, H - 1 - y],
        [x, H - 1 - y],
      ];
    case 'asymmetric':
      return [[x, y]];
    case 'rotational':
    default:
      return [
        [x, y],
        [W - 1 - x, H - 1 - y],
      ];
  }
}

export function generateMap(cfg: GameConfig, players: number, seed: number): GeneratedMap {
  if (players !== 1 && players !== 2 && players !== 4) {
    throw new Error('Supported player counts: 1, 2, 4');
  }
  const useLegacy =
    (!cfg.archetype || cfg.archetype === 'tournament') &&
    (!cfg.symmetry || cfg.symmetry === 'rotational');

  const rng = new SplitMix64(seed);
  if (useLegacy) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const map = tryGenerate(cfg, players, seed, rng);
      if (map) return map;
    }
    throw new Error(`Map generation failed for seed=${seed} (${cfg.width}x${cfg.height})`);
  }

  const effectiveSymmetry: MapSymmetry =
    players === 4 && cfg.symmetry !== 'asymmetric' ? 'quad' : (cfg.symmetry ?? 'rotational');
  const effectiveArchetype: MapArchetype = cfg.archetype ?? 'standard';

  for (let attempt = 0; attempt < 40; attempt++) {
    const map = tryGenerateExtended(cfg, players, seed, rng, effectiveSymmetry, effectiveArchetype);
    if (map) return map;
  }
  throw new Error(
    `Extended map generation failed for seed=${seed} (${cfg.width}x${cfg.height}, ${effectiveArchetype}/${effectiveSymmetry})`
  );
}

function tryGenerate(cfg: GameConfig, P: number, seed: number, rng: SplitMix64): GeneratedMap | null {
  const W = cfg.width;
  const H = cfg.height;
  const N = W * H;
  let rock = new Uint8Array(N);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const portals: Array<[number, number]> = [];

  const idx = (x: number, y: number) => y * W + x;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;

  const canonical = (x: number, y: number) => {
    const me = idx(x, y);
    for (const [a, b] of getOrbit(x, y, W, H, P)) {
      if (idx(a, b) < me) return false;
    }
    return true;
  };

  const setOrbit = (grid: Uint8Array, x: number, y: number, v: number) => {
    for (const [a, b] of getOrbit(x, y, W, H, P)) {
      if (inb(a, b)) grid[idx(a, b)] = v;
    }
  };

  // 1. Noise + 3 cellular-automaton smoothing iterations
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (canonical(x, y)) {
        setOrbit(rock, x, y, rng.pct() < cfg.rock_pct ? 1 : 0);
      }
    }
  }
  for (let it = 0; it < 3; it++) {
    const nxt = new Uint8Array(rock);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx !== 0 || dy !== 0) && inb(x + dx, y + dy)) {
              c += rock[idx(x + dx, y + dy)];
            }
          }
        }
        if (c >= 5) nxt[idx(x, y)] = 1;
        else if (c <= 3) nxt[idx(x, y)] = 0;
      }
    }
    rock = nxt;
  }

  // 2. Vault sites near corners
  const vx = Math.trunc(W / 6) + rng.range(0, Math.max(0, Math.trunc(W / 12)));
  const vy = Math.trunc(H / 6) + rng.range(0, Math.max(0, Math.trunc(H / 12)));
  const allSites = getOrbit(vx, vy, W, H, P);
  const sites = P === 1 ? [allSites[0]] : allSites;
  const cx = Math.trunc(W / 2);
  const cy = Math.trunc(H / 2);

  const clearDisc = (x0: number, y0: number, r2: number) => {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dy * dy <= r2 && inb(x0 + dx, y0 + dy)) {
          setOrbit(rock, x0 + dx, y0 + dy, 0);
        }
      }
    }
  };
  clearDisc(vx, vy, 5);
  clearDisc(cx, cy, 5);

  // 3. Guaranteed 2-wide corridor vault -> centre
  for (let x = vx, y = vy; x !== cx || y !== cy; ) {
    const rx = Math.abs(cx - x);
    const ry = Math.abs(cy - y);
    if (rng.range(1, rx + ry) <= rx) {
      x += cx > x ? 1 : -1;
    } else {
      y += cy > y ? 1 : -1;
    }
    setOrbit(rock, x, y, 0);
    if (inb(x + 1, y)) setOrbit(rock, x + 1, y, 0);
    if (inb(x, y + 1)) setOrbit(rock, x, y + 1, 0);
  }

  // 4. Fill unreachable pockets; every vault must be reachable
  const seen = new Uint8Array(N);
  const q: number[] = [idx(vx, vy)];
  seen[q[0]] = 1;
  for (let h = 0; h < q.length; h++) {
    const cur = q[h];
    const x = cur % W;
    const y = Math.trunc(cur / W);
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (inb(nx, ny)) {
        const ni = idx(nx, ny);
        if (!rock[ni] && !seen[ni]) {
          seen[ni] = 1;
          q.push(ni);
        }
      }
    }
  }
  for (const [sx, sy] of allSites) {
    if (!seen[idx(sx, sy)]) return null;
  }
  for (let i = 0; i < N; i++) {
    if (!rock[i] && !seen[i]) rock[i] = 1;
  }

  const nearVault = (x: number, y: number, r2: number) => {
    for (const [sx, sy] of allSites) {
      if ((x - sx) * (x - sx) + (y - sy) * (y - sy) <= r2) return true;
    }
    return false;
  };

  // 5. Ore clusters
  const acc = new Int32Array(N);
  const addCluster = (x0: number, y0: number, r: number, peak: number) => {
    const R2 = (r + 1) * (r + 1);
    for (const [ox, oy] of getOrbit(x0, y0, W, H, P)) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const d2 = dx * dx + dy * dy;
          const x = ox + dx;
          const y = oy + dy;
          if (d2 <= r * r + r && inb(x, y)) {
            acc[idx(x, y)] += Math.trunc((peak * (R2 - d2)) / R2);
          }
        }
      }
    }
  };

  for (let k = 0; k < cfg.ore_clusters; k++) {
    for (let tries = 0; tries < 60; tries++) {
      const x = rng.range(0, W - 1);
      const y = rng.range(0, H - 1);
      if (rock[idx(x, y)] || nearVault(x, y, 25)) continue;
      // Match x86_64 GCC right-to-left argument evaluation order in C++ add_cluster(...)
      const peak = Math.trunc((cfg.ore_peak * rng.range(60, 100)) / 100);
      const rad = rng.range(2, 4);
      addCluster(x, y, rad, peak);
      break;
    }
  }
  addCluster(cx, cy, 4, Math.trunc((cfg.ore_peak * 13) / 10));
  const homeOy = rng.range(2, 4);
  const homeOx = rng.range(3, 5);
  addCluster(vx + homeOx, vy + homeOy, 2, Math.trunc(cfg.ore_peak / 2));

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!canonical(x, y)) continue;
      const noise = rng.range(70, 100);
      const sprinkle = rng.pct() < 4 ? rng.range(10, 40) : 0;
      for (const [a, b] of getOrbit(x, y, W, H, P)) {
        const i = idx(a, b);
        ore[i] = rock[i] ? 0 : Math.min(400, Math.trunc((acc[i] * noise) / 100) + sprinkle);
      }
    }
  }
  for (const [sx, sy] of allSites) {
    ore[idx(sx, sy)] = 0;
  }

  // 6. Oil patches
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!canonical(x, y) || rock[idx(x, y)] || nearVault(x, y, 20) || rng.pct() >= cfg.oil_pct) continue;
      setOrbit(oil, x, y, 1);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (rng.pct() < 55 && inb(nx, ny) && !rock[idx(nx, ny)] && !nearVault(nx, ny, 20)) {
          setOrbit(oil, nx, ny, 1);
        }
      }
    }
  }
  for (let i = 0; i < N; i++) {
    if (rock[i]) oil[i] = 0;
  }

  // 7. Portal pairs
  const manhattan = (x1: number, y1: number, x2: number, y2: number) => Math.abs(x1 - x2) + Math.abs(y1 - y2);
  for (let k = 0; k < cfg.portal_pairs; k++) {
    for (let tries = 0; tries < 400; tries++) {
      const ax = rng.range(0, W - 1);
      const ay = rng.range(0, H - 1);
      const bx = rng.range(0, W - 1);
      const by = rng.range(0, H - 1);
      if (manhattan(ax, ay, bx, by) < Math.trunc((W + H) / 3)) continue;
      const oa = getOrbit(ax, ay, W, H, P);
      const ob = getOrbit(bx, by, W, H, P);
      const cells = new Set<number>();
      for (const pt of oa) cells.add(idx(pt[0], pt[1]));
      for (const pt of ob) cells.add(idx(pt[0], pt[1]));
      if (cells.size !== oa.length + ob.length) continue;

      let ok = true;
      const cellArr = Array.from(cells).sort((a, b) => a - b);
      for (let i = 0; i < cellArr.length && ok; i++) {
        for (let j = i + 1; j < cellArr.length; j++) {
          const c1 = cellArr[i];
          const c2 = cellArr[j];
          if (manhattan(c1 % W, Math.trunc(c1 / W), c2 % W, Math.trunc(c2 / W)) < 4) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) continue;

      for (const c of cellArr) {
        const x = c % W;
        const y = Math.trunc(c / W);
        if (rock[c] || oil[c] || portalAt[c] >= 0 || nearVault(x, y, 36)) {
          ok = false;
          break;
        }
        for (const [pa, pb] of portals) {
          if (
            manhattan(x, y, pa % W, Math.trunc(pa / W)) < 4 ||
            manhattan(x, y, pb % W, Math.trunc(pb / W)) < 4
          ) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
      }
      if (!ok) continue;

      for (let p = 0; p < oa.length; p++) {
        const a = idx(oa[p][0], oa[p][1]);
        const b = idx(ob[p][0], ob[p][1]);
        const pIdx = portals.length;
        portalAt[a] = pIdx;
        portalAt[b] = pIdx;
        portals.push([a, b]);
        ore[a] = 0;
        ore[b] = 0;
      }
      break;
    }
  }

  // 8. Concealed mines
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (canonical(x, y) && !rock[idx(x, y)] && !nearVault(x, y, 16) && rng.pct() < cfg.hazard_pct) {
        let clear = true;
        for (const [a, b] of getOrbit(x, y, W, H, P)) {
          const c = idx(a, b);
          if (oil[c] || portalAt[c] >= 0) {
            clear = false;
            break;
          }
        }
        if (clear) setOrbit(hazard, x, y, 1);
      }
    }
  }

  let totalOre = 0;
  let rockCount = 0;
  let mineCount = 0;
  let oilCount = 0;
  for (let i = 0; i < N; i++) {
    totalOre += ore[i];
    if (rock[i]) rockCount++;
    if (hazard[i]) mineCount++;
    if (oil[i]) oilCount++;
  }

  return {
    width: W,
    height: H,
    seed,
    players: P,
    symmetry: 'rotational',
    archetype: 'tournament',
    rock,
    hazard,
    oil,
    ore,
    portalAt,
    portals,
    sites,
    totalOre,
    rockCount,
    rockPct: Math.round((rockCount * 1000) / N) / 10,
    mineCount,
    oilCount,
  };
}

/**
 * Extended deterministic generator supporting all symmetric (rotational, horizontal,
 * vertical, diagonal, quad) and asymmetric 1v1 map archetypes.
 */
function tryGenerateExtended(
  cfg: GameConfig,
  P: number,
  seed: number,
  rng: SplitMix64,
  symmetry: MapSymmetry,
  archetype: MapArchetype
): GeneratedMap | null {
  const W = cfg.width;
  const H = cfg.height;
  const N = W * H;
  const cx = Math.trunc(W / 2);
  const cy = Math.trunc(H / 2);

  let rock = new Uint8Array(N);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const portals: Array<[number, number]> = [];

  const idx = (x: number, y: number) => y * W + x;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const manhattan = (x1: number, y1: number, x2: number, y2: number) => Math.abs(x1 - x2) + Math.abs(y1 - y2);

  const orbit = (x: number, y: number) => getOrbit(x, y, W, H, P, symmetry);
  const canonical = (x: number, y: number) => {
    const me = idx(x, y);
    for (const [a, b] of orbit(x, y)) {
      if (idx(a, b) < me) return false;
    }
    return true;
  };
  const setOrbit = (grid: Uint8Array, x: number, y: number, v: number) => {
    for (const [a, b] of orbit(x, y)) {
      if (inb(a, b)) grid[idx(a, b)] = v;
    }
  };
  const clearDiscRaw = (x0: number, y0: number, r2: number, useSym: boolean) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (dx * dx + dy * dy <= r2 && inb(x0 + dx, y0 + dy)) {
          if (useSym) setOrbit(rock, x0 + dx, y0 + dy, 0);
          else rock[idx(x0 + dx, y0 + dy)] = 0;
        }
      }
    }
  };
  const setDiscRaw = (x0: number, y0: number, r2: number, val: number, useSym: boolean) => {
    const r = Math.ceil(Math.sqrt(r2));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r2 && inb(x0 + dx, y0 + dy)) {
          if (useSym) setOrbit(rock, x0 + dx, y0 + dy, val);
          else rock[idx(x0 + dx, y0 + dy)] = val;
        }
      }
    }
  };
  const carveLine = (x0: number, y0: number, x1: number, y1: number, wide: boolean, useSym: boolean) => {
    let x = x0;
    let y = y0;
    while (x !== x1 || y !== y1) {
      const rx = Math.abs(x1 - x);
      const ry = Math.abs(y1 - y);
      if (rng.range(1, Math.max(1, rx + ry)) <= rx) {
        x += x1 > x ? 1 : -1;
      } else {
        y += y1 > y ? 1 : -1;
      }
      if (useSym) {
        setOrbit(rock, x, y, 0);
        if (wide && inb(x + 1, y)) setOrbit(rock, x + 1, y, 0);
        if (wide && inb(x, y + 1)) setOrbit(rock, x, y + 1, 0);
      } else {
        rock[idx(x, y)] = 0;
        if (wide && inb(x + 1, y)) rock[idx(x + 1, y)] = 0;
        if (wide && inb(x, y + 1)) rock[idx(x, y + 1)] = 0;
      }
    }
  };

  // 1. Choose vault sites depending on symmetry & archetype
  let sites: Array<[number, number]> = [];
  if (symmetry === 'asymmetric') {
    if (P === 1) {
      sites = [[Math.max(2, Math.trunc(W / 6)), Math.max(2, Math.trunc(H / 6))]];
    } else if (P === 4) {
      sites = [
        [2 + rng.range(0, 2), 2 + rng.range(0, 2)],
        [W - 3 - rng.range(0, 2), 2 + rng.range(0, 3)],
        [W - 3 - rng.range(0, 3), H - 3 - rng.range(0, 2)],
        [2 + rng.range(0, 3), H - 3 - rng.range(0, 2)],
      ];
    } else if (archetype === 'asymmetric_siege') {
      const s0: [number, number] = [
        Math.max(3, Math.trunc(W / 6)) + rng.range(0, 2),
        Math.max(3, Math.trunc(H / 6)) + rng.range(0, 2),
      ];
      const s1: [number, number] = [
        Math.min(W - 4, W - 1 - Math.max(3, Math.trunc(W / 5)) + rng.range(-1, 1)),
        Math.min(H - 4, H - 1 - Math.max(3, Math.trunc(H / 5)) + rng.range(-1, 1)),
      ];
      sites = [s0, s1];
    } else if (archetype === 'asymmetric_rich_vs_close') {
      const s0: [number, number] = [2 + rng.range(0, 2), 2 + rng.range(0, 2)];
      const s1: [number, number] = [
        Math.min(W - 3, cx + Math.max(4, Math.trunc(W / 6)) + rng.range(0, 2)),
        Math.max(2, Math.min(H - 3, cy + rng.range(-Math.trunc(H / 6), Math.trunc(H / 6)))),
      ];
      sites = [s0, s1];
    } else {
      // Varied asymmetric placements (corner vs edge-mid, off-diagonal, top vs bottom-right, etc.)
      const layout = rng.range(0, 3);
      let s0: [number, number];
      let s1: [number, number];
      if (layout === 0) {
        s0 = [2 + rng.range(0, Math.max(1, Math.trunc(W / 8))), 2 + rng.range(0, Math.max(1, Math.trunc(H / 8)))];
        s1 = [W - 3 - rng.range(0, Math.max(1, Math.trunc(W / 6))), Math.max(3, Math.min(H - 4, cy + rng.range(-2, 2)))];
      } else if (layout === 1) {
        s0 = [2 + rng.range(0, 2), Math.max(3, Math.min(H - 4, cy + rng.range(-2, 2)))];
        s1 = [Math.max(3, Math.min(W - 4, cx + rng.range(-2, 3))), H - 3 - rng.range(0, 2)];
      } else if (layout === 2) {
        s0 = [Math.max(3, Math.trunc(W / 5)) + rng.range(0, 2), 2 + rng.range(0, 2)];
        s1 = [W - 3 - rng.range(0, 2), H - 3 - rng.range(0, Math.max(1, Math.trunc(H / 5)))];
      } else {
        s0 = [2 + rng.range(0, Math.max(1, Math.trunc(W / 7))), H - 3 - rng.range(0, Math.max(1, Math.trunc(H / 7)))];
        s1 = [W - 3 - rng.range(0, Math.max(1, Math.trunc(W / 7))), 2 + rng.range(0, Math.max(1, Math.trunc(H / 7)))];
      }
      if (manhattan(s0[0], s0[1], s1[0], s1[1]) < Math.max(8, Math.trunc((W + H) / 3))) {
        s1 = [W - 3, H - 3];
      }
      sites = [s0, s1];
    }
  } else {
    let vx: number;
    let vy: number;
    if (archetype === 'vault_brawl') {
      vx = Math.max(2, Math.trunc(W / 4) + rng.range(-1, 1));
      vy = Math.max(2, Math.trunc(H / 4) + rng.range(-1, 1));
    } else if (symmetry === 'horizontal') {
      vx = Math.max(2, Math.min(cx - 4, Math.trunc(W / 6) + rng.range(0, Math.max(0, Math.trunc(W / 14)))));
      vy = Math.max(2, Math.min(H - 3, Math.trunc(H / 4) + rng.range(0, Math.max(0, Math.trunc(H / 2)))));
    } else if (symmetry === 'vertical') {
      vx = Math.max(2, Math.min(W - 3, Math.trunc(W / 4) + rng.range(0, Math.max(0, Math.trunc(W / 2)))));
      vy = Math.max(2, Math.min(cy - 4, Math.trunc(H / 6) + rng.range(0, Math.max(0, Math.trunc(H / 14)))));
    } else if (symmetry === 'diagonal') {
      vx = Math.max(2, Math.min(Math.trunc(W / 3), Math.trunc(W / 6) + rng.range(0, Math.max(0, Math.trunc(W / 12)))));
      vy = Math.max(2, Math.min(Math.trunc(H / 3), Math.trunc(H / 6) + rng.range(0, Math.max(0, Math.trunc(H / 12)))));
    } else {
      vx = Math.max(2, Math.min(cx - 3, Math.trunc(W / 6) + rng.range(0, Math.max(0, Math.trunc(W / 12)))));
      vy = Math.max(2, Math.min(cy - 3, Math.trunc(H / 6) + rng.range(0, Math.max(0, Math.trunc(H / 12)))));
    }
    const orb = orbit(vx, vy);
    if (P === 1) {
      sites = [orb[0]];
    } else if (P === 2 && symmetry === 'quad') {
      sites = [orb[0], orb[2]];
    } else {
      sites = orb.slice(0, P);
    }
  }

  // Ensure all sites are well separated
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      if (manhattan(sites[i][0], sites[i][1], sites[j][0], sites[j][1]) < 6) {
        return null;
      }
    }
  }

  const useSym = symmetry !== 'asymmetric';

  // 2. Build archetype-specific terrain
  const applyCA = (iterations: number, rockPct: number) => {
    if (rockPct <= 0) return;
    const effPct = rockPct < 40 ? 40 + Math.round((rockPct / 40) * 6) : rockPct;
    const effIter = rockPct < 30 ? Math.min(2, iterations) : iterations;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!useSym || canonical(x, y)) {
          const val = rng.pct() < effPct ? 1 : 0;
          if (useSym) setOrbit(rock, x, y, val);
          else rock[idx(x, y)] = val;
        }
      }
    }
    for (let it = 0; it < effIter; it++) {
      const nxt = new Uint8Array(rock);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          let c = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if ((dx !== 0 || dy !== 0) && inb(x + dx, y + dy)) {
                c += rock[idx(x + dx, y + dy)];
              }
            }
          }
          if (c >= 5) nxt[idx(x, y)] = 1;
          else if (c <= 3) nxt[idx(x, y)] = 0;
        }
      }
      rock = nxt;
    }
  };

  switch (archetype) {
    case 'open_plains': {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (!useSym || canonical(x, y)) {
            const val = rng.pct() < cfg.rock_pct ? 1 : 0;
            if (useSym) setOrbit(rock, x, y, val);
            else rock[idx(x, y)] = val;
          }
        }
      }
      break;
    }

    case 'labyrinth': {
      rock.fill(1);
      // Carve grid-aligned maze from sites[0] and braid loops
      const startX = (sites[0][0] % 2 === 1 ? sites[0][0] : Math.max(1, sites[0][0] - 1));
      const startY = (sites[0][1] % 2 === 1 ? sites[0][1] : Math.max(1, sites[0][1] - 1));
      const visited = new Uint8Array(N);
      const stack: Array<[number, number]> = [[startX, startY]];
      visited[idx(startX, startY)] = 1;
      if (useSym) setOrbit(rock, startX, startY, 0);
      else rock[idx(startX, startY)] = 0;

      while (stack.length > 0) {
        const [x, y] = stack[stack.length - 1];
        const neighbors: Array<[number, number, number, number]> = [];
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d] * 2;
          const ny = y + DY[d] * 2;
          if (inb(nx, ny) && !visited[idx(nx, ny)]) {
            neighbors.push([nx, ny, x + DX[d], y + DY[d]]);
          }
        }
        if (neighbors.length === 0) {
          stack.pop();
        } else {
          const pick = neighbors[rng.range(0, neighbors.length - 1)];
          const [nx, ny, mx, my] = pick;
          visited[idx(nx, ny)] = 1;
          if (useSym) {
            setOrbit(rock, mx, my, 0);
            setOrbit(rock, nx, ny, 0);
          } else {
            rock[idx(mx, my)] = 0;
            rock[idx(nx, ny)] = 0;
          }
          stack.push([nx, ny]);
        }
      }
      // Braid ~22% of walls for multiple flanking routes
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          if (rock[idx(x, y)] === 1 && rng.pct() < 16) {
            if (useSym) setOrbit(rock, x, y, 0);
            else rock[idx(x, y)] = 0;
          }
        }
      }
      break;
    }

    case 'choke_bridge': {
      applyCA(2, Math.min(28, cfg.rock_pct));
      const bridges = rng.range(1, 3);
      const horizontalBarrier =
        symmetry === 'vertical' || (symmetry === 'asymmetric' && H > W);
      if (horizontalBarrier) {
        for (let y = cy - 1; y <= cy + 1; y++) {
          if (y >= 0 && y < H) {
            for (let x = 0; x < W; x++) rock[idx(x, y)] = 1;
          }
        }
        for (let b = 0; b < bridges; b++) {
          const bx =
            bridges === 1
              ? cx
              : Math.max(2, Math.min(W - 3, Math.trunc(((b + 1) * W) / (bridges + 1)) + rng.range(-2, 2)));
          for (let y = cy - 2; y <= cy + 2; y++) {
            if (inb(bx, y)) setOrbit(rock, bx, y, 0);
            if (inb(bx + 1, y)) setOrbit(rock, bx + 1, y, 0);
          }
        }
      } else {
        for (let x = cx - 1; x <= cx + 1; x++) {
          if (x >= 0 && x < W) {
            for (let y = 0; y < H; y++) rock[idx(x, y)] = 1;
          }
        }
        for (let b = 0; b < bridges; b++) {
          const by =
            bridges === 1
              ? cy
              : Math.max(2, Math.min(H - 3, Math.trunc(((b + 1) * H) / (bridges + 1)) + rng.range(-2, 2)));
          for (let x = cx - 2; x <= cx + 2; x++) {
            if (inb(x, by)) setOrbit(rock, x, by, 0);
            if (inb(x, by + 1)) setOrbit(rock, x, by + 1, 0);
          }
        }
      }
      break;
    }

    case 'islands': {
      rock.fill(1);
      // Carve home islands + center island + outer orbital islands
      for (const [sx, sy] of sites) {
        setDiscRaw(sx, sy, 20, 0, false);
      }
      setDiscRaw(cx, cy, 24, 0, useSym);
      const extraIslands = rng.range(2, 4);
      const islandCenters: Array<[number, number]> = [[cx, cy]];
      for (let k = 0; k < extraIslands; k++) {
        const ix = rng.range(3, W - 4);
        const iy = rng.range(3, H - 4);
        const r2 = rng.range(10, 22);
        setDiscRaw(ix, iy, r2, 0, useSym);
        islandCenters.push([ix, iy]);
      }
      // Connect vaults to center and island centers via narrow causeways
      carveLine(sites[0][0], sites[0][1], cx, cy, false, useSym);
      for (const [ix, iy] of islandCenters) {
        carveLine(cx, cy, ix, iy, false, useSym);
      }
      if (!useSym && sites.length > 1) {
        carveLine(sites[1][0], sites[1][1], cx, cy, false, false);
      }
      break;
    }

    case 'fortress': {
      applyCA(2, Math.min(24, cfg.rock_pct));
      for (const [sx, sy] of sites) {
        for (let dy = -6; dy <= 6; dy++) {
          for (let dx = -6; dx <= 6; dx++) {
            const x = sx + dx;
            const y = sy + dy;
            if (!inb(x, y)) continue;
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            if (dist === 5 || dist === 6) {
              rock[idx(x, y)] = 1;
            } else if (dist <= 4) {
              rock[idx(x, y)] = 0;
            }
          }
        }
        // Carve 3 gates out of each fortress (east/west, north/south, and toward center)
        const gateDirs: Array<[number, number]> = [
          [sx < cx ? 1 : -1, 0],
          [0, sy < cy ? 1 : -1],
          [sx < cx ? -1 : 1, 0],
        ];
        for (const [gx, gy] of gateDirs) {
          for (let step = 4; step <= 7; step++) {
            const tx = sx + gx * step;
            const ty = sy + gy * step;
            if (inb(tx, ty)) rock[idx(tx, ty)] = 0;
            if (inb(tx + (gy !== 0 ? 1 : 0), ty + (gx !== 0 ? 1 : 0))) {
              rock[idx(tx + (gy !== 0 ? 1 : 0), ty + (gx !== 0 ? 1 : 0))] = 0;
            }
          }
        }
      }
      break;
    }

    case 'dual_lane': {
      applyCA(2, Math.min(24, cfg.rock_pct));
      const verticalLanes = H > W;
      if (verticalLanes) {
        const halfH = Math.max(4, Math.trunc(H * 0.3));
        for (let y = cy - halfH; y <= cy + halfH; y++) {
          for (let x = cx - 2; x <= cx + 2; x++) {
            if (inb(x, y)) rock[idx(x, y)] = 1;
          }
        }
        // Central cross-tunnel
        for (let x = cx - 3; x <= cx + 3; x++) {
          if (inb(x, cy)) rock[idx(x, cy)] = 0;
          if (inb(x, cy + 1)) rock[idx(x, cy + 1)] = 0;
        }
      } else {
        const halfW = Math.max(4, Math.trunc(W * 0.3));
        for (let x = cx - halfW; x <= cx + halfW; x++) {
          for (let y = cy - 2; y <= cy + 2; y++) {
            if (inb(x, y)) rock[idx(x, y)] = 1;
          }
        }
        for (let y = cy - 3; y <= cy + 3; y++) {
          if (inb(cx, y)) rock[idx(cx, y)] = 0;
          if (inb(cx + 1, y)) rock[idx(cx + 1, y)] = 0;
        }
      }
      break;
    }

    case 'diagonal_split': {
      applyCA(2, Math.min(24, cfg.rock_pct));
      const passes = rng.range(2, 3);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const nx = x / Math.max(1, W - 1);
          const ny = y / Math.max(1, H - 1);
          if (Math.abs(nx + ny - 1.0) < 0.09) {
            rock[idx(x, y)] = 1;
          }
        }
      }
      for (let p = 0; p < passes; p++) {
        const t = (p + 1) / (passes + 1);
        const px = Math.trunc(t * (W - 1));
        const py = Math.trunc((1 - t) * (H - 1));
        setDiscRaw(px, py, 5, 0, useSym);
      }
      break;
    }

    case 'crossroads': {
      applyCA(3, Math.min(48, Math.max(44, cfg.rock_pct)));
      // Clear wide E-W and N-S highways + central plaza
      for (let x = 0; x < W; x++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (inb(x, cy + dy)) rock[idx(x, cy + dy)] = 0;
        }
      }
      for (let y = 0; y < H; y++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (inb(cx + dx, y)) rock[idx(cx + dx, y)] = 0;
        }
      }
      setDiscRaw(cx, cy, 18, 0, false);
      break;
    }

    case 'spiral': {
      rock.fill(0);
      // Outer and inner spiral walls
      const rings = Math.min(Math.trunc(W / 6), Math.trunc(H / 6));
      for (let ring = 1; ring <= rings; ring++) {
        const padX = ring * 3;
        const padY = ring * 3;
        if (padX >= cx - 2 || padY >= cy - 2) break;
        for (let x = padX; x <= W - 1 - padX; x++) {
          if (ring % 2 === 1 ? x > padX + 2 : x < W - 1 - padX - 2) {
            rock[idx(x, padY)] = 1;
            rock[idx(W - 1 - x, H - 1 - padY)] = 1;
          }
        }
        for (let y = padY; y <= H - 1 - padY; y++) {
          if (ring % 2 === 1 ? y < H - 1 - padY - 2 : y > padY + 2) {
            rock[idx(W - 1 - padX, y)] = 1;
            rock[idx(padX, H - 1 - y)] = 1;
          }
        }
      }
      break;
    }

    case 'checker_pillars': {
      const step = rng.range(3, 4);
      const big = rng.pct() < 45;
      for (let y = 2; y < H - 2; y++) {
        for (let x = 2; x < W - 2; x++) {
          if (x % step === 0 && y % step === 0) {
            if (!useSym || canonical(x, y)) {
              if (rng.pct() < 85) {
                setOrbit(rock, x, y, 1);
                if (big && inb(x + 1, y)) setOrbit(rock, x + 1, y, 1);
                if (big && inb(x, y + 1)) setOrbit(rock, x, y + 1, 1);
              }
            }
          }
        }
      }
      break;
    }

    case 'asymmetric_siege': {
      // P0 side (top-left) has fortified bastion ridges; P1 side (bottom-right) is open plains
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const leftDist = x / W + y / H;
          if (leftDist < 0.85) {
            rock[idx(x, y)] = rng.pct() < 48 ? 1 : 0;
          } else {
            rock[idx(x, y)] = rng.pct() < 12 ? 1 : 0;
          }
        }
      }
      for (let it = 0; it < 2; it++) {
        const nxt = new Uint8Array(rock);
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            let c = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if ((dx !== 0 || dy !== 0) && inb(x + dx, y + dy)) c += rock[idx(x + dx, y + dy)];
              }
            }
            if (c >= 5) nxt[idx(x, y)] = 1;
            else if (c <= 3) nxt[idx(x, y)] = 0;
          }
        }
        rock = nxt;
      }
      // Add rocky rampart arc separating P0's bastion
      const [s0x, s0y] = sites[0];
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 >= 24 && d2 <= 38 && inb(s0x + dx, s0y + dy)) {
            rock[idx(s0x + dx, s0y + dy)] = 1;
          }
        }
      }
      carveLine(s0x, s0y, cx, cy, true, false);
      carveLine(s0x, s0y, Math.min(W - 3, s0x + 8), Math.max(2, s0y - 2), false, false);
      break;
    }

    case 'asymmetric_rich_vs_close': {
      applyCA(3, 38);
      // Give P0 a sheltered pocket near corner, and open clear lanes around P1 & center
      setDiscRaw(cx, cy, 20, 0, false);
      break;
    }

    case 'asymmetric_chaos': {
      applyCA(3, cfg.rock_pct);
      // Add 1-2 irregular rock ridges or cleared basins
      const blobs = rng.range(2, 4);
      for (let b = 0; b < blobs; b++) {
        const bx = rng.range(3, W - 4);
        const by = rng.range(3, H - 4);
        setDiscRaw(bx, by, rng.range(6, 16), b % 2 === 0 ? 0 : 1, false);
      }
      break;
    }

    default: {
      // standard, central_king, oil_swamp, minefield, portal_nexus, ore_rush, ore_scarcity, vault_brawl, marathon
      applyCA(3, cfg.rock_pct);
      break;
    }
  }

  // 3. Clear vault zones & guarantee connectivity between all vaults + center
  for (const [sx, sy] of sites) {
    clearDiscRaw(sx, sy, 5, false);
  }
  clearDiscRaw(cx, cy, 4, useSym);

  if (archetype === 'standard' || archetype === 'marathon' || archetype === 'ore_rush' || archetype === 'ore_scarcity') {
    carveLine(sites[0][0], sites[0][1], cx, cy, true, useSym);
    if (!useSym) {
      for (let p = 1; p < sites.length; p++) {
        carveLine(sites[p][0], sites[p][1], cx, cy, true, false);
      }
    }
  }

  // Verify BFS reachability from sites[0] to all other sites; carve path if disconnected
  const bfsReach = () => {
    const seen = new Uint8Array(N);
    const q: number[] = [idx(sites[0][0], sites[0][1])];
    seen[q[0]] = 1;
    for (let h = 0; h < q.length; h++) {
      const cur = q[h];
      const x = cur % W;
      const y = Math.trunc(cur / W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (inb(nx, ny)) {
          const ni = idx(nx, ny);
          if (!rock[ni] && !seen[ni]) {
            seen[ni] = 1;
            q.push(ni);
          }
        }
      }
    }
    return seen;
  };

  let seen = bfsReach();
  for (let p = 1; p < sites.length; p++) {
    if (!seen[idx(sites[p][0], sites[p][1])]) {
      carveLine(sites[p][0], sites[p][1], cx, cy, archetype !== 'labyrinth' && archetype !== 'choke_bridge', useSym);
      if (!useSym) {
        carveLine(sites[0][0], sites[0][1], cx, cy, false, false);
      }
      seen = bfsReach();
    }
  }
  for (const [sx, sy] of sites) {
    if (!seen[idx(sx, sy)]) return null;
  }
  for (let i = 0; i < N; i++) {
    if (!rock[i] && !seen[i]) rock[i] = 1;
  }

  const nearVault = (x: number, y: number, r2: number) => {
    for (const [sx, sy] of sites) {
      if ((x - sx) * (x - sx) + (y - sy) * (y - sy) <= r2) return true;
    }
    return false;
  };

  // 4. Ore distribution tailored to archetype
  const acc = new Int32Array(N);
  const addClusterRaw = (x0: number, y0: number, r: number, peak: number, sym: boolean) => {
    const R2 = (r + 1) * (r + 1);
    const targets = sym ? orbit(x0, y0) : [[x0, y0] as [number, number]];
    for (const [ox, oy] of targets) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const d2 = dx * dx + dy * dy;
          const x = ox + dx;
          const y = oy + dy;
          if (d2 <= r * r + r && inb(x, y)) {
            acc[idx(x, y)] += Math.trunc((peak * (R2 - d2)) / R2);
          }
        }
      }
    }
  };

  const clusterCount = cfg.ore_clusters;
  for (let k = 0; k < clusterCount; k++) {
    for (let tries = 0; tries < 60; tries++) {
      const x = rng.range(0, W - 1);
      const y = rng.range(0, H - 1);
      if (rock[idx(x, y)] || nearVault(x, y, Math.min(20, Math.trunc((W * H) / 40)))) continue;
      const peak = Math.trunc((cfg.ore_peak * rng.range(65, 105)) / 100);
      const rad = rng.range(2, Math.min(4, Math.max(2, Math.trunc(Math.min(W, H) / 6))));
      addClusterRaw(x, y, rad, peak, useSym);
      break;
    }
  }

  // Center & archetype-specific ore bonuses
  if (archetype === 'central_king') {
    addClusterRaw(cx, cy, Math.min(6, Math.max(3, Math.trunc(Math.min(W, H) / 5))), Math.trunc(cfg.ore_peak * 2.4), false);
    for (const [sx, sy] of sites) {
      addClusterRaw(
        Math.max(1, Math.min(W - 2, sx + (sx < cx ? 3 : -3))),
        Math.max(1, Math.min(H - 2, sy + (sy < cy ? 2 : -2))),
        1,
        Math.trunc(cfg.ore_peak * 0.35),
        false
      );
    }
  } else if (archetype === 'asymmetric_rich_vs_close') {
    // Rich safe pocket near P0, huge contested center for P1's quick reach
    addClusterRaw(cx, cy, 4, Math.trunc(cfg.ore_peak * 1.6), false);
    addClusterRaw(
      Math.min(W - 2, sites[0][0] + 4),
      Math.min(H - 2, sites[0][1] + 4),
      3,
      Math.trunc(cfg.ore_peak * 1.4),
      false
    );
    addClusterRaw(
      Math.max(1, sites[0][0] + 2),
      Math.min(H - 2, sites[0][1] + 5),
      2,
      Math.trunc(cfg.ore_peak * 1.1),
      false
    );
  } else if (archetype === 'asymmetric_siege') {
    addClusterRaw(cx, cy, 4, Math.trunc(cfg.ore_peak * 1.5), false);
    addClusterRaw(
      Math.min(W - 2, sites[0][0] + 2),
      Math.min(H - 2, sites[0][1] + 3),
      2,
      Math.trunc(cfg.ore_peak * 0.9),
      false
    );
    addClusterRaw(
      Math.max(1, sites[1][0] - 4),
      Math.max(1, sites[1][1] - 3),
      3,
      Math.trunc(cfg.ore_peak * 1.1),
      false
    );
  } else {
    const centerScale = archetype === 'ore_scarcity' ? 0.75 : 1.3;
    const centerRad = Math.min(4, Math.max(2, Math.trunc(Math.min(W, H) / 7)));
    addClusterRaw(cx, cy, centerRad, Math.trunc(cfg.ore_peak * centerScale), false);
    for (let p = 0; p < (useSym ? 1 : sites.length); p++) {
      const [sx, sy] = sites[p];
      const ox = sx < cx ? rng.range(2, 4) : -rng.range(2, 4);
      const oy = sy < cy ? rng.range(2, 3) : -rng.range(2, 3);
      addClusterRaw(
        Math.max(1, Math.min(W - 2, sx + ox)),
        Math.max(1, Math.min(H - 2, sy + oy)),
        2,
        Math.trunc(cfg.ore_peak / 2),
        useSym
      );
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (useSym && !canonical(x, y)) continue;
      const noise = rng.range(72, 100);
      const sprinkleChance = archetype === 'ore_rush' ? 8 : archetype === 'ore_scarcity' ? 1 : 4;
      const sprinkle = rng.pct() < sprinkleChance ? rng.range(10, 40) : 0;
      const targets = useSym ? orbit(x, y) : [[x, y] as [number, number]];
      for (const [a, b] of targets) {
        if (!inb(a, b)) continue;
        const i = idx(a, b);
        ore[i] = rock[i] ? 0 : Math.min(400, Math.trunc((acc[i] * noise) / 100) + sprinkle);
      }
    }
  }
  for (const [sx, sy] of sites) {
    ore[idx(sx, sy)] = 0;
  }

  // 5. Oil patches
  const vaultSafeR2 = Math.min(18, Math.max(8, Math.trunc((W * H) / 45)));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if ((useSym && !canonical(x, y)) || rock[idx(x, y)] || nearVault(x, y, vaultSafeR2) || rng.pct() >= cfg.oil_pct) {
        continue;
      }
      if (useSym) setOrbit(oil, x, y, 1);
      else oil[idx(x, y)] = 1;
      const spread = archetype === 'oil_swamp' ? 72 : 55;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (rng.pct() < spread && inb(nx, ny) && !rock[idx(nx, ny)] && !nearVault(nx, ny, vaultSafeR2)) {
          if (useSym) setOrbit(oil, nx, ny, 1);
          else oil[idx(nx, ny)] = 1;
        }
      }
    }
  }
  for (let i = 0; i < N; i++) {
    if (rock[i]) oil[i] = 0;
  }

  // 6. Portal pairs
  const minPortalDist = Math.max(5, Math.trunc((W + H) / 3));
  const portalVaultR2 = Math.min(30, Math.max(12, Math.trunc((W * H) / 30)));
  for (let k = 0; k < cfg.portal_pairs; k++) {
    for (let tries = 0; tries < 400; tries++) {
      const ax = rng.range(0, W - 1);
      const ay = rng.range(0, H - 1);
      const bx = rng.range(0, W - 1);
      const by = rng.range(0, H - 1);
      if (manhattan(ax, ay, bx, by) < minPortalDist) continue;
      const oa = useSym ? orbit(ax, ay) : [[ax, ay] as [number, number]];
      const ob = useSym ? orbit(bx, by) : [[bx, by] as [number, number]];
      const cells = new Set<number>();
      for (const pt of oa) cells.add(idx(pt[0], pt[1]));
      for (const pt of ob) cells.add(idx(pt[0], pt[1]));
      if (cells.size !== oa.length + ob.length) continue;

      let ok = true;
      const cellArr = Array.from(cells).sort((a, b) => a - b);
      for (let i = 0; i < cellArr.length && ok; i++) {
        for (let j = i + 1; j < cellArr.length; j++) {
          const c1 = cellArr[i];
          const c2 = cellArr[j];
          if (manhattan(c1 % W, Math.trunc(c1 / W), c2 % W, Math.trunc(c2 / W)) < 4) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) continue;

      for (const c of cellArr) {
        const x = c % W;
        const y = Math.trunc(c / W);
        if (rock[c] || oil[c] || portalAt[c] >= 0 || nearVault(x, y, portalVaultR2)) {
          ok = false;
          break;
        }
        for (const [pa, pb] of portals) {
          if (
            manhattan(x, y, pa % W, Math.trunc(pa / W)) < 4 ||
            manhattan(x, y, pb % W, Math.trunc(pb / W)) < 4
          ) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
      }
      if (!ok) continue;

      for (let p = 0; p < oa.length; p++) {
        const a = idx(oa[p][0], oa[p][1]);
        const b = idx(ob[p][0], ob[p][1]);
        const pIdx = portals.length;
        portalAt[a] = pIdx;
        portalAt[b] = pIdx;
        portals.push([a, b]);
        ore[a] = 0;
        ore[b] = 0;
      }
      break;
    }
  }

  // 7. Concealed mines
  const mineVaultR2 = Math.min(16, Math.max(9, Math.trunc((W * H) / 40)));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if ((useSym && !canonical(x, y)) || rock[idx(x, y)] || nearVault(x, y, mineVaultR2)) continue;
      if (rng.pct() < cfg.hazard_pct) {
        let clear = true;
        const targets = useSym ? orbit(x, y) : [[x, y] as [number, number]];
        for (const [a, b] of targets) {
          if (!inb(a, b)) {
            clear = false;
            break;
          }
          const c = idx(a, b);
          if (oil[c] || portalAt[c] >= 0) {
            clear = false;
            break;
          }
        }
        if (clear) {
          if (useSym) setOrbit(hazard, x, y, 1);
          else hazard[idx(x, y)] = 1;
        }
      }
    }
  }

  let totalOre = 0;
  let rockCount = 0;
  let mineCount = 0;
  let oilCount = 0;
  for (let i = 0; i < N; i++) {
    totalOre += ore[i];
    if (rock[i]) rockCount++;
    if (hazard[i]) mineCount++;
    if (oil[i]) oilCount++;
  }

  return {
    width: W,
    height: H,
    seed,
    players: P,
    symmetry,
    archetype,
    rock,
    hazard,
    oil,
    ore,
    portalAt,
    portals,
    sites,
    totalOre,
    rockCount,
    rockPct: Math.round((rockCount * 1000) / N) / 10,
    mineCount,
    oilCount,
  };
}
