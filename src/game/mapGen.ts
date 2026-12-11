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
    const map =
      effectiveArchetype === 'floating_portals'
        ? tryGenerateFloatingPortals(cfg, players, seed, rng, effectiveSymmetry)
        : tryGenerateExtended(cfg, players, seed, rng, effectiveSymmetry, effectiveArchetype);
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

interface FloatingIsland {
  id: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  role: 'home' | 'center' | 'mid' | 'flank' | 'twin';
  cells: number[];
}

/**
 * Deterministic Floating Portals map generator.
 * Carves physically separated floating islands suspended in impassable rock void
 * (zero land bridges between islands) and connects every island & player vault
 * exclusively through paired warp portals.
 */
function tryGenerateFloatingPortals(
  cfg: GameConfig,
  P: number,
  seed: number,
  rng: SplitMix64,
  symmetry: MapSymmetry
): GeneratedMap | null {
  const W = cfg.width;
  const H = cfg.height;
  const N = W * H;
  const cx = Math.trunc(W / 2);
  const cy = Math.trunc(H / 2);
  const midX = (W - 1) / 2;
  const midY = (H - 1) / 2;

  const rock = new Uint8Array(N).fill(1);
  const islandId = new Int16Array(N).fill(-1);
  const hazard = new Uint8Array(N);
  const oil = new Uint8Array(N);
  const ore = new Int32Array(N);
  const portalAt = new Int32Array(N).fill(-1);
  const portals: Array<[number, number]> = [];

  const idx = (x: number, y: number) => y * W + x;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const manhattan = (x1: number, y1: number, x2: number, y2: number) => Math.abs(x1 - x2) + Math.abs(y1 - y2);
  const useSym = symmetry !== 'asymmetric';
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

  // Minimum solid rock moat between distinct floating islands (guarantees zero land bridges)
  const moat = Math.min(W, H) <= 22 ? 1 : 2;
  const islands: FloatingIsland[] = [];

  const canCarveCell = (x: number, y: number, myId: number): boolean => {
    if (!inb(x, y)) return false;
    const cur = islandId[idx(x, y)];
    if (cur >= 0 && cur !== myId) return false;
    for (let dy = -moat; dy <= moat; dy++) {
      for (let dx = -moat; dx <= moat; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inb(nx, ny)) continue;
        const nid = islandId[idx(nx, ny)];
        if (nid >= 0 && nid !== myId) return false;
      }
    }
    return true;
  };

  // Shape predicate for an organic/geometric floating island centered at (0, 0)
  const inShape = (dx: number, dy: number, rx: number, ry: number, shape: number, wobblePhase: number): boolean => {
    const nx = dx / Math.max(1, rx);
    const ny = dy / Math.max(1, ry);
    if (shape === 1) {
      // Chamfered bastion platform
      return Math.abs(dx) <= rx && Math.abs(dy) <= ry && Math.abs(dx) + Math.abs(dy) <= rx + ry - 1;
    }
    if (shape === 2) {
      // Crystal diamond / octagon
      return Math.abs(nx) + Math.abs(ny) <= 1.28 && Math.abs(nx) <= 1.02 && Math.abs(ny) <= 1.02;
    }
    // Organic rounded ellipse with gentle symmetric modulation
    const angle = Math.atan2(ny, nx);
    const mod = shape === 3 ? 0.12 * Math.cos(4 * angle + wobblePhase) : 0.08 * Math.cos(2 * angle + wobblePhase);
    return nx * nx + ny * ny <= 1.04 + mod;
  };

  const finalizeIslandCells = (isl: FloatingIsland) => {
    // Keep only cells 4-connected to the island anchor (cx, cy)
    const start = idx(isl.cx, isl.cy);
    if (!inb(isl.cx, isl.cy) || islandId[start] !== isl.id) {
      isl.cells = [];
      return;
    }
    const seen = new Uint8Array(N);
    const q: number[] = [start];
    seen[start] = 1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const x = c % W;
      const y = Math.trunc(c / W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (!inb(nx, ny)) continue;
        const ni = idx(nx, ny);
        if (islandId[ni] === isl.id && !seen[ni]) {
          seen[ni] = 1;
          q.push(ni);
        }
      }
    }
    for (let i = 0; i < N; i++) {
      if (islandId[i] === isl.id && !seen[i]) {
        islandId[i] = -1;
        rock[i] = 1;
      }
    }
    isl.cells = q;
  };

  // Carve a single center-symmetric island spanning (midX, midY)
  const carveCenterIsland = (rx: number, ry: number, shape: number): FloatingIsland | null => {
    const id = islands.length;
    const wobble = (rng.range(0, 3) * Math.PI) / 4;
    const carved: number[] = [];
    const maxR = Math.ceil(Math.max(rx, ry)) + 1;
    for (let y = Math.max(1, Math.floor(midY - maxR)); y <= Math.min(H - 2, Math.ceil(midY + maxR)); y++) {
      for (let x = Math.max(1, Math.floor(midX - maxR)); x <= Math.min(W - 2, Math.ceil(midX + maxR)); x++) {
        if (useSym && !canonical(x, y)) continue;
        const dx = x - midX;
        const dy = y - midY;
        if (!inShape(dx, dy, rx, ry, shape, wobble)) continue;
        const pts = useSym ? orbit(x, y) : [[x, y] as [number, number]];
        let ok = true;
        for (const [px, py] of pts) {
          if (!canCarveCell(px, py, id)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        for (const [px, py] of pts) {
          const ci = idx(px, py);
          if (islandId[ci] !== id) {
            rock[ci] = 0;
            islandId[ci] = id;
            carved.push(ci);
          }
        }
      }
    }
    if (carved.length < 12) {
      for (const ci of carved) {
        rock[ci] = 1;
        islandId[ci] = -1;
      }
      return null;
    }
    // Optional decorative inner rock core on large center islands (shape === 3)
    if (shape === 3 && rx >= 5 && ry >= 5) {
      const cpts = useSym ? orbit(cx, cy) : [[cx, cy] as [number, number]];
      for (const [px, py] of cpts) {
        if (inb(px, py) && islandId[idx(px, py)] === id) {
          rock[idx(px, py)] = 1;
          islandId[idx(px, py)] = -1;
        }
      }
    }
    // Pick anchor inside the carved region
    let anchor = idx(cx, cy);
    if (islandId[anchor] !== id) anchor = carved[0];
    const isl: FloatingIsland = {
      id,
      cx: anchor % W,
      cy: Math.trunc(anchor / W),
      rx,
      ry,
      role: 'center',
      cells: [],
    };
    finalizeIslandCells(isl);
    if (isl.cells.length < 12) {
      for (const ci of isl.cells) {
        rock[ci] = 1;
        islandId[ci] = -1;
      }
      return null;
    }
    islands.push(isl);
    return isl;
  };

  // Carve an orbit of distinct mirrored floating islands (1 island per distinct orbit anchor)
  const carveOrbitIslands = (
    ax: number,
    ay: number,
    rx: number,
    ry: number,
    shape: number,
    role: FloatingIsland['role'],
    forceKeepDiscR2 = 0
  ): FloatingIsland[] => {
    const rawAnchors = useSym ? orbit(ax, ay) : [[ax, ay] as [number, number]];
    // Deduplicate anchors
    const anchors: Array<[number, number]> = [];
    const seenAnchor = new Set<number>();
    for (const [ox, oy] of rawAnchors) {
      if (!inb(ox, oy)) continue;
      const k = idx(ox, oy);
      if (!seenAnchor.has(k)) {
        seenAnchor.add(k);
        anchors.push([ox, oy]);
      }
    }
    if (anchors.length === 0) return [];
    // Ensure orbit anchors are far enough apart to stay separate floating islands
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        if (manhattan(anchors[i][0], anchors[i][1], anchors[j][0], anchors[j][1]) < moat + 4) {
          return [];
        }
      }
    }

    const baseId = islands.length;
    const created: FloatingIsland[] = anchors.map(([ox, oy], k) => ({
      id: baseId + k,
      cx: ox,
      cy: oy,
      rx,
      ry,
      role,
      cells: [],
    }));
    const wobble = (rng.range(0, 3) * Math.PI) / 4;
    const carvedByIdx: number[][] = anchors.map(() => []);

    const maxR = Math.ceil(Math.max(rx, ry)) + 1;
    for (let dy = -maxR; dy <= maxR; dy++) {
      for (let dx = -maxR; dx <= maxR; dx++) {
        const mustKeep = forceKeepDiscR2 > 0 && dx * dx + dy * dy <= forceKeepDiscR2;
        if (!mustKeep && !inShape(dx, dy, rx, ry, shape, wobble)) continue;
        const x = ax + dx;
        const y = ay + dy;
        if (!inb(x, y)) continue;
        const mapped = useSym ? orbit(x, y) : [[x, y] as [number, number]];
        // Map each point in orbit to its corresponding anchor island
        let allValid = true;
        const toAssign: Array<{ ci: number; k: number }> = [];
        for (let k = 0; k < anchors.length; k++) {
          const pt = mapped[k] ?? mapped[0];
          const px = pt[0];
          const py = pt[1];
          if (!inb(px, py) || !canCarveCell(px, py, baseId + k)) {
            allValid = false;
            break;
          }
          // Also check mutual separation between the newly carved orbit siblings themselves
          for (let j = 0; j < k; j++) {
            const p2 = mapped[j] ?? mapped[0];
            if (Math.max(Math.abs(px - p2[0]), Math.abs(py - p2[1])) <= moat) {
              allValid = false;
              break;
            }
          }
          if (!allValid) break;
          toAssign.push({ ci: idx(px, py), k });
        }
        if (!allValid) continue;
        for (const { ci, k } of toAssign) {
          if (islandId[ci] !== baseId + k) {
            rock[ci] = 0;
            islandId[ci] = baseId + k;
            carvedByIdx[k].push(ci);
          }
        }
      }
    }

    // Finalize and verify minimum viable size for every sibling island
    let ok = true;
    const minCells = role === 'home' ? 16 : 9;
    for (let k = 0; k < created.length; k++) {
      finalizeIslandCells(created[k]);
      if (created[k].cells.length < minCells) {
        ok = false;
        break;
      }
    }
    if (!ok) {
      for (const cells of carvedByIdx) {
        for (const ci of cells) {
          rock[ci] = 1;
          islandId[ci] = -1;
        }
      }
      return [];
    }
    for (const isl of created) islands.push(isl);
    return created;
  };

  // 1. Choose Vault Sites & Carve Home Floating Islands
  let sites: Array<[number, number]> = [];
  let homeIslands: FloatingIsland[] = [];
  const twinIslands: FloatingIsland[] = [];

  const padX = Math.max(3, Math.min(6, Math.trunc(W / 7)));
  const padY = Math.max(3, Math.min(6, Math.trunc(H / 7)));
  const homeRx = Math.max(3, Math.min(5, Math.trunc(W / 8)));
  const homeRy = Math.max(3, Math.min(5, Math.trunc(H / 8)));
  const baseShape = rng.range(0, 2);

  if (symmetry === 'asymmetric') {
    if (P === 1) {
      sites = [[padX, padY]];
    } else if (P === 4) {
      sites = [
        [padX, padY],
        [W - 1 - padX, padY + rng.range(0, 1)],
        [W - 1 - padX - rng.range(0, 1), H - 1 - padY],
        [padX + rng.range(0, 1), H - 1 - padY],
      ];
    } else {
      const asymLayout = (seed + rng.range(0, 2)) % 3;
      if (asymLayout === 0) {
        sites = [
          [padX, padY],
          [W - 1 - padX, H - 1 - padY - rng.range(0, Math.max(1, Math.trunc(H / 6)))],
        ];
      } else if (asymLayout === 1) {
        sites = [
          [padX, Math.max(padY, Math.min(H - 1 - padY, cy + rng.range(-2, 2)))],
          [W - 1 - padX, padY + rng.range(0, 1)],
        ];
      } else {
        sites = [
          [padX + rng.range(0, 2), H - 1 - padY],
          [W - 1 - padX, padY + rng.range(0, 2)],
        ];
      }
    }
    for (let p = 0; p < sites.length; p++) {
      const [sx, sy] = sites[p];
      const rx = Math.max(3, Math.min(5, homeRx + (p === 1 ? 1 : 0)));
      const ry = Math.max(3, Math.min(5, homeRy + (p === 0 ? 1 : 0)));
      const carved = carveOrbitIslands(sx, sy, rx, ry, (baseShape + p) % 3, 'home', 5);
      if (carved.length === 0) return null;
      homeIslands.push(carved[0]);
    }
  } else {
    let vx: number;
    let vy: number;
    if (symmetry === 'horizontal') {
      vx = padX;
      vy = Math.max(padY, Math.min(H - 1 - padY, cy + rng.range(-Math.trunc(H / 8), Math.trunc(H / 8))));
    } else if (symmetry === 'vertical') {
      vx = Math.max(padX, Math.min(W - 1 - padX, cx + rng.range(-Math.trunc(W / 8), Math.trunc(W / 8))));
      vy = padY;
    } else if (symmetry === 'diagonal') {
      vx = padX;
      vy = padY;
    } else {
      vx = padX + rng.range(0, Math.min(1, Math.max(0, Math.trunc(W / 24))));
      vy = padY + rng.range(0, Math.min(1, Math.max(0, Math.trunc(H / 24))));
    }
    const carved = carveOrbitIslands(vx, vy, homeRx, homeRy, baseShape, 'home', 5);
    if (carved.length === 0) return null;

    if (P === 1) {
      sites = [[carved[0].cx, carved[0].cy]];
      homeIslands = [carved[0]];
    } else if (P === 2 && symmetry === 'quad' && carved.length >= 4) {
      sites = [
        [carved[0].cx, carved[0].cy],
        [carved[2].cx, carved[2].cy],
      ];
      homeIslands = [carved[0], carved[2]];
      carved[1].role = 'twin';
      carved[3].role = 'twin';
      twinIslands.push(carved[1], carved[3]);
    } else {
      if (carved.length < P) return null;
      for (let p = 0; p < P; p++) {
        sites.push([carved[p].cx, carved[p].cy]);
        homeIslands.push(carved[p]);
      }
    }
  }

  // 2. Carve Floating Mid / Center / Flank / Sanctuary Islands by Topology Variant
  const variant = Math.abs(seed) % 5;
  let centerIsland: FloatingIsland | null = null;
  const midIslands: FloatingIsland[] = [];
  const flankIslands: FloatingIsland[] = [];
  const islandShape = rng.range(0, 3);

  if (symmetry === 'asymmetric') {
    // Organic asymmetric floating archipelago
    const offCx = Math.max(6, Math.min(W - 7, cx + rng.range(-2, 2)));
    const offCy = Math.max(6, Math.min(H - 7, cy + rng.range(-2, 2)));
    const cList = carveOrbitIslands(
      offCx,
      offCy,
      Math.max(3, Math.min(6, Math.trunc(W / 7))),
      Math.max(3, Math.min(5, Math.trunc(H / 6))),
      islandShape,
      'center'
    );
    if (cList.length > 0) centerIsland = cList[0];

    const extraTargets = rng.range(3, 5);
    for (let k = 0; k < extraTargets; k++) {
      for (let tries = 0; tries < 25; tries++) {
        const ix = rng.range(4, W - 5);
        const iy = rng.range(4, H - 5);
        const rx = rng.range(2, Math.max(3, Math.min(5, Math.trunc(W / 8))));
        const ry = rng.range(2, Math.max(3, Math.min(4, Math.trunc(H / 7))));
        const res = carveOrbitIslands(ix, iy, rx, ry, rng.range(0, 2), k % 2 === 0 ? 'mid' : 'flank');
        if (res.length > 0) {
          if (k % 2 === 0) midIslands.push(...res);
          else flankIslands.push(...res);
          break;
        }
      }
    }
  } else if (variant === 3 && Math.min(W, H) >= 24) {
    // Dual / Quad Contested Sanctuaries (no single central hub; two or four floating arenas)
    const sanctRx = Math.max(3, Math.min(5, Math.trunc(W / 7)));
    const sanctRy = Math.max(3, Math.min(5, Math.trunc(H / 7)));
    const sx =
      symmetry === 'horizontal'
        ? cx
        : symmetry === 'vertical'
          ? Math.max(4, Math.trunc(W * 0.25))
          : W - 1 - Math.max(4, Math.trunc(W * 0.22));
    const sy =
      symmetry === 'horizontal'
        ? Math.max(4, Math.trunc(H * 0.24))
        : symmetry === 'vertical'
          ? cy
          : Math.max(4, Math.trunc(H * 0.24));
    const sancts = carveOrbitIslands(sx, sy, sanctRx, sanctRy, 1, 'mid');
    midIslands.push(...sancts);
    // Optional second pair of outer sanctuaries on larger maps
    if (W >= 36 && H >= 26) {
      const fx = symmetry === 'horizontal' ? Math.max(5, Math.trunc(W * 0.34)) : Math.max(5, Math.trunc(W * 0.24));
      const fy = symmetry === 'horizontal' ? Math.max(4, Math.trunc(H * 0.78)) : Math.max(5, Math.trunc(H * 0.76));
      const extra = carveOrbitIslands(fx, fy, Math.max(2, sanctRx - 1), Math.max(2, sanctRy - 1), 2, 'flank');
      flankIslands.push(...extra);
    }
    // Fallback center if sanctuaries couldn't carve due to aspect ratio
    if (midIslands.length === 0) {
      centerIsland = carveCenterIsland(Math.max(3, Math.trunc(W / 7)), Math.max(3, Math.trunc(H / 7)), islandShape);
    }
  } else {
    // Central Motherlode Island (present in variants 0, 1, 2, 4)
    const cRx = Math.max(3, Math.min(7, Math.trunc(W / (variant === 0 ? 5.5 : 6.5))));
    const cRy = Math.max(3, Math.min(6, Math.trunc(H / (variant === 0 ? 5.5 : 6.5))));
    centerIsland = carveCenterIsland(cRx, cRy, variant === 4 ? 1 : islandShape);

    // Stepping-stone / mid islands or orbital flanks
    const candidateCoords: Array<[number, number, number, number, FloatingIsland['role']]> = [];
    if (variant === 1) {
      // Stepping-stones between home and center + outer flanks
      const mx = Math.round((homeIslands[0].cx * 0.52 + cx * 0.48));
      const my = Math.round((homeIslands[0].cy * 0.2 + (H - 1 - homeIslands[0].cy) * 0.8));
      candidateCoords.push([mx, my, Math.max(2, Math.trunc(W / 10)), Math.max(2, Math.trunc(H / 9)), 'mid']);
      const fx = Math.round((homeIslands[0].cx + cx) / 2);
      const fy = Math.max(3, Math.min(H - 4, homeIslands[0].cy < cy ? H - 4 : 3));
      candidateCoords.push([fx, fy, Math.max(2, Math.trunc(W / 11)), Math.max(2, Math.trunc(H / 10)), 'flank']);
    } else if (variant === 2) {
      // Orbital ring atolls around center
      candidateCoords.push([
        W - 1 - padX,
        padY,
        Math.max(3, Math.trunc(W / 9)),
        Math.max(3, Math.trunc(H / 9)),
        'mid',
      ]);
      candidateCoords.push([
        cx,
        Math.max(3, Math.trunc(H * 0.16)),
        Math.max(2, Math.trunc(W / 10)),
        Math.max(2, Math.trunc(H / 10)),
        'flank',
      ]);
      candidateCoords.push([
        Math.max(3, Math.trunc(W * 0.16)),
        cy,
        Math.max(2, Math.trunc(W / 10)),
        Math.max(2, Math.trunc(H / 10)),
        'flank',
      ]);
    } else if (variant === 4) {
      // Sky-Grid Citadel platforms
      candidateCoords.push([
        W - 1 - padX,
        padY,
        Math.max(3, Math.trunc(W / 9)),
        Math.max(3, Math.trunc(H / 9)),
        'mid',
      ]);
      candidateCoords.push([
        cx,
        padY,
        Math.max(3, Math.trunc(W / 10)),
        Math.max(2, Math.trunc(H / 10)),
        'flank',
      ]);
      candidateCoords.push([
        padX,
        cy,
        Math.max(2, Math.trunc(W / 10)),
        Math.max(3, Math.trunc(H / 10)),
        'flank',
      ]);
    } else {
      // Variant 0: Classic Hub Nexus + 2-4 satellite treasure islands
      candidateCoords.push([
        W - 1 - padX,
        padY,
        Math.max(3, Math.trunc(W / 9)),
        Math.max(3, Math.trunc(H / 9)),
        'flank',
      ]);
      if (W >= 36) {
        candidateCoords.push([
          Math.max(4, Math.trunc(W * 0.28)),
          H - 1 - Math.max(3, Math.trunc(H * 0.18)),
          Math.max(2, Math.trunc(W / 11)),
          Math.max(2, Math.trunc(H / 10)),
          'mid',
        ]);
      }
      if (H >= 34) {
        candidateCoords.push([
          W - 1 - Math.max(3, Math.trunc(W * 0.18)),
          Math.max(4, Math.trunc(H * 0.28)),
          Math.max(2, Math.trunc(W / 10)),
          Math.max(2, Math.trunc(H / 11)),
          'mid',
        ]);
      }
    }

    for (const [ix, iy, rx, ry, role] of candidateCoords) {
      const res = carveOrbitIslands(ix, iy, rx, ry, variant === 4 ? 1 : rng.range(0, 2), role);
      if (res.length > 0) {
        if (role === 'mid') midIslands.push(...res);
        else flankIslands.push(...res);
      }
    }

    // Try adding 1-2 extra floating satellite islands if space remains on larger maps
    if (W * H >= 900 && islands.length < 7) {
      for (let extra = 0; extra < 2; extra++) {
        for (let tries = 0; tries < 20; tries++) {
          const ix = rng.range(4, W - 5);
          const iy = rng.range(4, H - 5);
          const res = carveOrbitIslands(ix, iy, 3, 3, rng.range(0, 2), 'flank');
          if (res.length > 0) {
            flankIslands.push(...res);
            break;
          }
        }
      }
    }
  }

  if (islands.length < Math.max(2, sites.length)) return null;

  // 3. Portal Network Construction (Guarantees Connected Floating Islands)
  const nearVault = (x: number, y: number, r2: number) => {
    for (const [sx, sy] of sites) {
      if ((x - sx) * (x - sx) + (y - sy) * (y - sy) <= r2) return true;
    }
    return false;
  };

  const countOpenNeighbors = (x: number, y: number) => {
    let c = 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (inb(nx, ny) && !rock[idx(nx, ny)]) c++;
    }
    return c;
  };

  const portalDistOk = (x: number, y: number, minSep: number) => {
    for (const [pa, pb] of portals) {
      if (manhattan(x, y, pa % W, Math.trunc(pa / W)) < minSep) return false;
      if (manhattan(x, y, pb % W, Math.trunc(pb / W)) < minSep) return false;
    }
    return true;
  };

  const pickCellOnIsland = (
    isl: FloatingIsland,
    aimX: number,
    aimY: number,
    minSep: number,
    minVaultManhattan: number,
    maxVaultManhattan = 999
  ): number => {
    let best = -1;
    let bestScore = 1e9;
    for (const c of isl.cells) {
      if (rock[c] || portalAt[c] >= 0) continue;
      const x = c % W;
      const y = Math.trunc(c / W);
      let vaultOk = true;
      let dHome = 0;
      for (const [sx, sy] of sites) {
        const d = manhattan(x, y, sx, sy);
        if (d < minVaultManhattan) {
          vaultOk = false;
          break;
        }
      }
      if (!vaultOk) continue;
      if (isl.role === 'home') {
        dHome = manhattan(x, y, isl.cx, isl.cy);
        if (dHome > maxVaultManhattan) continue;
      }
      if (!portalDistOk(x, y, minSep)) continue;
      const openN = countOpenNeighbors(x, y);
      if (openN < 2) continue;
      const score = manhattan(x, y, aimX, aimY) * 10 - openN * 2 + (rng.pct() % 5);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  };

  // Link islA <-> islB symmetrically (adds orbit-mirrored portal pairs)
  const linkIslands = (islA: FloatingIsland, islB: FloatingIsland): boolean => {
    if (islA.id === islB.id) return false;
    for (const [minSep, minV, maxV] of [
      [3, 3, 5],
      [2, 3, 7],
      [2, 2, 99],
    ] as const) {
      const cA = pickCellOnIsland(islA, islB.cx, islB.cy, minSep, minV, maxV);
      if (cA < 0) continue;
      const cB = pickCellOnIsland(islB, islA.cx, islA.cy, minSep, minV, maxV);
      if (cB < 0) continue;

      const xA = cA % W;
      const yA = Math.trunc(cA / W);
      const xB = cB % W;
      const yB = Math.trunc(cB / W);
      const orbA = useSym ? orbit(xA, yA) : [[xA, yA] as [number, number]];
      const orbB = useSym ? orbit(xB, yB) : [[xB, yB] as [number, number]];

      // Deduplicate mirrored pair list (e.g. if (a,b) and (b,a) appear in orbit)
      const pairList: Array<[number, number]> = [];
      const usedCells = new Set<number>();
      let valid = true;
      for (let k = 0; k < orbA.length; k++) {
        const ptA = orbA[k];
        const ptB = orbB[k] ?? orbB[0];
        if (!inb(ptA[0], ptA[1]) || !inb(ptB[0], ptB[1])) {
          valid = false;
          break;
        }
        const a = idx(ptA[0], ptA[1]);
        const b = idx(ptB[0], ptB[1]);
        if (a === b || rock[a] || rock[b] || portalAt[a] >= 0 || portalAt[b] >= 0) {
          valid = false;
          break;
        }
        if (islandId[a] < 0 || islandId[b] < 0 || islandId[a] === islandId[b]) {
          valid = false;
          break;
        }
        // Skip duplicate reversed pair if orbit swaps A and B
        if (usedCells.has(a) && usedCells.has(b)) continue;
        if (usedCells.has(a) || usedCells.has(b)) {
          valid = false;
          break;
        }
        // Check vault clearance and portal spacing
        let clear = true;
        for (const [sx, sy] of sites) {
          if (manhattan(ptA[0], ptA[1], sx, sy) < minV || manhattan(ptB[0], ptB[1], sx, sy) < minV) {
            clear = false;
            break;
          }
        }
        if (!clear || !portalDistOk(ptA[0], ptA[1], minSep) || !portalDistOk(ptB[0], ptB[1], minSep)) {
          valid = false;
          break;
        }
        // Also ensure endpoints in this batch aren't adjacent to each other on the same island
        for (const uc of usedCells) {
          const ux = uc % W;
          const uy = Math.trunc(uc / W);
          if (
            (islandId[uc] === islandId[a] && manhattan(ux, uy, ptA[0], ptA[1]) < minSep) ||
            (islandId[uc] === islandId[b] && manhattan(ux, uy, ptB[0], ptB[1]) < minSep)
          ) {
            valid = false;
            break;
          }
        }
        if (!valid) break;
        usedCells.add(a);
        usedCells.add(b);
        pairList.push([a, b]);
      }

      if (valid && pairList.length > 0) {
        for (const [a, b] of pairList) {
          const pIdx = portals.length;
          portalAt[a] = pIdx;
          portalAt[b] = pIdx;
          portals.push([a, b]);
        }
        return true;
      }
    }
    return false;
  };

  // Direct cross-mirror portal linking an island to its symmetric twin (e.g. Mid 0 <-> Mid 1)
  const linkMirrorIsland = (islA: FloatingIsland): boolean => {
    if (!useSym) return false;
    for (const [minSep, minV] of [
      [3, 3],
      [2, 2],
    ] as const) {
      const cA = pickCellOnIsland(islA, cx, cy, minSep, minV, 99);
      if (cA < 0) continue;
      const orb = orbit(cA % W, Math.trunc(cA / W));
      if (orb.length < 2) continue;
      const pairs: Array<[number, number]> =
        orb.length >= 4
          ? [
              [idx(orb[0][0], orb[0][1]), idx(orb[2][0], orb[2][1])],
              [idx(orb[1][0], orb[1][1]), idx(orb[3][0], orb[3][1])],
            ]
          : [[idx(orb[0][0], orb[0][1]), idx(orb[1][0], orb[1][1])]];
      let ok = true;
      const used = new Set<number>();
      for (const [a, b] of pairs) {
        if (
          a === b ||
          used.has(a) ||
          used.has(b) ||
          rock[a] ||
          rock[b] ||
          portalAt[a] >= 0 ||
          portalAt[b] >= 0 ||
          islandId[a] < 0 ||
          islandId[b] < 0 ||
          islandId[a] === islandId[b]
        ) {
          ok = false;
          break;
        }
        const ax = a % W;
        const ay = Math.trunc(a / W);
        const bx = b % W;
        const by = Math.trunc(b / W);
        if (!portalDistOk(ax, ay, minSep) || !portalDistOk(bx, by, minSep)) {
          ok = false;
          break;
        }
        for (const [sx, sy] of sites) {
          if (manhattan(ax, ay, sx, sy) < minV || manhattan(bx, by, sx, sy) < minV) {
            ok = false;
            break;
          }
        }
        used.add(a);
        used.add(b);
      }
      if (ok) {
        for (const [a, b] of pairs) {
          const pIdx = portals.length;
          portalAt[a] = pIdx;
          portalAt[b] = pIdx;
          portals.push([a, b]);
        }
        return true;
      }
    }
    return false;
  };

  // Wire up primary topology portals
  const primaryHome = homeIslands[0];
  if (centerIsland) {
    if (variant === 1 && midIslands.length > 0) {
      // Stepping-stones: Home -> Mid -> Center, plus optional extra Mid <-> Mid or Home -> Center
      linkIslands(primaryHome, midIslands[0]);
      linkIslands(midIslands[0], centerIsland);
      if (cfg.portal_pairs >= 4) linkMirrorIsland(midIslands[0]);
    } else {
      // Direct Home -> Center nexus
      linkIslands(primaryHome, centerIsland);
      if (midIslands.length > 0) {
        linkIslands(primaryHome, midIslands[0]);
        if (cfg.portal_pairs >= 3) linkIslands(midIslands[0], centerIsland);
      }
    }
    if (flankIslands.length > 0) {
      if (!linkIslands(centerIsland, flankIslands[0])) {
        linkIslands(primaryHome, flankIslands[0]);
      }
      if (cfg.portal_pairs >= 4) {
        linkIslands(primaryHome, flankIslands[0]);
      }
    }
  } else if (midIslands.length >= 2) {
    // Dual Sanctuaries: Home connects to Sanctuary 0 AND Sanctuary 1
    linkIslands(primaryHome, midIslands[0]);
    linkIslands(primaryHome, midIslands[1]);
    linkMirrorIsland(midIslands[0]);
  } else if (homeIslands.length >= 2) {
    linkIslands(homeIslands[0], homeIslands[1]);
  }

  // Portal-aware BFS helper to verify & auto-connect any remaining unreached island
  const portalBfs = (startCell: number): Uint8Array => {
    const seen = new Uint8Array(N);
    const q: number[] = [startCell];
    seen[startCell] = 1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const x = c % W;
      const y = Math.trunc(c / W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (!inb(nx, ny)) continue;
        const ni = idx(nx, ny);
        if (!rock[ni] && !seen[ni]) {
          seen[ni] = 1;
          q.push(ni);
        }
      }
      const pIdx = portalAt[c];
      if (pIdx >= 0) {
        const [pa, pb] = portals[pIdx];
        const dst = pa === c ? pb : pa;
        if (!rock[dst] && !seen[dst]) {
          seen[dst] = 1;
          q.push(dst);
        }
      }
    }
    return seen;
  };

  // Auto-connect any unreached floating island to its nearest reached island
  for (let pass = 0; pass < islands.length + 2; pass++) {
    const reached = portalBfs(idx(sites[0][0], sites[0][1]));
    const unreached = islands.filter((isl) => isl.cells.length > 0 && !reached[isl.cells[0]]);
    if (unreached.length === 0) break;
    const reachedIslands = islands.filter((isl) => isl.cells.length > 0 && reached[isl.cells[0]]);
    let progress = false;
    for (const target of unreached) {
      const sortedSources = [...reachedIslands].sort(
        (a, b) => manhattan(a.cx, a.cy, target.cx, target.cy) - manhattan(b.cx, b.cy, target.cx, target.cy)
      );
      for (const src of sortedSources) {
        if (linkIslands(src, target)) {
          progress = true;
          break;
        }
      }
      if (progress) break;
    }
    if (!progress) break;
  }

  // Add bonus cross-links up to desired portal_pairs for high-mobility maps
  const desiredPairs = Math.max(2, cfg.portal_pairs);
  if (portals.length < desiredPairs && islands.length >= 3) {
    for (let attempt = 0; attempt < 12 && portals.length < desiredPairs; attempt++) {
      const a = islands[rng.range(0, islands.length - 1)];
      const b = islands[rng.range(0, islands.length - 1)];
      if (a.id !== b.id) {
        linkIslands(a, b);
      }
    }
  }

  // 4. Strict Topological Validation:
  //    (a) Truly Floating: no other vault is reachable from sites[0] by walking alone
  const landSeen = new Uint8Array(N);
  {
    const s0 = idx(sites[0][0], sites[0][1]);
    if (rock[s0]) return null;
    const q: number[] = [s0];
    landSeen[s0] = 1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const x = c % W;
      const y = Math.trunc(c / W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (!inb(nx, ny)) continue;
        const ni = idx(nx, ny);
        if (!rock[ni] && !landSeen[ni]) {
          landSeen[ni] = 1;
          q.push(ni);
        }
      }
    }
  }
  for (let p = 1; p < sites.length; p++) {
    if (landSeen[idx(sites[p][0], sites[p][1])]) {
      // Accidental land bridge between player vaults -> reject & retry
      return null;
    }
  }

  //    (b) 100% Portal-Graph Reachability across all vaults
  const finalReach = portalBfs(idx(sites[0][0], sites[0][1]));
  for (const [sx, sy] of sites) {
    if (!finalReach[idx(sx, sy)]) return null;
  }
  if (portals.length < 2) return null;

  // Prune any stray unreachable open cells back to rock
  for (let i = 0; i < N; i++) {
    if (!rock[i] && !finalReach[i]) {
      rock[i] = 1;
      islandId[i] = -1;
    }
  }

  // 5. Ore Distribution Across Every Floating Island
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

  // Home starter ore pockets (placed symmetrically on Home Islands, 2-3 tiles from vault)
  const homeLoopCount = useSym ? 1 : homeIslands.length;
  for (let h = 0; h < homeLoopCount; h++) {
    const hi = homeIslands[h];
    const dirX = hi.cx < cx ? 2 : -2;
    const dirY = hi.cy < cy ? 1 : -1;
    addClusterRaw(
      Math.max(1, Math.min(W - 2, hi.cx + dirX)),
      Math.max(1, Math.min(H - 2, hi.cy + dirY)),
      2,
      Math.trunc(cfg.ore_peak * 0.65),
      useSym
    );
    addClusterRaw(
      Math.max(1, Math.min(W - 2, hi.cx - Math.sign(dirX))),
      Math.max(1, Math.min(H - 2, hi.cy + (hi.cy < cy ? 2 : -2))),
      2,
      Math.trunc(cfg.ore_peak * 0.5),
      useSym
    );
  }

  // Rich central motherlode
  if (centerIsland) {
    const cRad = Math.min(5, Math.max(3, Math.trunc(Math.min(centerIsland.rx, centerIsland.ry))));
    addClusterRaw(centerIsland.cx, centerIsland.cy, cRad, Math.trunc(cfg.ore_peak * 1.65), false);
  }

  // Rich ore on every mid / flank / twin floating island (respecting symmetry)
  const seededIslands = new Set<number>();
  for (const isl of islands) {
    if (isl.role === 'home' || isl.role === 'center' || isl.cells.length === 0) continue;
    if (seededIslands.has(isl.id)) continue;
    const rad = Math.max(2, Math.min(4, Math.trunc(Math.min(isl.rx, isl.ry))));
    const scale = isl.role === 'mid' ? 1.35 : isl.role === 'twin' ? 1.25 : 1.15;
    addClusterRaw(isl.cx, isl.cy, rad, Math.trunc(cfg.ore_peak * scale), useSym);
    if (useSym) {
      for (const [ox, oy] of orbit(isl.cx, isl.cy)) {
        if (inb(ox, oy) && islandId[idx(ox, oy)] >= 0) {
          seededIslands.add(islandId[idx(ox, oy)]);
        }
      }
    } else {
      seededIslands.add(isl.id);
    }
  }

  // Extra random ore clusters on open island tiles
  const extraClusters = Math.max(2, Math.trunc(cfg.ore_clusters / 2));
  for (let k = 0; k < extraClusters; k++) {
    for (let tries = 0; tries < 40; tries++) {
      const x = rng.range(1, W - 2);
      const y = rng.range(1, H - 2);
      if (rock[idx(x, y)] || nearVault(x, y, 10)) continue;
      addClusterRaw(x, y, rng.range(2, 3), Math.trunc((cfg.ore_peak * rng.range(70, 110)) / 100), useSym);
      break;
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (useSym && !canonical(x, y)) continue;
      const noise = rng.range(76, 100);
      const sprinkle = rng.pct() < 6 ? rng.range(12, 38) : 0;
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
  for (const [pa, pb] of portals) {
    ore[pa] = 0;
    ore[pb] = 0;
  }

  const nearPortal = (x: number, y: number, dist: number) => {
    for (const [pa, pb] of portals) {
      if (
        manhattan(x, y, pa % W, Math.trunc(pa / W)) <= dist ||
        manhattan(x, y, pb % W, Math.trunc(pb / W)) <= dist
      ) {
        return true;
      }
    }
    return false;
  };

  // 6. Oil Slicks (keep vaults & portal landing tiles clean)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (
        (useSym && !canonical(x, y)) ||
        rock[idx(x, y)] ||
        nearVault(x, y, 9) ||
        nearPortal(x, y, 1) ||
        rng.pct() >= cfg.oil_pct
      ) {
        continue;
      }
      if (useSym) setOrbit(oil, x, y, 1);
      else oil[idx(x, y)] = 1;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (
          rng.pct() < 55 &&
          inb(nx, ny) &&
          !rock[idx(nx, ny)] &&
          !nearVault(nx, ny, 9) &&
          !nearPortal(nx, ny, 1)
        ) {
          if (useSym) setOrbit(oil, nx, ny, 1);
          else oil[idx(nx, ny)] = 1;
        }
      }
    }
  }
  for (let i = 0; i < N; i++) {
    if (rock[i] || portalAt[i] >= 0) oil[i] = 0;
  }

  // 7. Concealed Mines (keep vaults & portal entry/exit pads safe)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if ((useSym && !canonical(x, y)) || rock[idx(x, y)] || nearVault(x, y, 10) || nearPortal(x, y, 1)) {
        continue;
      }
      if (rng.pct() < cfg.hazard_pct) {
        let clear = true;
        const targets = useSym ? orbit(x, y) : [[x, y] as [number, number]];
        for (const [a, b] of targets) {
          if (!inb(a, b)) {
            clear = false;
            break;
          }
          const c = idx(a, b);
          if (rock[c] || oil[c] || portalAt[c] >= 0 || nearVault(a, b, 10) || nearPortal(a, b, 1)) {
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
    archetype: 'floating_portals',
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
