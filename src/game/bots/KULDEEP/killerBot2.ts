import { BotController, BotPerception, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from '../../types';
import { BaseBotMemory } from '../base';

const COIN_WEIGHT = 2.0;
const FULL_RATIO = 0.85;
const SOFT_ROVER_CAP = 14;
const EARLY_ROVERS = 6;
const HUNTER_RATIO_CALM = 0.3;
const HUNTER_RATIO_WAR = 0.45;
const CHASE_RADIUS = 14;
const MAX_LEVEL = 3;

const UPGRADE_PLAN: Array<{ name: UpgradeType; target: number }> = [
  { name: 'DRILL', target: 1 },
  { name: 'WEAPON', target: 1 },
  { name: 'CARGO', target: 1 },
  { name: 'SENSOR', target: 1 },
  { name: 'ARMOR', target: 1 },
  { name: 'DRILL', target: 2 },
  { name: 'WEAPON', target: 2 },
  { name: 'CARGO', target: 2 },
  { name: 'ARMOR', target: 2 },
  { name: 'WEAPON', target: 3 },
  { name: 'DRILL', target: 3 },
  { name: 'CARGO', target: 3 },
  { name: 'ARMOR', target: 3 },
  { name: 'SENSOR', target: 2 },
];

export class KillerBot2 extends BaseBotMemory implements BotController {
  id: BotProfileId = 'killer_bot_2';
  name = 'Killer Bot 2.0';

  private walls = new Set<number>();
  private failCount = new Map<number, number>();
  private lastMove = new Map<number, { x: number; y: number; d: number; turn: number }>();
  private target = new Map<number, number>();
  private maxHpSeen = 100;

  private distV: Int32Array = new Int32Array(0);
  private enemyVdist: Int32Array = new Int32Array(0);
  private enemyVaults: Array<[number, number]> = [];
  private danger = new Set<number>();
  private resources: number[] = [];

  private inb(x: number, y: number): boolean {
    return x >= 0 && x < this.W && y >= 0 && y < this.H;
  }

  private isWall(p: number): boolean {
    return this.walls.has(p) || this.tile[p] === '#';
  }

  private learnWalls(view: BotPerception): void {
    const [vx, vy] = view.vaults[view.me];
    for (const r of view.myRovers) {
      const lm = this.lastMove.get(r.id);
      if (!lm) continue;
      if (lm.turn !== view.turn - 1) continue;
      if (r.x === lm.x && r.y === lm.y && !r.stuck) {
        const nx = lm.x + DX[lm.d];
        const ny = lm.y + DY[lm.d];
        if (!this.inb(nx, ny)) continue;
        const p = ny * this.W + nx;
        if (nx === vx && ny === vy) continue;
        const nextCount = (this.failCount.get(p) ?? 0) + 1;
        this.failCount.set(p, nextCount);
        if (nextCount >= 3) {
          this.walls.add(p);
        }
      }
    }
  }

  private bfsMap(
    sx: number,
    sy: number,
    blocked: Set<number>,
    avoid: Set<number> | null = null
  ): { dist: Int32Array; first: Int8Array } {
    const dist = new Int32Array(this.N).fill(-1);
    const first = new Int8Array(this.N).fill(-1);
    const s = sy * this.W + sx;
    dist[s] = 0;
    const q: number[] = [s];
    for (let h = 0; h < q.length; h++) {
      const cur = q[h];
      const x = cur % this.W;
      const y = Math.trunc(cur / this.W);
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const p = ny * this.W + nx;
        if (dist[p] !== -1 || this.isWall(p) || blocked.has(p)) continue;
        if (avoid && avoid.has(p)) continue;
        dist[p] = dist[cur] + 1;
        first[p] = cur === s ? d : first[cur];
        q.push(p);
      }
    }
    return { dist, first };
  }

  private enemiesInRange(view: BotPerception, x: number, y: number): Rover[] {
    const rng = view.config.attack_range;
    return view.enemies.filter((e) => manhattan(e.x, e.y, x, y) <= rng);
  }

  private countNear(group: Rover[], x: number, y: number, radius: number, excludeId?: number): number {
    let count = 0;
    for (const g of group) {
      if (g.id !== excludeId && manhattan(g.x, g.y, x, y) <= radius) {
        count++;
      }
    }
    return count;
  }

  private cargoCap(view: BotPerception): number {
    return view.config.base_cargo + view.config.up_cargo * view.players[view.me].levels.CARGO;
  }

  private nextUpgrade(view: BotPerception): { name: UpgradeType; cost: number } | null {
    const lvl = view.players[view.me].levels;
    const maxLv = Math.min(MAX_LEVEL, view.config.max_level);
    for (const step of UPGRADE_PLAN) {
      const curLv = lvl[step.name];
      if (curLv < step.target && curLv < maxLv) {
        const cost = getUpgradeCost(view.config, curLv + 1);
        return { name: step.name, cost };
      }
    }
    return null;
  }

  private economy(view: BotPerception): { spawn: boolean; upgrade: UpgradeType | null } {
    let bank = view.players[view.me].bank;
    const n = view.myRovers.length;
    const tl = view.maxTurns - view.turn;
    const scost = view.config.spawn_cost;
    const cap = Math.min(view.config.max_rovers, SOFT_ROVER_CAP);
    const nxt = this.nextUpgrade(view);

    let spawn = false;
    let upgrade: UpgradeType | null = null;

    const canUp = (b: number) => nxt !== null && tl > 20 && b >= nxt.cost;
    const canSp = (b: number) => n < cap && tl > 30 && b >= scost;

    if (n < EARLY_ROVERS) {
      if (canSp(bank)) {
        spawn = true;
        bank -= scost;
      }
      if (n >= 4 && canUp(bank) && nxt) {
        upgrade = nxt.name;
      }
    } else {
      if (canUp(bank) && nxt) {
        upgrade = nxt.name;
        bank -= nxt.cost;
      }
      const reserve = nxt ? Math.trunc(nxt.cost * 0.5) : 0;
      if (canSp(bank - reserve)) {
        spawn = true;
      }
    }
    return { spawn, upgrade };
  }

  private doMove(
    view: BotPerception,
    r: Rover,
    d: number,
    claimed: Set<number>,
    acts: Map<number, RoverAction>
  ): void {
    acts.set(r.id, { kind: 'M', dir: d });
    const oldIdx = r.y * this.W + r.x;
    const newIdx = (r.y + DY[d]) * this.W + (r.x + DX[d]);
    claimed.delete(oldIdx);
    claimed.add(newIdx);
    this.lastMove.set(r.id, { x: r.x, y: r.y, d, turn: view.turn });
  }

  private analyseMap(view: BotPerception): void {
    const [vx, vy] = view.vaults[view.me];
    const emptySet = new Set<number>();
    this.distV = this.bfsMap(vx, vy, emptySet).dist;
    this.enemyVdist = new Int32Array(this.N).fill(-1);
    this.enemyVaults = [];

    for (let p = 0; p < view.vaults.length; p++) {
      if (p === view.me) continue;
      if (p < view.players.length && !view.players[p].alive) continue;
      const [ex, ey] = view.vaults[p];
      this.enemyVaults.push([ex, ey]);
      const d = this.bfsMap(ex, ey, emptySet).dist;
      for (let i = 0; i < this.N; i++) {
        if (d[i] !== -1 && (this.enemyVdist[i] === -1 || d[i] < this.enemyVdist[i])) {
          this.enemyVdist[i] = d[i];
        }
      }
    }

    this.danger = new Set<number>();
    const reach = view.config.attack_range + 1;
    for (const e of view.enemies) {
      for (let dy = -reach; dy <= reach; dy++) {
        const rem = reach - Math.abs(dy);
        for (let dx = -rem; dx <= rem; dx++) {
          const nx = e.x + dx;
          const ny = e.y + dy;
          if (this.inb(nx, ny)) {
            this.danger.add(ny * this.W + nx);
          }
        }
      }
    }

    this.resources = [];
    for (let i = 0; i < this.N; i++) {
      if (this.ore[i] > 0 || this.coins[i] > 0) {
        this.resources.push(i);
      }
    }
  }

  private resourceScore(idx: number, dist: Int32Array, space: number): number {
    const d = dist[idx];
    if (d < 0) return -1.0;
    const oreVal = Math.min(this.ore[idx], Math.max(space, 0));
    const val = oreVal + this.coins[idx] * COIN_WEIGHT;
    if (val <= 0) return -1.0;
    const dv = this.distV[idx] >= 0 ? this.distV[idx] : 30;
    let score = val / (d + 1.0 + 0.5 * dv + 2.0);
    const ev = this.enemyVdist[idx];
    if (ev >= 0) {
      if (ev + 3 < dv) {
        score *= 0.7;
      } else if (dv + 3 < ev) {
        score *= 1.15;
      }
    }
    return score;
  }

  private tryFlee(
    view: BotPerception,
    r: Rover,
    claimed: Set<number>,
    acts: Map<number, RoverAction>
  ): boolean {
    const [vx, vy] = view.vaults[view.me];
    if (r.x === vx && r.y === vy) return false;
    const vi = vy * this.W + vx;
    const blocked = new Set(claimed);
    blocked.delete(vi);
    const { dist, first } = this.bfsMap(r.x, r.y, blocked);
    if (dist[vi] > 0 && first[vi] >= 0) {
      this.doMove(view, r, first[vi], claimed, acts);
      return true;
    }

    let bestD = -1;
    let bestVal = view.enemies.length
      ? Math.min(...view.enemies.map((e) => manhattan(e.x, e.y, r.x, r.y)))
      : 99;
    for (let d = 0; d < 4; d++) {
      const nx = r.x + DX[d];
      const ny = r.y + DY[d];
      if (!this.inb(nx, ny)) continue;
      const p = ny * this.W + nx;
      if (this.isWall(p) || claimed.has(p)) continue;
      const val = view.enemies.length
        ? Math.min(...view.enemies.map((e) => manhattan(e.x, e.y, nx, ny)))
        : 99;
      if (val > bestVal) {
        bestVal = val;
        bestD = d;
      }
    }
    if (bestD >= 0) {
      this.doMove(view, r, bestD, claimed, acts);
      return true;
    }
    return false;
  }

  private goBank(
    view: BotPerception,
    r: Rover,
    claimed: Set<number>,
    acts: Map<number, RoverAction>,
    useAvoid: boolean
  ): boolean {
    const [vx, vy] = view.vaults[view.me];
    const vi = vy * this.W + vx;
    const blocked = new Set(claimed);
    blocked.delete(vi);
    let avoid: Set<number> | null = null;
    if (useAvoid && this.danger.size > 0) {
      avoid = new Set(this.danger);
      avoid.delete(r.y * this.W + r.x);
    }
    let { dist, first } = this.bfsMap(r.x, r.y, blocked, avoid);
    if (dist[vi] <= 0 && avoid) {
      ({ dist, first } = this.bfsMap(r.x, r.y, blocked));
    }
    if (dist[vi] > 0 && first[vi] >= 0) {
      this.doMove(view, r, first[vi], claimed, acts);
      return true;
    }
    return false;
  }

  private goCollect(
    view: BotPerception,
    r: Rover,
    claimed: Set<number>,
    reserved: Map<number, number>,
    acts: Map<number, RoverAction>,
    hunter: boolean
  ): boolean {
    const pos = r.y * this.W + r.x;
    const cap = this.cargoCap(view);
    const space = cap - r.cargo;

    if (this.ore[pos] > 0 && space > 0) {
      acts.set(r.id, { kind: 'X' });
      reserved.set(pos, r.id);
      return true;
    }

    let avoid: Set<number> | null = null;
    if (view.enemies.length > 0 && !hunter) {
      avoid = new Set(this.danger);
      avoid.delete(pos);
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const { dist, first } = this.bfsMap(r.x, r.y, claimed, avoid);
      let best = -1;
      let bestS = 0.0;
      for (const idx of this.resources) {
        if (idx === pos) continue;
        const owner = reserved.get(idx);
        if (owner !== undefined && owner !== r.id) continue;
        let s = this.resourceScore(idx, dist, space);
        if (s <= 0) continue;
        if (this.target.get(r.id) === idx) {
          s *= 1.3;
        }
        if (s > bestS) {
          best = idx;
          bestS = s;
        }
      }
      if (best >= 0 && dist[best] > 0 && first[best] >= 0) {
        reserved.set(best, r.id);
        this.target.set(r.id, best);
        this.doMove(view, r, first[best], claimed, acts);
        return true;
      }
      if (avoid === null) break;
      avoid = null;
    }
    return false;
  }

  private goChase(
    view: BotPerception,
    r: Rover,
    claimed: Set<number>,
    acts: Map<number, RoverAction>
  ): boolean {
    if (view.enemies.length === 0) return false;
    const { dist, first } = this.bfsMap(r.x, r.y, claimed);
    const rng = view.config.attack_range;
    const allies = this.countNear(view.myRovers, r.x, r.y, 5, r.id);
    let bestDir = -1;
    let bestScore = 1e9;

    for (const e of view.enemies) {
      const mob = this.countNear(view.enemies, e.x, e.y, 3);
      if (mob > allies + 2) continue;
      let bp = -1;
      let bd = 1e9;
      for (let dy = -rng; dy <= rng; dy++) {
        const rem = rng - Math.abs(dy);
        for (let dx = -rem; dx <= rem; dx++) {
          const nx = e.x + dx;
          const ny = e.y + dy;
          if (!this.inb(nx, ny)) continue;
          const p = ny * this.W + nx;
          if (dist[p] > 0 && dist[p] < bd) {
            bp = p;
            bd = dist[p];
          }
        }
      }
      if (bp < 0 || bd > CHASE_RADIUS) continue;
      const score = bd - (e.cargo >= 30 ? 4 : 0) - (e.hp < this.maxHpSeen * 0.5 ? 3 : 0);
      if (score < bestScore && first[bp] >= 0) {
        bestScore = score;
        bestDir = first[bp];
      }
    }

    if (bestDir >= 0) {
      this.doMove(view, r, bestDir, claimed, acts);
      return true;
    }
    return false;
  }

  private goPatrol(
    view: BotPerception,
    r: Rover,
    claimed: Set<number>,
    acts: Map<number, RoverAction>,
    hunter: boolean
  ): boolean {
    const { dist, first } = this.bfsMap(r.x, r.y, claimed);
    if (hunter && this.enemyVaults.length > 0) {
      let best = -1;
      let bd = 1e9;
      for (const [ex, ey] of this.enemyVaults) {
        for (let i = 0; i < this.N; i++) {
          if (dist[i] > 0 && dist[i] < bd && manhattan(i % this.W, Math.trunc(i / this.W), ex, ey) === 3) {
            best = i;
            bd = dist[i];
          }
        }
      }
      if (best >= 0 && first[best] >= 0) {
        this.doMove(view, r, first[best], claimed, acts);
        return true;
      }
      return false;
    }

    let best = -1;
    let bd = 1e9;
    for (let i = 0; i < this.N; i++) {
      if (this.tile[i] === '?' && dist[i] > 0 && dist[i] < bd) {
        best = i;
        bd = dist[i];
      }
    }
    if (best >= 0 && first[best] >= 0) {
      this.doMove(view, r, first[best], claimed, acts);
      return true;
    }
    return false;
  }

  decide(view: BotPerception): TurnDecisions {
    this.syncPerception(view);
    for (const r of view.myRovers) this.maxHpSeen = Math.max(this.maxHpSeen, r.hp);
    for (const e of view.enemies) this.maxHpSeen = Math.max(this.maxHpSeen, e.hp);
    this.learnWalls(view);

    const acts = new Map<number, RoverAction>();
    if (!view.players.length || view.me >= view.players.length) {
      return { acts, spawn: null, upgrade: null };
    }

    const { spawn, upgrade } = this.economy(view);
    const chosenSpawn: RoverClass | null = spawn ? 'STANDARD' : null;

    this.analyseMap(view);
    const tl = view.maxTurns - view.turn;
    const cap = this.cargoCap(view);
    const [vx, vy] = view.vaults[view.me];
    const vi = vy * this.W + vx;

    const claimed = new Set<number>();
    for (const r of view.myRovers) claimed.add(r.y * this.W + r.x);
    for (const e of view.enemies) claimed.add(e.y * this.W + e.x);

    const reserved = new Map<number, number>();
    for (const r of view.myRovers) {
      const p = r.y * this.W + r.x;
      if (this.ore[p] > 0) reserved.set(p, r.id);
    }

    const sortedMine = [...view.myRovers].sort((a, b) => a.id - b.id);
    const n = sortedMine.length;
    const ratio = view.enemies.length > 0 ? HUNTER_RATIO_WAR : HUNTER_RATIO_CALM;
    const k = n >= 3 ? Math.round(n * ratio) : 0;
    const hunters = new Set<number>(sortedMine.slice(0, k).map((r) => r.id));

    for (const r of sortedMine) {
      const x = r.x;
      const y = r.y;
      const pos = y * this.W + x;
      const hunter = hunters.has(r.id);
      const atVault = pos === vi;

      // 1. Combat: fight smart, flee when outmatched
      const targets = this.enemiesInRange(view, x, y);
      if (targets.length > 0) {
        const allies = this.countNear(view.myRovers, x, y, 3, r.id);
        const foes = this.countNear(view.enemies, x, y, 3);
        const low = r.hp < this.maxHpSeen * 0.3;
        const loaded = r.cargo >= cap * 0.7;
        const outnumbered = foes > allies + 1;
        if ((low && foes > allies) || (loaded && outnumbered)) {
          if (this.tryFlee(view, r, claimed, acts)) continue;
        }
        const tgt = targets.reduce((best, cur) => {
          const bDist = manhattan(best.x, best.y, x, y);
          const cDist = manhattan(cur.x, cur.y, x, y);
          if (cur.hp !== best.hp) return cur.hp < best.hp ? cur : best;
          return cDist < bDist ? cur : best;
        });
        acts.set(r.id, { kind: 'A', target: tgt.id });
        continue;
      }

      // 2. Bank: full, endgame, or in danger with loot
      const cargo = r.cargo;
      if (cargo > 0 && !atVault) {
        const dv = this.distV[pos];
        const endgame = dv >= 0 && tl <= dv + 4;
        const full = cargo >= cap * FULL_RATIO;
        const scared = cargo >= cap * 0.4 && this.danger.has(pos);
        if (full || endgame || scared) {
          if (this.goBank(view, r, claimed, acts, !endgame)) continue;
        }
      }

      // 3. Hunter: stalk enemies when they're around
      if (hunter && cargo < cap * 0.6 && tl > 8) {
        if (this.goChase(view, r, claimed, acts)) continue;
      }

      // 4. Economy: best ore/coins on the map
      if (tl > 2 && this.goCollect(view, r, claimed, reserved, acts, hunter)) {
        continue;
      }

      // 5. Leftover cargo -> bank
      if (cargo > 0 && !atVault) {
        if (this.goBank(view, r, claimed, acts, true)) continue;
      }

      // 6. Explore / ambush
      this.goPatrol(view, r, claimed, acts, hunter);
    }

    return { acts, spawn: chosenSpawn, upgrade };
  }
}
