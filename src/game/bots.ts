import { BotController, BotPerception, getClassStats, getUpgradeCost, inRadius, manhattan } from './engine';
import { DX, DY } from './mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from './types';

type TileMem = '?' | '#' | '.' | 'H' | '~' | 'P';
const INF = 1e9;

class BaseBotMemory {
  protected W = 0;
  protected H = 0;
  protected N = 0;
  protected tile: TileMem[] = [];
  protected ore: Int32Array = new Int32Array(0);
  protected coins: Int32Array = new Int32Array(0);
  protected portalExit: Int32Array = new Int32Array(0);
  protected safe: Uint8Array = new Uint8Array(0);

  protected ensureInit(view: BotPerception): void {
    if (this.N === view.width * view.height) return;
    this.W = view.width;
    this.H = view.height;
    this.N = this.W * this.H;
    this.tile = new Array<TileMem>(this.N).fill('?');
    this.ore = new Int32Array(this.N);
    this.coins = new Int32Array(this.N);
    this.portalExit = new Int32Array(this.N).fill(-1);
    this.safe = new Uint8Array(this.N);
    for (const [vx, vy] of view.vaults) {
      this.safe[vy * this.W + vx] = 1;
    }
  }

  protected syncPerception(view: BotPerception): void {
    this.ensureInit(view);
    for (let i = 0; i < this.N; i++) {
      if (!view.visibleMask[i]) continue;
      if (view.rock[i]) this.tile[i] = '#';
      else if (view.portalAt[i] >= 0) this.tile[i] = 'P';
      else if (view.hazard[i] && (view.sensedMask[i] || view.revealedHazards[i])) {
        this.tile[i] = 'H';
        this.safe[i] = 0;
      } else if (view.oil[i]) this.tile[i] = '~';
      else this.tile[i] = '.';

      this.ore[i] = view.ore[i];
      this.coins[i] = view.coins[i];
    }
    for (let k = 0; k < view.portals.length; k++) {
      if (view.portalKnown[k]) {
        const [a, b] = view.portals[k];
        this.portalExit[a] = b;
        this.portalExit[b] = a;
      }
    }
    for (const r of view.myRovers) {
      const idx = r.y * this.W + r.x;
      this.safe[idx] = 1;
      if (this.tile[idx] === 'H') this.tile[idx] = '.';
    }
  }
}

export class StarterCppBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'starter_cpp';
  name = 'Starter C++';

  private bfsStep(
    sx: number,
    sy: number,
    isGoal: (x: number, y: number) => boolean,
    blocked: Set<number>
  ): number {
    if (isGoal(sx, sy)) return -1;
    const first = new Int32Array(this.N).fill(-2);
    const startIdx = sy * this.W + sx;
    first[startIdx] = -1;
    const q: number[] = [startIdx];
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const x = c % this.W;
      const y = Math.trunc(c / this.W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const ni = ny * this.W + nx;
        if (this.tile[ni] === '#' || this.tile[ni] === 'H' || blocked.has(ni) || first[ni] !== -2) continue;
        first[ni] = first[c] === -1 ? d : first[c];
        if (isGoal(nx, ny)) return first[ni];
        q.push(ni);
      }
    }
    return -1;
  }

  decide(view: BotPerception): TurnDecisions {
    this.syncPerception(view);
    const acts = new Map<number, RoverAction>();
    let spawn: RoverClass | null = null;
    const cfg = view.config;
    const bank = view.players[view.me].bank;

    if (bank >= cfg.spawn_cost && view.myRovers.length < cfg.max_rovers) {
      spawn = 'STANDARD';
    }

    const claimed = new Set<number>();
    for (const r of view.myRovers) claimed.add(r.y * this.W + r.x);
    for (const e of view.enemies) claimed.add(e.y * this.W + e.x);

    const [hx, hy] = view.vaults[view.me];
    const cap = cfg.base_cargo + cfg.up_cargo * view.players[view.me].levels.CARGO;
    let hasCoins = false;
    for (let i = 0; i < this.N; i++) {
      if (this.coins[i] > 0) {
        hasCoins = true;
        break;
      }
    }

    for (const r of view.myRovers) {
      const target = view.enemies.find((e) => manhattan(e.x, e.y, r.x, r.y) <= cfg.attack_range);
      if (target) {
        acts.set(r.id, { kind: 'A', target: target.id });
        continue;
      }

      const posIdx = r.y * this.W + r.x;
      const blocked = new Set(claimed);
      blocked.delete(posIdx);

      let d = -1;
      if (r.cargo >= cap) {
        d = this.bfsStep(r.x, r.y, (x, y) => manhattan(x, y, hx, hy) <= cfg.deposit_range, blocked);
      } else {
        let coinDir = -1;
        if (hasCoins) {
          coinDir = this.bfsStep(
            r.x,
            r.y,
            (x, y) => {
              const i = y * this.W + x;
              return this.coins[i] > 0 && !claimed.has(i);
            },
            blocked
          );
        }
        if (coinDir >= 0) {
          d = coinDir;
        } else if (this.ore[posIdx] > 0) {
          acts.set(r.id, { kind: 'X' });
          continue;
        } else {
          d = this.bfsStep(
            r.x,
            r.y,
            (x, y) => {
              const i = y * this.W + x;
              return this.ore[i] > 0 && !claimed.has(i);
            },
            blocked
          );
        }
      }

      if (d < 0 || r.stuck) continue;
      claimed.delete(posIdx);
      claimed.add((r.y + DY[d]) * this.W + (r.x + DX[d]));
      acts.set(r.id, { kind: 'M', dir: d });
    }

    return { acts, spawn, upgrade: null };
  }
}

const PY_CYCLE: RoverClass[] = ['MINER', 'CARRIER', 'STANDARD', 'MINER', 'SCOUT', 'STANDARD'];

export class StarterPythonBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'starter_python';
  name = 'Starter Python';
  private spawnedCount = 0;
  private lastScan = -99;

  private bfsStep(
    sx: number,
    sy: number,
    isGoal: (x: number, y: number) => boolean,
    blocked: Set<number>
  ): number {
    if (isGoal(sx, sy)) return -1;
    const first = new Int32Array(this.N).fill(-2);
    const startIdx = sy * this.W + sx;
    first[startIdx] = -1;
    const q: number[] = [startIdx];
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const x = c % this.W;
      const y = Math.trunc(c / this.W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const ni = ny * this.W + nx;
        if (this.tile[ni] === '#' || this.tile[ni] === 'H' || blocked.has(ni) || first[ni] !== -2) continue;
        first[ni] = first[c] === -1 ? d : first[c];
        if (isGoal(nx, ny)) return first[ni];
        q.push(ni);
      }
    }
    return -1;
  }

  decide(view: BotPerception): TurnDecisions {
    this.syncPerception(view);
    const acts = new Map<number, RoverAction>();
    let spawn: RoverClass | null = null;
    let upgrade: UpgradeType | null = null;
    const cfg = view.config;
    let bank = view.players[view.me].bank;

    const want = PY_CYCLE[this.spawnedCount % PY_CYCLE.length];
    const wantCost = getClassStats(cfg, want).cost;
    if (bank >= wantCost && view.myRovers.length < cfg.max_rovers) {
      spawn = want;
      bank -= wantCost;
      this.spawnedCount++;
    }
    const drillLv = view.players[view.me].levels.DRILL;
    if (drillLv < cfg.max_level && bank >= 2 * getUpgradeCost(cfg, drillLv + 1)) {
      upgrade = 'DRILL';
    }

    const claimed = new Set<number>();
    for (const r of view.myRovers) claimed.add(r.y * this.W + r.x);
    for (const e of view.enemies) claimed.add(e.y * this.W + e.x);

    const [hx, hy] = view.vaults[view.me];
    const cargoCapOf = (cls: RoverClass) =>
      Math.trunc(((cfg.base_cargo + cfg.up_cargo * view.players[view.me].levels.CARGO) * getClassStats(cfg, cls).cargo) / 100);

    const carriers = view.myRovers.filter(
      (r) => r.cls === 'CARRIER' && r.cargo < Math.trunc((cargoCapOf('CARRIER') * 2) / 3)
    );

    const go = (r: Rover, goal: (x: number, y: number) => boolean): boolean => {
      if (r.stuck) return false;
      const posIdx = r.y * this.W + r.x;
      const blocked = new Set(claimed);
      blocked.delete(posIdx);
      const d = this.bfsStep(r.x, r.y, goal, blocked);
      if (d < 0) return false;
      claimed.delete(posIdx);
      claimed.add((r.y + DY[d]) * this.W + (r.x + DX[d]));
      acts.set(r.id, { kind: 'M', dir: d });
      return true;
    };

    for (const r of view.myRovers) {
      const cap = cargoCapOf(r.cls);
      const room = cap - r.cargo;
      const posIdx = r.y * this.W + r.x;

      const adjEnemy = view.enemies.find((e) => manhattan(e.x, e.y, r.x, r.y) <= cfg.attack_range);
      if (adjEnemy && r.cls === 'STANDARD') {
        acts.set(r.id, { kind: 'A', target: adjEnemy.id });
        continue;
      }

      if (room > 0) {
        let hasNearCoin = false;
        for (let i = 0; i < this.N; i++) {
          if (this.coins[i] > 0 && manhattan(i % this.W, Math.trunc(i / this.W), r.x, r.y) <= 6) {
            hasNearCoin = true;
            break;
          }
        }
        if (
          hasNearCoin &&
          go(r, (x, y) => {
            const c = y * this.W + x;
            return this.coins[c] > 0 && (!claimed.has(c) || c === posIdx);
          })
        ) {
          continue;
        }
      }

      if (r.cls === 'SCOUT') {
        if (view.turn - this.lastScan >= 20 && bank >= cfg.scan_cost + 100) {
          acts.set(r.id, { kind: 'R' });
          bank -= cfg.scan_cost;
          this.lastScan = view.turn;
          continue;
        }
        go(r, (x, y) => {
          for (let d = 0; d < 4; d++) {
            const nx = x + DX[d];
            const ny = y + DY[d];
            if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H && this.tile[ny * this.W + nx] === '?') {
              return true;
            }
          }
          return false;
        });
        continue;
      }

      if (r.cls === 'CARRIER') {
        if (r.cargo >= Math.trunc((cap * 2) / 3)) {
          go(r, (x, y) => manhattan(x, y, hx, hy) <= cfg.deposit_range);
        } else {
          const miners = view.myRovers.filter((m) => m.cls === 'MINER' && m.cargo > 0);
          go(r, (x, y) => miners.some((m) => manhattan(x, y, m.x, m.y) <= cfg.transfer_range));
        }
        continue;
      }

      if (r.cargo > 0 && r.cls === 'MINER') {
        const buddy = carriers.find(
          (c) => manhattan(c.x, c.y, r.x, r.y) <= cfg.transfer_range && cargoCapOf('CARRIER') > c.cargo
        );
        if (buddy) {
          acts.set(r.id, { kind: 'T', target: buddy.id });
          continue;
        }
      }

      if (room <= 0) {
        go(r, (x, y) => manhattan(x, y, hx, hy) <= cfg.deposit_range);
      } else if (this.ore[posIdx] > 0) {
        acts.set(r.id, { kind: 'X' });
      } else {
        go(r, (x, y) => {
          const c = y * this.W + x;
          return this.ore[c] > 0 && !claimed.has(c) && this.tile[c] !== '~';
        });
      }
    }

    return { acts, spawn, upgrade };
  }
}

export class ConquestHeuristicBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'conquest_heuristic';
  name = 'Conquest Heuristic';

  private lastScanTurn = -99;
  private scannedAt: Array<[number, number]> = [];
  private combatPressure = 0;

  private atkDmg(view: BotPerception, cls: RoverClass, owner: number): number {
    const lv = view.players[owner]?.levels.WEAPON ?? 0;
    return Math.trunc(((view.config.base_attack + view.config.up_attack * lv) * getClassStats(view.config, cls).attack) / 100);
  }

  private cargoCap(view: BotPerception, cls: RoverClass): number {
    const lv = view.players[view.me].levels.CARGO;
    return Math.trunc(((view.config.base_cargo + view.config.up_cargo * lv) * getClassStats(view.config, cls).cargo) / 100);
  }

  private mineRate(view: BotPerception, cls: RoverClass): number {
    const lv = view.players[view.me].levels.DRILL;
    return Math.trunc(((view.config.base_mine + view.config.up_mine * lv) * getClassStats(view.config, cls).mine) / 100);
  }

  private turretMask(view: BotPerception): Uint8Array {
    const mask = new Uint8Array(this.N);
    const tr = view.config.turret_range;
    for (let q = 0; q < view.playersCount; q++) {
      if (q === view.me || !view.players[q].alive) continue;
      const [vx, vy] = view.vaults[q];
      for (let dy = -tr; dy <= tr; dy++) {
        const ny = vy + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -tr; dx <= tr; dx++) {
          const nx = vx + dx;
          if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= tr) {
            mask[ny * this.W + nx] = 1;
          }
        }
      }
    }
    return mask;
  }

  private computeHomeDist(view: BotPerception, inTurret: Uint8Array): Int32Array {
    const distArr = new Int32Array(this.N).fill(INF);
    const [hx, hy] = view.vaults[view.me];
    const dr = view.config.deposit_range;
    const buckets: number[][] = [[]];
    for (let dy = -dr; dy <= dr; dy++) {
      const ny = hy + dy;
      if (ny < 0 || ny >= this.H) continue;
      for (let dx = -dr; dx <= dr; dx++) {
        const nx = hx + dx;
        if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= dr) {
          const ci = ny * this.W + nx;
          if (this.tile[ci] !== '#' && this.tile[ci] !== 'H') {
            distArr[ci] = 0;
            buckets[0].push(ci);
          }
        }
      }
    }

    for (let d = 0; d < buckets.length; d++) {
      const q = buckets[d];
      if (!q) continue;
      for (let k = 0; k < q.length; k++) {
        const cur = q[k];
        if (d !== distArr[cur]) continue;
        const cx = cur % this.W;
        const cy = Math.trunc(cur / this.W);
        const stepCost = this.tile[cur] === '~' ? 2 : 1;
        for (let dir = 0; dir < 4; dir++) {
          const nx = cx + DX[dir];
          const ny = cy + DY[dir];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          if (this.tile[ni] === '#' || this.tile[ni] === 'H' || inTurret[ni]) continue;
          const nd = d + stepCost;
          if (nd < distArr[ni]) {
            distArr[ni] = nd;
            while (buckets.length <= nd) buckets.push([]);
            buckets[nd].push(ni);
          }
        }
      }
    }
    return distArr;
  }

  private pathField(
    startIdx: number,
    blockedMask: Uint8Array,
    inTurret: Uint8Array,
    avoidDanger: Uint8Array | null = null,
    softMask: Uint8Array | null = null
  ): { distArr: Int32Array; firstDir: Int8Array } {
    const distArr = new Int32Array(this.N).fill(INF);
    const firstDir = new Int8Array(this.N).fill(-1);
    distArr[startIdx] = 0;
    const buckets: number[][] = [[startIdx]];

    for (let d = 0; d < buckets.length; d++) {
      const q = buckets[d];
      if (!q) continue;
      for (let k = 0; k < q.length; k++) {
        const cur = q[k];
        if (d !== distArr[cur]) continue;
        const cx = cur % this.W;
        const cy = Math.trunc(cur / this.W);
        for (let dir = 0; dir < 4; dir++) {
          const nx = cx + DX[dir];
          const ny = cy + DY[dir];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          const t = this.tile[ni];
          if (t === '#' || t === 'H' || blockedMask[ni] || inTurret[ni]) continue;
          if (avoidDanger && avoidDanger[ni]) continue;

          let stepCost = t === '~' ? 2 : 1;
          if (t === '?') stepCost += 1;
          if (!this.safe[ni] && t !== '~' && t !== 'P') stepCost += 1;
          if (softMask && softMask[ni]) stepCost += 4;

          const nd = d + stepCost;
          const fd = cur === startIdx ? dir : firstDir[cur];
          if (nd < distArr[ni]) {
            distArr[ni] = nd;
            firstDir[ni] = fd;
            while (buckets.length <= nd) buckets.push([]);
            buckets[nd].push(ni);
          }
        }
        const pe = this.portalExit[cur];
        if (pe >= 0 && !blockedMask[pe] && !inTurret[pe] && (!avoidDanger || !avoidDanger[pe])) {
          const nd = d + 1;
          if (nd < distArr[pe]) {
            distArr[pe] = nd;
            firstDir[pe] = firstDir[cur];
            while (buckets.length <= nd) buckets.push([]);
            buckets[nd].push(pe);
          }
        }
      }
    }
    return { distArr, firstDir };
  }

  decide(view: BotPerception): TurnDecisions {
    this.syncPerception(view);
    const acts = new Map<number, RoverAction>();
    const cfg = view.config;
    const rem = view.maxTurns - view.turn;
    let bank = view.players[view.me].bank;
    const dr = cfg.deposit_range;
    const atkRange = cfg.attack_range;
    const xferRange = cfg.transfer_range;
    const [hx, hy] = view.vaults[view.me];
    const homeIdx = hy * this.W + hx;

    const inTurret = this.turretMask(view);
    const homeDist = this.computeHomeDist(view, inTurret);

    const blockedMask = new Uint8Array(this.N);
    const softFriend = new Uint8Array(this.N);
    for (const r of view.myRovers) {
      const ri = r.y * this.W + r.x;
      blockedMask[ri] = 1;
      softFriend[ri] = 1;
    }
    for (const e of view.enemies) {
      blockedMask[e.y * this.W + e.x] = 1;
    }

    const dangerMask = new Uint8Array(this.N);
    const threatAt = new Int32Array(this.N);
    for (const e of view.enemies) {
      const edmg = this.atkDmg(view, e.cls, e.owner);
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = e.x + dx;
        const ny = e.y + dy;
        if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H) {
          const ni = ny * this.W + nx;
          threatAt[ni] += edmg;
          if (e.cls === 'STANDARD') dangerMask[ni] = 1;
        }
      }
    }

    const coinCells: number[] = [];
    const oreCells: number[] = [];
    const frontierCells: Array<{ idx: number; unk: number; cd: number }> = [];
    const cx = Math.trunc(this.W / 2);
    const cy = Math.trunc(this.H / 2);

    for (let i = 0; i < this.N; i++) {
      if (this.coins[i] > 0) coinCells.push(i);
      const t = this.tile[i];
      if (t !== '#' && t !== 'H' && !inTurret[i]) {
        if (this.ore[i] > 0) oreCells.push(i);
        if (t !== '?') {
          const x = i % this.W;
          const y = Math.trunc(i / this.W);
          let unk = 0;
          for (let d = 0; d < 4; d++) {
            const nx = x + DX[d];
            const ny = y + DY[d];
            if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H && this.tile[ny * this.W + nx] === '?') unk++;
          }
          if (unk > 0) frontierCells.push({ idx: i, unk, cd: Math.abs(x - cx) + Math.abs(y - cy) });
        }
      }
    }

    // Team-level combat pressure & economy
    const nearThreat = view.enemies.filter((e) => manhattan(e.x, e.y, hx, hy) <= 10 || e.cls === 'STANDARD').length;
    this.combatPressure = this.combatPressure * 0.8 + nearThreat * 2.0;

    let totalOre = 0;
    let farOre = 0;
    const oreDists: number[] = [];
    for (const oi of oreCells) {
      totalOre += this.ore[oi];
      const hd = homeDist[oi];
      if (hd < INF) {
        oreDists.push(hd);
        if (hd >= 10) farOre += this.ore[oi];
      }
    }
    oreDists.sort((a, b) => a - b);
    const nearestOreD = oreDists.length ? oreDists[0] : 8;
    const medianOreD = oreDists.length ? oreDists[Math.trunc(oreDists.length / 2)] : 10;

    let nearbyCoins = 0;
    for (const ci of coinCells) {
      if (homeDist[ci] <= 18) nearbyCoins += this.coins[ci];
    }

    const counts: Record<RoverClass, number> = { STANDARD: 0, MINER: 0, CARRIER: 0, SCOUT: 0 };
    for (const r of view.myRovers) counts[r.cls]++;
    const nRovers = view.myRovers.length;

    let chosenUpgrade: UpgradeType | null = null;
    const drillLv = view.players[view.me].levels.DRILL;
    if (drillLv < cfg.max_level && rem >= 55) {
      const upCost = getUpgradeCost(cfg, drillLv + 1);
      const mineBonus =
        counts.MINER * ((cfg.up_mine * getClassStats(cfg, 'MINER').mine) / 100) +
        counts.STANDARD * ((cfg.up_mine * getClassStats(cfg, 'STANDARD').mine) / 100) +
        counts.SCOUT * ((cfg.up_mine * getClassStats(cfg, 'SCOUT').mine) / 100);
      const estGain = rem * 0.35 * mineBonus;
      if ((counts.MINER + counts.STANDARD >= 4 || drillLv >= 1) && bank >= upCost) {
        if (estGain > upCost * 1.5 && (totalOre > upCost * 1.8 || rem > 110)) {
          chosenUpgrade = 'DRILL';
        }
      }
    }

    const cargoLv = view.players[view.me].levels.CARGO;
    if (!chosenUpgrade && cargoLv < cfg.max_level && rem >= 65 && drillLv >= 1) {
      const upCost = getUpgradeCost(cfg, cargoLv + 1);
      if (bank >= upCost && nRovers >= 5 && medianOreD >= 6) {
        const estCargo =
          (counts.MINER * 42 + counts.STANDARD * 30 + counts.CARRIER * 90) * Math.max(1, (rem / 30) * 0.35);
        if (estCargo > upCost * 1.5 && totalOre > upCost * 2.0) {
          chosenUpgrade = 'CARGO';
        }
      }
    }

    let chosenSpawn: RoverClass | null = null;
    const spawnBlocked =
      view.myRovers.some((r) => r.x === hx && r.y === hy) || view.enemies.some((e) => e.x === hx && e.y === hy);
    const queuedNearHome = view.myRovers.filter((r) => {
      const hd = homeDist[r.y * this.W + r.x];
      return r.cargo > 0 && hd > 1 && hd <= 7;
    }).length;

    if (!spawnBlocked && nRovers < cfg.max_rovers && queuedNearHome < 6) {
      const maxUseful = Math.max(3, Math.min(cfg.max_rovers, Math.trunc((totalOre + frontierCells.length * 25) / 150) + 2));
      const estPayback = (cls: RoverClass): number => {
        const cost = getClassStats(cfg, cls).cost;
        if (cls === 'CARRIER') {
          const farMiners = view.myRovers.filter(
            (r) => r.cls === 'MINER' && homeDist[r.y * this.W + r.x] >= 8 && homeDist[r.y * this.W + r.x] < INF
          ).length;
          if (farMiners < 3 || counts.CARRIER * 3 >= counts.MINER || counts.CARRIER >= 6 || farOre < 450) return -1;
          const cap = this.cargoCap(view, 'CARRIER');
          const cycle = Math.max(16, medianOreD * 2 + 5);
          return Math.max(0, (rem - 10) / cycle) * cap * 0.65 - cost;
        }
        const rate = Math.max(1, this.mineRate(view, cls));
        const cap = this.cargoCap(view, cls);
        const mineTurns = Math.ceil(cap / rate);
        const travel = Math.max(3, nearestOreD + Math.trunc(nRovers / 6));
        const usable = rem - 4;
        if (usable <= travel + 5 || (totalOre < 120 && frontierCells.length === 0)) return -1;
        let exp = (usable / (2 * travel + mineTurns)) * cap * 0.82;
        if (cls === 'SCOUT') exp += (counts.SCOUT === 0 && rem >= 90 ? 110 : 0) + nearbyCoins * 0.45;
        if (cls === 'STANDARD' && this.combatPressure >= 4 && rem >= 60) exp += 45;
        return exp - cost;
      };

      const candidates: Array<{ cls: RoverClass; score: number }> = [];
      if (counts.SCOUT === 0 && rem >= 90 && nRovers < maxUseful) {
        candidates.push({ cls: 'SCOUT', score: estPayback('SCOUT') + 140 });
      }
      if (nRovers < maxUseful) {
        let minerScore = estPayback('MINER');
        let stdScore = estPayback('STANDARD');
        const carrierScore = estPayback('CARRIER');
        const desiredRatio = this.combatPressure >= 6 ? 2 : this.combatPressure >= 4 ? 3 : 4;
        if (counts.STANDARD * desiredRatio < counts.MINER && (this.combatPressure >= 2 || counts.MINER >= 4)) {
          stdScore += this.combatPressure >= 6 ? 65 : 50;
        }
        if (counts.MINER < 3) minerScore += 25;
        candidates.push({ cls: 'MINER', score: minerScore });
        candidates.push({ cls: 'STANDARD', score: stdScore });
        candidates.push({ cls: 'CARRIER', score: carrierScore });
      }
      if (rem >= 8 && rem < 45 && nearbyCoins >= 95) {
        candidates.push({ cls: 'SCOUT', score: nearbyCoins - getClassStats(cfg, 'SCOUT').cost });
      }
      candidates.sort((a, b) => b.score - a.score);
      if (candidates.length > 0) {
        const best = candidates[0];
        const minMargin = rem >= 75 ? 25 : 50;
        if (best.score >= minMargin && bank >= getClassStats(cfg, best.cls).cost) {
          chosenSpawn = best.cls;
        }
      }
    }

    if (chosenUpgrade) {
      const upCost = getUpgradeCost(cfg, view.players[view.me].levels[chosenUpgrade] + 1);
      if (chosenSpawn && bank < upCost + getClassStats(cfg, chosenSpawn).cost) {
        if (chosenUpgrade === 'DRILL' && counts.MINER + counts.STANDARD >= 5) {
          chosenSpawn = null;
        } else {
          chosenUpgrade = null;
        }
      }
      if (chosenUpgrade) bank -= upCost;
    }
    if (chosenSpawn && bank < getClassStats(cfg, chosenSpawn).cost) {
      chosenSpawn = null;
    }

    const acted = new Set<number>();
    const moved = new Set<number>();
    const reserved = new Uint8Array(this.N);
    const enemyHpLeft = new Map<number, number>();
    for (const e of view.enemies) enemyHpLeft.set(e.id, e.hp);

    const moveByDir = (r: Rover, d: number): boolean => {
      if (r.stuck) return false;
      const nx = r.x + DX[d];
      const ny = r.y + DY[d];
      if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) return false;
      const ri = r.y * this.W + r.x;
      const ni = ny * this.W + nx;
      if (this.tile[ni] === '#' || this.tile[ni] === 'H' || blockedMask[ni]) return false;
      blockedMask[ri] = 0;
      blockedMask[ni] = 1;
      acts.set(r.id, { kind: 'M', dir: d });
      acted.add(r.id);
      moved.add(r.id);
      return true;
    };

    const goHome = (r: Rover, field?: { distArr: Int32Array; firstDir: Int8Array }): boolean => {
      if (r.stuck) return false;
      const ri = r.y * this.W + r.x;
      if (manhattan(r.x, r.y, hx, hy) <= dr) return false;
      let bestDir = -1;
      let bestScore = INF;
      for (let d = 0; d < 4; d++) {
        const nx = r.x + DX[d];
        const ny = r.y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const ni = ny * this.W + nx;
        if (blockedMask[ni] || inTurret[ni] || this.tile[ni] === '#' || this.tile[ni] === 'H') continue;
        const hd = homeDist[ni];
        if (hd < homeDist[ri] && hd < bestScore) {
          bestScore = hd;
          bestDir = d;
        }
      }
      if (bestDir >= 0) return moveByDir(r, bestDir);

      const pf = field ?? this.pathField(ri, blockedMask, inTurret, null, null);
      let bestTarget = -1;
      let bestD = INF;
      for (let dy = -dr; dy <= dr; dy++) {
        const ny = hy + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -dr; dx <= dr; dx++) {
          const nx = hx + dx;
          if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= dr) {
            const ci = ny * this.W + nx;
            if (pf.distArr[ci] < bestD && pf.firstDir[ci] >= 0) {
              bestD = pf.distArr[ci];
              bestTarget = ci;
            }
          }
        }
      }
      if (bestTarget >= 0) return moveByDir(r, pf.firstDir[bestTarget]);
      return false;
    };

    const pickFromScores = (
      r: Rover,
      targets: Array<{ idx: number; score: number }>,
      pf: { distArr: Int32Array; firstDir: Int8Array }
    ): boolean => {
      let bestTarget = -1;
      let bestVal = -INF;
      for (const item of targets) {
        const d = pf.distArr[item.idx];
        if (d >= INF || pf.firstDir[item.idx] < 0) continue;
        const val = item.score / (d + 2);
        if (val > bestVal) {
          bestVal = val;
          bestTarget = item.idx;
        }
      }
      if (bestTarget < 0) return false;
      reserved[bestTarget] = 1;
      return moveByDir(r, pf.firstDir[bestTarget]);
    };

    // Phase 1: Favorable Combat
    for (const r of view.myRovers) {
      const adj = view.enemies.filter((e) => manhattan(e.x, e.y, r.x, r.y) <= atkRange);
      if (adj.length === 0) continue;
      const myDmg = this.atkDmg(view, r.cls, view.me);
      let bestE: Rover | null = null;
      let bestScore = -INF;
      for (const e of adj) {
        const ehp = enemyHpLeft.get(e.id) ?? e.hp;
        if (ehp <= 0) continue;
        const edmg = this.atkDmg(view, e.cls, e.owner);
        const bounty = Math.trunc((getClassStats(cfg, e.cls).cost * cfg.bounty_pct) / 100);
        const nearHome = manhattan(e.x, e.y, hx, hy) <= 6;
        let sc = 0;
        if (ehp <= myDmg) sc += 150 + e.cargo * 1.5 + bounty;
        else sc += myDmg * 2.2 + e.cargo * 0.4;
        if (r.cls === 'STANDARD') {
          if (edmg <= myDmg || nearHome) sc += 40;
          if (r.cargo > 35 && ehp > myDmg) sc -= 40;
        } else {
          if (ehp <= myDmg) sc += 120;
          else if (ehp <= myDmg * 2 || nearHome) sc += 60 + bounty * 0.3 - r.cargo * 0.6;
          else sc -= 120;
        }
        if (sc > bestScore) {
          bestScore = sc;
          bestE = e;
        }
      }
      if (bestE && bestScore > 25) {
        acts.set(r.id, { kind: 'A', target: bestE.id });
        enemyHpLeft.set(bestE.id, (enemyHpLeft.get(bestE.id) ?? bestE.hp) - myDmg);
        acted.add(r.id);
      }
    }

    // Phase 2: Endgame forced return
    const endgameRovers = [...view.myRovers].sort(
      (a, b) => homeDist[a.y * this.W + a.x] - homeDist[b.y * this.W + b.x]
    );
    for (const r of endgameRovers) {
      if (acted.has(r.id) || r.cargo <= 0) continue;
      const hd = homeDist[r.y * this.W + r.x];
      if (hd < INF && Math.trunc((hd * 5) / 4) + 3 >= rem) {
        goHome(r);
      }
    }

    // Phase 3: Scouts
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.cls !== 'SCOUT') continue;
      const cap = this.cargoCap(view, 'SCOUT');
      const room = cap - r.cargo;
      if (r.cargo >= cap - 5 && rem > 2 && goHome(r)) continue;

      const sr = cfg.scan_radius;
      if (
        view.turn - this.lastScanTurn >= 12 &&
        bank >= cfg.scan_cost + 80 &&
        rem >= 40 &&
        this.scannedAt.every(([sx, sy]) => manhattan(r.x, r.y, sx, sy) > sr)
      ) {
        let unverified = 0;
        for (let dy = -sr; dy <= sr; dy++) {
          const ny = r.y + dy;
          if (ny < 0 || ny >= this.H) continue;
          for (let dx = -sr; dx <= sr; dx++) {
            const nx = r.x + dx;
            if (nx >= 0 && nx < this.W && inRadius(dx, dy, sr)) {
              const pi = ny * this.W + nx;
              if (!this.safe[pi] && this.tile[pi] !== '#' && this.tile[pi] !== '~' && this.tile[pi] !== 'P') unverified++;
            }
          }
        }
        if (unverified >= 18) {
          acts.set(r.id, { kind: 'R' });
          bank -= cfg.scan_cost;
          this.lastScanTurn = view.turn;
          this.scannedAt.push([r.x, r.y]);
          for (let dy = -sr; dy <= sr; dy++) {
            const ny = r.y + dy;
            if (ny < 0 || ny >= this.H) continue;
            for (let dx = -sr; dx <= sr; dx++) {
              const nx = r.x + dx;
              if (nx >= 0 && nx < this.W && inRadius(dx, dy, sr)) {
                const pi = ny * this.W + nx;
                if (this.tile[pi] !== 'H') this.safe[pi] = 1;
              }
            }
          }
          acted.add(r.id);
          continue;
        }
      }

      if (r.stuck) continue;
      const ri = r.y * this.W + r.x;
      const pf = this.pathField(ri, blockedMask, inTurret, dangerMask, null);
      if (room > 0 && coinCells.length > 0) {
        const coinScores = coinCells
          .filter((ci) => !blockedMask[ci] && !reserved[ci] && !dangerMask[ci] && manhattan(r.x, r.y, ci % this.W, Math.trunc(ci / this.W)) <= 10)
          .map((ci) => ({ idx: ci, score: Math.min(this.coins[ci], room) * 4 }));
        if (pickFromScores(r, coinScores, pf)) continue;
      }
      if (frontierCells.length > 0) {
        const expScores = frontierCells
          .filter((f) => !blockedMask[f.idx] && !reserved[f.idx] && !dangerMask[f.idx])
          .map((f) => ({ idx: f.idx, score: 40 + f.unk * 15 - f.cd * 0.6 }));
        if (pickFromScores(r, expScores, pf)) continue;
      }
      if (room > 0 && this.ore[ri] > 0) {
        acts.set(r.id, { kind: 'X' });
        acted.add(r.id);
      } else if (room > 0 && oreCells.length > 0) {
        const oreScores = oreCells
          .filter((oi) => !blockedMask[oi] && !reserved[oi] && !dangerMask[oi])
          .map((oi) => ({ idx: oi, score: this.ore[oi] }));
        pickFromScores(r, oreScores, pf);
      }
    }

    // Phase 4: Carriers
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.cls !== 'CARRIER') continue;
      const cap = this.cargoCap(view, 'CARRIER');
      const room = cap - r.cargo;
      if ((r.cargo >= Math.trunc((cap * 2) / 3) || (r.cargo > 0 && rem <= 22)) && goHome(r)) continue;

      const adjLoadedMiner = view.myRovers.some(
        (m) => m.cls === 'MINER' && m.cargo >= 20 && manhattan(r.x, r.y, m.x, m.y) <= xferRange
      );
      if (adjLoadedMiner && room >= 20) {
        acted.add(r.id);
        continue;
      }
      if (r.stuck) continue;
      const ri = r.y * this.W + r.x;
      const pf = this.pathField(ri, blockedMask, inTurret, dangerMask, null);

      if (room > 0 && coinCells.length > 0) {
        const coinScores = coinCells
          .filter(
            (ci) =>
              this.coins[ci] >= 15 &&
              !blockedMask[ci] &&
              !reserved[ci] &&
              !dangerMask[ci] &&
              manhattan(r.x, r.y, ci % this.W, Math.trunc(ci / this.W)) <= 8
          )
          .map((ci) => ({ idx: ci, score: Math.min(this.coins[ci], room) * 3.5 }));
        if (pickFromScores(r, coinScores, pf)) continue;
      }

      const minerTargets = new Map<number, number>();
      for (const m of view.myRovers) {
        if (m.cls === 'MINER' && m.cargo > 0) {
          for (let d = 0; d < 4; d++) {
            const nx = m.x + DX[d];
            const ny = m.y + DY[d];
            if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
            const ni = ny * this.W + nx;
            if (this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !blockedMask[ni] && !inTurret[ni] && !dangerMask[ni]) {
              const val = m.cargo + 20;
              if (val > (minerTargets.get(ni) ?? 0)) minerTargets.set(ni, val);
            }
          }
        }
      }
      if (minerTargets.size > 0) {
        const items = Array.from(minerTargets.entries()).map(([idx, score]) => ({ idx, score }));
        if (pickFromScores(r, items, pf)) continue;
      }
      if (r.cargo > 0) goHome(r, pf);
    }

    // Phase 5: Miners & Standard rovers
    const stationaryCarriers = view.myRovers.filter(
      (c) => c.cls === 'CARRIER' && !moved.has(c.id) && c.cargo < this.cargoCap(view, 'CARRIER')
    );
    const workers = view.myRovers
      .filter((r) => !acted.has(r.id))
      .sort((a, b) => {
        const fullA = a.cargo >= this.cargoCap(view, a.cls) ? 0 : 1;
        const fullB = b.cargo >= this.cargoCap(view, b.cls) ? 0 : 1;
        if (fullA !== fullB) return fullA - fullB;
        const hdA = homeDist[a.y * this.W + a.x];
        const hdB = homeDist[b.y * this.W + b.x];
        if (hdA !== hdB) return hdA - hdB;
        return b.cargo - a.cargo;
      });

    for (const r of workers) {
      if (acted.has(r.id)) continue;
      const ri = r.y * this.W + r.x;
      const cap = this.cargoCap(view, r.cls);
      const rate = this.mineRate(view, r.cls);
      const room = cap - r.cargo;

      // Survival retreat
      const localThreat = threatAt[ri];
      if (r.cls !== 'STANDARD' && localThreat > 0 && (r.hp <= localThreat * 2 || r.cargo >= 20 || localThreat >= 20)) {
        if (goHome(r)) continue;
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DX[d];
          const ny = r.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          if (this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !blockedMask[ni] && !inTurret[ni] && threatAt[ni] < localThreat) {
            moveByDir(r, d);
            break;
          }
        }
        if (acted.has(r.id)) continue;
      }

      // Hand off to stationary carrier
      if (r.cls === 'MINER' && r.cargo >= Math.min(cap, Math.max(25, rate * 2))) {
        const buddy = stationaryCarriers.find(
          (c) =>
            manhattan(r.x, r.y, c.x, c.y) <= xferRange &&
            this.cargoCap(view, 'CARRIER') - c.cargo >= Math.min(20, r.cargo)
        );
        if (buddy) {
          acts.set(r.id, { kind: 'T', target: buddy.id });
          acted.add(r.id);
          continue;
        }
      }

      if (r.cargo >= cap || (r.cargo > 0 && room < Math.max(3, Math.trunc(rate / 2)))) {
        if (goHome(r)) continue;
      }

      const avoidD = r.cls !== 'STANDARD' ? dangerMask : null;
      const pf = this.pathField(ri, blockedMask, inTurret, avoidD, null);

      if (!r.stuck && room > 0 && coinCells.length > 0) {
        const coinScores = coinCells
          .filter((ci) => !blockedMask[ci] && !reserved[ci] && (!avoidD || !avoidD[ci]) && manhattan(r.x, r.y, ci % this.W, Math.trunc(ci / this.W)) <= 10)
          .map((ci) => ({ idx: ci, score: Math.min(this.coins[ci], room) * 4.5 }));
        if (pickFromScores(r, coinScores, pf)) continue;
      }

      const hereOre = this.ore[ri];
      if (room > 0 && hereOre > 0 && (this.tile[ri] !== '~' || hereOre >= rate)) {
        acts.set(r.id, { kind: 'X' });
        acted.add(r.id);
        continue;
      }

      if (r.stuck) continue;

      if (room > 0 && oreCells.length > 0) {
        const oreScores: Array<{ idx: number; score: number }> = [];
        for (const oi of oreCells) {
          if (blockedMask[oi] || reserved[oi] || (avoidD && avoidD[oi])) continue;
          const oilPen = this.tile[oi] === '~' ? 0.55 : 1.0;
          const hd = homeDist[oi] < INF ? homeDist[oi] : 25;
          const sc = (Math.min(this.ore[oi], room + rate * 2) * 1.4 + this.ore[oi] * 0.25) * oilPen / (1 + 0.04 * hd);
          oreScores.push({ idx: oi, score: sc });
        }
        if (pickFromScores(r, oreScores, pf)) continue;
      }

      if (r.cargo > 0 && goHome(r, pf)) continue;

      if (frontierCells.length > 0) {
        const expScores = frontierCells
          .filter((f) => !blockedMask[f.idx] && !reserved[f.idx] && (!avoidD || !avoidD[f.idx]))
          .map((f) => ({ idx: f.idx, score: 25 + f.unk * 8 - f.cd * 0.5 }));
        if (pickFromScores(r, expScores, pf)) continue;
      }

      if (r.cls === 'STANDARD' && view.enemies.length > 0) {
        const huntScores = view.enemies
          .filter((e) => !inTurret[e.y * this.W + e.x] && (e.cargo >= 20 || manhattan(e.x, e.y, hx, hy) <= 10))
          .map((e) => {
            const ei = e.y * this.W + e.x;
            for (let d = 0; d < 4; d++) {
              const nx = e.x + DX[d];
              const ny = e.y + DY[d];
              if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H) {
                const ni = ny * this.W + nx;
                if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !inTurret[ni]) {
                  return { idx: ni, score: 80 + e.cargo };
                }
              }
            }
            return { idx: ei, score: 0 };
          })
          .filter((x) => x.score > 0);
        if (pickFromScores(r, huntScores, pf)) continue;
      }
    }

    // Phase 5.5: Vault deadlock / yield breaker
    const emptyRovers = view.myRovers.filter((r) => !acted.has(r.id) && !r.stuck && r.cargo === 0 && manhattan(r.x, r.y, hx, hy) <= dr + 1);
    for (const r of emptyRovers) {
      const ri = r.y * this.W + r.x;
      if (ri === homeIdx || homeDist[ri] <= 1) {
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DX[d];
          const ny = r.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !inTurret[ni] && homeDist[ni] > homeDist[ri]) {
            moveByDir(r, d);
            break;
          }
        }
      }
    }

    // Soft-blocking fallback for full cargo rovers stuck behind allies near vault
    const emptyMask = new Uint8Array(this.N);
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.stuck || r.cargo < this.cargoCap(view, r.cls)) continue;
      const ri = r.y * this.W + r.x;
      const pf = this.pathField(ri, emptyMask, inTurret, null, softFriend);
      let bestTarget = -1;
      let bestD = INF;
      for (let dy = -dr; dy <= dr; dy++) {
        const ny = hy + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -dr; dx <= dr; dx++) {
          const nx = hx + dx;
          if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= dr) {
            const ci = ny * this.W + nx;
            if (pf.distArr[ci] < bestD && pf.firstDir[ci] >= 0) {
              bestD = pf.distArr[ci];
              bestTarget = ci;
            }
          }
        }
      }
      if (bestTarget >= 0) {
        const dir = pf.firstDir[bestTarget];
        const ni = (r.y + DY[dir]) * this.W + (r.x + DX[dir]);
        if (!blockedMask[ni]) moveByDir(r, dir);
      }
    }

    return { acts, spawn: chosenSpawn, upgrade: chosenUpgrade };
  }
}

export function createBotController(id: BotProfileId): BotController {
  switch (id) {
    case 'starter_python':
      return new StarterPythonBot();
    case 'starter_cpp':
      return new StarterCppBot();
    default:
      return new ConquestHeuristicBot();
  }
}

export const BOT_PROFILES: Array<{ id: BotProfileId; label: string; tagline: string }> = [
  {
    id: 'conquest_heuristic',
    label: 'Conquest Heuristic (Python Bot)',
    tagline: 'ROI-gated economy, Carrier relay, mine-safe pathing, deadlock breaker',
  },
  {
    id: 'starter_python',
    label: 'Starter Python',
    tagline: 'Fixed 6-rover spawn cycle, periodic Scout scans, Miner->Carrier transfers',
  },
  {
    id: 'starter_cpp',
    label: 'Starter C++',
    tagline: 'All-STANDARD fleet rushing nearest ore and adjacent combat',
  },
];
