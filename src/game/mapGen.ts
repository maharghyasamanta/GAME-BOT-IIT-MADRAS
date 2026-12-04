import { GameConfig, GeneratedMap } from './types';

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
    const span = BigInt(hi - lo + 1);
    return lo + Number(this.next() % span);
  }

  pct(): number {
    return this.range(0, 99);
  }
}

export function getOrbit(x: number, y: number, W: number, H: number, P: number): Array<[number, number]> {
  if (P === 4) {
    return [
      [x, y],
      [W - 1 - x, y],
      [W - 1 - x, H - 1 - y],
      [x, H - 1 - y],
    ];
  }
  return [
    [x, y],
    [W - 1 - x, H - 1 - y],
  ];
}

export function generateMap(cfg: GameConfig, players: number, seed: number): GeneratedMap {
  if (players !== 1 && players !== 2 && players !== 4) {
    throw new Error('Supported player counts: 1, 2, 4');
  }
  const rng = new SplitMix64(seed);
  for (let attempt = 0; attempt < 50; attempt++) {
    const map = tryGenerate(cfg, players, seed, rng);
    if (map) return map;
  }
  throw new Error(`Map generation failed for seed=${seed} (${cfg.width}x${cfg.height})`);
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
