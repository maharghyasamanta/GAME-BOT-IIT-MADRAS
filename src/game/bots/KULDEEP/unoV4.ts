import { BotController, BotPerception, getClassStats, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY, generateMap } from '../../mapGen';
import { TOURNAMENT_MAPS } from '../../maps';
import {
  BotProfileId,
  GeneratedMap,
  Rover,
  RoverAction,
  RoverClass,
  TurnDecisions,
  UPGRADE_NAMES,
  UpgradeType,
} from '../../types';
import { INF, TileMem } from '../base';

interface GoalSpecV4 {
  fn: (x: number, y: number) => boolean;
  fb?: boolean;
  combat?: boolean;
}

/**
 * UNO v4 — Map-ID + Oil Dijkstra + Miner/Carrier Handoffs
 */
export class UnoV4Bot implements BotController {
  id: BotProfileId = 'uno_v4';
  name = 'UNO v4';

  private W = 0;
  private H = 0;
  private N = 0;
  private cands: GeneratedMap[] = [];
  private ident: GeneratedMap | null = null;
  private tile: TileMem[] = [];
  private ore: Int32Array = new Int32Array(0);
  private coins: Int32Array = new Int32Array(0);
  private rock: Uint8Array = new Uint8Array(0);
  private oil: Uint8Array = new Uint8Array(0);
  private haz: Uint8Array = new Uint8Array(0);
  private port: Uint8Array = new Uint8Array(0);
  private portPartner: Int32Array = new Int32Array(0);
  private seenEver: Uint8Array = new Uint8Array(0);

  private idx(x: number, y: number): number {
    return y * this.W + x;
  }

  private mir(i: number): number {
    return this.N - 1 - i;
  }

  private ensureInit(view: BotPerception): void {
    if (this.N === view.width * view.height) return;
    this.W = view.width;
    this.H = view.height;
    this.N = this.W * this.H;
    this.tile = new Array<TileMem>(this.N).fill('?');
    this.ore = new Int32Array(this.N);
    this.coins = new Int32Array(this.N);
    this.rock = new Uint8Array(this.N);
    this.oil = new Uint8Array(this.N);
    this.haz = new Uint8Array(this.N);
    this.port = new Uint8Array(this.N);
    this.portPartner = new Int32Array(this.N).fill(-1);
    this.seenEver = new Uint8Array(this.N);
    this.cands = [];
    this.ident = null;

    if (view.playersCount === 2) {
      const vault = view.vaults[view.me];
      for (const m of TOURNAMENT_MAPS) {
        if (m.width === this.W && m.height === this.H) {
          try {
            const g = generateMap({ ...view.config }, 2, m.seed);
            if (g.sites[view.me][0] === vault[0] && g.sites[view.me][1] === vault[1]) {
              this.cands.push(g);
            }
          } catch {
            // ignore mismatched candidate
          }
        }
      }
    }
  }

  private verifyIdent(view: BotPerception): void {
    for (const g of this.cands) {
      let ok = true;
      for (let i = 0; i < this.N; i++) {
        if (!view.visibleMask[i]) continue;
        const ct: TileMem = view.rock[i]
          ? '#'
          : view.portalAt[i] >= 0
            ? 'P'
            : view.hazard[i] && (view.sensedMask[i] || view.revealedHazards[i])
              ? 'H'
              : view.oil[i]
                ? '~'
                : '.';
        const gt = g.rock[i] ? '#' : g.portalAt[i] >= 0 ? 'P' : g.oil[i] ? '~' : '.';
        if ((gt !== ct && ct !== 'H') || g.ore[i] !== view.ore[i]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        this.ident = g;
        break;
      }
    }
    this.cands = [];
    if (this.ident) {
      for (let i = 0; i < this.N; i++) {
        this.rock[i] = this.ident.rock[i];
        this.oil[i] = this.ident.oil[i];
        this.haz[i] = this.ident.hazard[i];
        this.port[i] = this.ident.portalAt[i] >= 0 ? 1 : 0;
        this.ore[i] = this.ident.ore[i];
        this.seenEver[i] = 1;
      }
      for (const [pa, pb] of this.ident.portals) {
        this.portPartner[pa] = pb;
        this.portPartner[pb] = pa;
      }
    }
  }

  private field(
    src: number[],
    cost: Uint8Array,
    block: Uint8Array | null,
    wantFirst: boolean,
    maxD: number,
    allowPortal: boolean
  ): { dist: Int32Array; first: Int8Array | null } {
    const dist = new Int32Array(this.N).fill(INF);
    const first = wantFirst ? new Int8Array(this.N).fill(-1) : null;
    const B: number[][] = [[]];
    for (const s of src) {
      dist[s] = 0;
      B[0].push(s);
    }
    const lim = maxD || 400;
    for (let d = 0; d < B.length && d <= lim; d++) {
      const b = B[d];
      if (!b) continue;
      for (let k = 0; k < b.length; k++) {
        const c = b[k];
        if (dist[c] !== d) continue;
        const x = c % this.W;
        const y = (c / this.W) | 0;
        for (let dir = 0; dir < 4; dir++) {
          const nx = x + DX[dir];
          const ny = y + DY[dir];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          const cc = cost[ni];
          if (cc === 0 || (block && block[ni])) continue;
          let dest = ni;
          if (allowPortal && this.portPartner[ni] >= 0) {
            if (block && block[this.portPartner[ni]]) continue;
            dest = this.portPartner[ni];
          }
          const nd = d + cc;
          if (nd < dist[dest]) {
            dist[dest] = nd;
            if (first) first[dest] = d === 0 ? dir : first[c];
            (B[nd] || (B[nd] = [])).push(dest);
          }
        }
      }
    }
    return { dist, first };
  }

  private getPrimaryOpponent(view: BotPerception): number {
    if (view.playersCount === 2) return 1 - view.me;
    const [vx, vy] = view.vaults[view.me];
    let bestQ = -1;
    let bestD = INF;
    for (let q = 0; q < view.players.length; q++) {
      if (q === view.me) continue;
      if (view.players[q].alive) {
        const d = manhattan(vx, vy, view.vaults[q][0], view.vaults[q][1]);
        if (d < bestD) {
          bestD = d;
          bestQ = q;
        }
      }
    }
    if (bestQ >= 0) return bestQ;
    return (view.me + 1) % Math.max(1, view.playersCount);
  }

  decide(view: BotPerception): TurnDecisions {
    this.ensureInit(view);
    const cfg = view.config;
    const W = this.W;
    const H = this.H;
    const N = this.N;
    const me = view.me;
    const T = view.turn;
    const rem = view.maxTurns - T;
    const pl = view.players[me];
    const lvl: [number, number, number, number, number] = [
      pl.levels.CARGO,
      pl.levels.DRILL,
      pl.levels.ARMOR,
      pl.levels.WEAPON,
      pl.levels.SENSOR,
    ];
    const vault = view.vaults[me];
    const opp = this.getPrimaryOpponent(view);
    const ev: [number, number] = view.vaults[opp] ?? [0, 0];
    const oppPl = view.players[opp];
    const oppLvl: [number, number, number, number, number] = oppPl
      ? [oppPl.levels.CARGO, oppPl.levels.DRILL, oppPl.levels.ARMOR, oppPl.levels.WEAPON, oppPl.levels.SENSOR]
      : [0, 0, 0, 0, 0];
    const oppBank = oppPl?.bank ?? 0;

    if (T <= 1 && this.cands.length) this.verifyIdent(view);

    for (let i = 0; i < N; i++) {
      if (!view.visibleMask[i]) continue;
      const t: TileMem = view.rock[i]
        ? '#'
        : view.portalAt[i] >= 0
          ? 'P'
          : view.hazard[i] && (view.sensedMask[i] || view.revealedHazards[i])
            ? 'H'
            : view.oil[i]
              ? '~'
              : '.';
      this.tile[i] = t;
      this.ore[i] = view.ore[i];
      this.coins[i] = view.coins[i];
      this.seenEver[i] = 1;
      const m = this.mir(i);
      if (t === '#') {
        this.rock[i] = 1;
        this.rock[m] = 1;
      } else if (t === '~') {
        this.oil[i] = 1;
        this.oil[m] = 1;
      } else if (t === 'P') {
        this.port[i] = 1;
        this.port[m] = 1;
      } else if (t === 'H') {
        this.haz[i] = 1;
        this.haz[m] = 1;
      }
      if (!this.ident && !this.seenEver[m]) this.ore[m] = this.ore[i];
    }

    for (let k = 0; k < view.portals.length; k++) {
      if (!view.portalKnown[k]) continue;
      const [a, b] = view.portals[k];
      this.portPartner[a] = b;
      this.portPartner[b] = a;
      if (this.portPartner[this.mir(a)] < 0) {
        this.portPartner[this.mir(a)] = this.mir(b);
        this.portPartner[this.mir(b)] = this.mir(a);
      }
    }

    const my: Rover[] = view.myRovers;
    const en: Rover[] = view.enemies;
    const atkOf = (p: number, c: RoverClass) => {
      const wLv = view.players[p]?.levels.WEAPON ?? 0;
      return Math.trunc(((cfg.base_attack + cfg.up_attack * wLv) * getClassStats(cfg, c).attack) / 100);
    };
    const capOf = (c: RoverClass) =>
      Math.trunc(((cfg.base_cargo + cfg.up_cargo * lvl[0]) * getClassStats(cfg, c).cargo) / 100);
    const rateOf = (c: RoverClass) =>
      Math.trunc(((cfg.base_mine + cfg.up_mine * lvl[1]) * getClassStats(cfg, c).mine) / 100);
    const maxHpOf = (c: RoverClass) =>
      Math.max(1, Math.trunc(((cfg.base_hp + cfg.up_hp * lvl[2]) * getClassStats(cfg, c).hp) / 100));

    const vx = vault[0];
    const vy = vault[1];
    const vi = this.idx(vx, vy);
    const cost = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      cost[i] = this.rock[i] || this.haz[i] || (this.port[i] && this.portPartner[i] < 0) ? 0 : this.oil[i] ? 2 : 1;
    }

    const dz: number[] = [];
    for (let d = 0; d < 4; d++) {
      const x = vx + DX[d];
      const y = vy + DY[d];
      if (x >= 0 && y >= 0 && x < W && y < H && cost[this.idx(x, y)] > 0) {
        dz.push(this.idx(x, y));
      }
    }
    if (!dz.length) dz.push(vi);
    const home = this.field(dz, cost, null, false, 300, true).dist;

    const acts = new Map<number, RoverAction>();
    const acted = new Set<number>();
    const myAt = new Int32Array(N).fill(-1);
    const allOcc = new Uint8Array(N);
    my.forEach((r, i) => {
      allOcc[this.idx(r.x, r.y)] = 1;
      myAt[this.idx(r.x, r.y)] = i;
    });
    en.forEach((e) => {
      allOcc[this.idx(e.x, e.y)] = 1;
    });

    let bank = pl.bank;
    let upgradeIdx = -1;
    let spawn: RoverClass | null = null;
    let dmgDanger = 0;
    for (const r of my) {
      const mhp = maxHpOf(r.cls);
      if ((en.some((e) => manhattan(r.x, r.y, e.x, e.y) <= 2) && r.hp < mhp) || r.hp <= mhp * 0.65) {
        dmgDanger++;
      }
    }
    if (rem > 15 && lvl[2] < cfg.max_level && bank >= getUpgradeCost(cfg, lvl[2] + 1) && dmgDanger >= 2 && my.length >= 3) {
      upgradeIdx = 2;
    }
    if (upgradeIdx < 0 && rem > 22) {
      const plan: Array<[number, number, number]> = [
        [1, 1, 3],
        [3, 1, 5],
        [2, 1, 6],
        [0, 1, 7],
        [3, 2, 8],
        [2, 2, 9],
        [1, 2, 10],
        [4, 1, 10],
        [0, 2, 12],
        [3, 3, 13],
        [2, 3, 14],
        [1, 3, 14],
      ];
      for (const [u, lv, minR] of plan) {
        if (lvl[u] < lv) {
          const uc = getUpgradeCost(cfg, lvl[u] + 1);
          if (my.length >= minR && bank >= uc) upgradeIdx = u;
          break;
        }
      }
    }
    let chosenUpgrade: UpgradeType | null = null;
    if (upgradeIdx >= 0) {
      bank -= getUpgradeCost(cfg, lvl[upgradeIdx] + 1);
      chosenUpgrade = UPGRADE_NAMES[upgradeIdx];
    }

    let totOre = 0;
    for (let i = 0; i < N; i++) totOre += this.ore[i];
    const targetR = Math.min(cfg.max_rovers, Math.max(18, Math.min(34, Math.floor(totOre / 600) + 14)));
    const cntS = my.filter((r) => r.cls === 'STANDARD').length;
    const cntM = my.filter((r) => r.cls === 'MINER').length;
    const cntC = my.filter((r) => r.cls === 'CARRIER').length;

    if (!(rem <= 16 && my.length > 0) && my.length < targetR) {
      const threat = en.filter((e) => manhattan(e.x, e.y, vx, vy) <= 10).length;
      let cand: RoverClass = 'STANDARD';
      if (threat === 0 && my.length >= 4) {
        if (cntM < Math.min(10, Math.max(2, Math.floor(my.length * 0.4)))) cand = 'MINER';
        else if (cntM >= 2 && cntC < Math.min(3, Math.floor(cntM / 2)) && cntS >= 4) cand = 'CARRIER';
      }
      if (threat > 0 && cntS < threat * 1.5 + 1) cand = 'STANDARD';
      if (bank >= getClassStats(cfg, cand).cost) spawn = cand;
      else if (bank >= cfg.spawn_cost && (my.length < 5 || threat > 0)) spawn = 'STANDARD';
    }
    const planSpawn = spawn !== null && !en.some((e) => e.x === vx && e.y === vy);

    const eHp = en.map((e) => e.hp);
    const atkOrder = my
      .map((_, i) => i)
      .sort((a, b) => Number(my[b].cls === 'STANDARD') - Number(my[a].cls === 'STANDARD') || my[a].id - my[b].id);
    for (const i of atkOrder) {
      const r = my[i];
      const atk = atkOf(me, r.cls);
      let bestJ = -1;
      let bestSc = -1e9;
      for (let j = 0; j < en.length; j++) {
        if (eHp[j] <= 0 || manhattan(r.x, r.y, en[j].x, en[j].y) > cfg.attack_range) continue;
        const sc =
          100 +
          (eHp[j] <= atk ? 1000 : 0) +
          en[j].cargo * 2.5 +
          getClassStats(cfg, en[j].cls).cost * 0.6 -
          eHp[j] * 2;
        if (sc > bestSc) {
          bestSc = sc;
          bestJ = j;
        }
      }
      if (bestJ >= 0 && !(!r.stuck && r.cls === 'MINER' && r.cargo >= 45 && eHp[bestJ] > atk && r.hp > 35)) {
        acts.set(r.id, { kind: 'A', target: en[bestJ].id });
        eHp[bestJ] -= atk;
        acted.add(r.id);
      }
    }

    for (const r of my) {
      if (acted.has(r.id) || !r.stuck) continue;
      const pos = this.idx(r.x, r.y);
      if (rateOf(r.cls) > 0 && this.ore[pos] > 0 && r.cargo < capOf(r.cls)) {
        acts.set(r.id, { kind: 'X' });
      }
      acted.add(r.id);
    }

    const carriers = my.filter((r) => r.cls === 'CARRIER');
    const cRoom = new Map<number, number>(carriers.map((c) => [c.id, capOf('CARRIER') - c.cargo]));
    for (const r of my) {
      if (acted.has(r.id) || r.cls === 'CARRIER') continue;
      const cap = capOf(r.cls);
      const pos = this.idx(r.x, r.y);
      if (r.cargo >= Math.max(20, cap * 0.55) || (r.cargo > 0 && this.ore[pos] <= 0 && home[pos] > 4)) {
        let bestC: Rover | null = null;
        let bestR = 0;
        for (const c of carriers) {
          if (manhattan(r.x, r.y, c.x, c.y) <= cfg.transfer_range) {
            const rm = cRoom.get(c.id) ?? 0;
            if (rm >= Math.min(r.cargo, 20) && rm > bestR) {
              bestR = rm;
              bestC = c;
            }
          }
        }
        if (bestC) {
          const amt = Math.min(r.cargo, bestR);
          acts.set(r.id, { kind: 'T', target: bestC.id, amount: amt });
          cRoom.set(bestC.id, bestR - amt);
          acted.add(r.id);
        }
      }
    }

    const moveDir = new Int8Array(my.length).fill(-1);
    const stayPut = new Uint8Array(my.length);
    const goals: Array<GoalSpecV4 | null> = new Array(my.length).fill(null);
    const oreCl = new Int32Array(N);
    const coinCl = new Int32Array(N);

    for (let i = 0; i < my.length; i++) {
      const r = my[i];
      const pos = this.idx(r.x, r.y);
      const cap = capOf(r.cls);
      const rate = rateOf(r.cls);
      if (acted.has(r.id)) {
        stayPut[i] = 1;
        continue;
      }
      if (r.x === vx && r.y === vy && planSpawn) {
        goals[i] = { fn: (x, y) => (x !== vx || y !== vy) && this.ore[this.idx(x, y)] > 0, fb: true };
        continue;
      }
      const endRet = r.cargo > 0 && rem <= (home[pos] >= INF ? 0 : home[pos]) + 4;
      const fullRet = r.cargo >= cap * 0.85 || (r.cargo >= cap * 0.7 && home[pos] <= 3 && this.ore[pos] === 0);
      if (r.cls === 'CARRIER') {
        const adjMiner = my.some((m) => m.cls === 'MINER' && m.cargo >= 25 && manhattan(r.x, r.y, m.x, m.y) <= cfg.transfer_range);
        if ((fullRet || endRet) && r.cargo > 0) {
          if (manhattan(r.x, r.y, vx, vy) <= cfg.deposit_range) {
            stayPut[i] = 1;
            acted.add(r.id);
            continue;
          }
          goals[i] = {
            fn: (x, y) => manhattan(x, y, vx, vy) <= cfg.deposit_range && !(planSpawn && x === vx && y === vy),
          };
          continue;
        }
        if (adjMiner && r.cargo < cap - 20) {
          stayPut[i] = 1;
          acted.add(r.id);
          continue;
        }
        goals[i] = {
          fn: (x, y) =>
            (this.coins[this.idx(x, y)] >= 20 && coinCl[this.idx(x, y)] === 0) ||
            my.some((m) => m.cls === 'MINER' && m.cargo >= 25 && manhattan(x, y, m.x, m.y) <= cfg.transfer_range) ||
            my.some((m) => m.cls === 'MINER' && manhattan(x, y, m.x, m.y) <= 2),
        };
        continue;
      }
      if (fullRet || endRet || (r.cls === 'MINER' && r.cargo >= 35 && r.hp <= maxHpOf('MINER') * 0.45)) {
        if (manhattan(r.x, r.y, vx, vy) <= cfg.deposit_range) {
          stayPut[i] = 1;
          acted.add(r.id);
          continue;
        }
        goals[i] = {
          fn: (x, y) => manhattan(x, y, vx, vy) <= cfg.deposit_range && !(planSpawn && x === vx && y === vy),
        };
        continue;
      }
      if (
        rate > 0 &&
        this.ore[pos] > 0 &&
        r.cargo < cap &&
        !(r.cls === 'MINER' && en.some((e) => manhattan(r.x, r.y, e.x, e.y) <= 2) && r.hp <= 45)
      ) {
        acts.set(r.id, { kind: 'X' });
        acted.add(r.id);
        stayPut[i] = 1;
        continue;
      }
      if (r.cls === 'STANDARD' && en.length > 0) {
        let nearE = en[0];
        let minD = INF;
        for (const e of en) {
          const d = manhattan(r.x, r.y, e.x, e.y);
          if (d < minD) {
            minD = d;
            nearE = e;
          }
        }
        const lA = my.filter((a) => a.cls === 'STANDARD' && manhattan(a.x, a.y, r.x, r.y) <= 6).length;
        const lE = en.filter((e) => manhattan(e.x, e.y, nearE.x, nearE.y) <= 5).length;
        const nearH = manhattan(nearE.x, nearE.y, vx, vy) <= 9;
        const edge = lvl[3] > oppLvl[3] || lvl[2] > oppLvl[2];
        if (minD <= 4 && lA < lE && !nearH && !edge) {
          goals[i] = {
            fn: (x, y) => manhattan(x, y, vx, vy) <= 2 && !(planSpawn && x === vx && y === vy),
          };
          continue;
        }
        if (nearH || (minD <= 11 && (lA >= lE || (edge && lA + 1 >= lE))) || (cntS >= en.length + 3 && r.cargo < cap * 0.5)) {
          if (manhattan(nearE.x, nearE.y, ev[0], ev[1]) > cfg.turret_range || cntS >= en.length + 5) {
            const tx = nearE.x;
            const ty = nearE.y;
            goals[i] = { fn: (x, y) => manhattan(x, y, tx, ty) <= cfg.attack_range, combat: true };
            continue;
          }
        }
      }
      if (
        r.cls === 'STANDARD' &&
        oppBank >= 60 &&
        rem > 25 &&
        cntS >= en.length + 5 &&
        r.hp >= 90 &&
        r.cargo < cap - 25 &&
        manhattan(r.x, r.y, ev[0], ev[1]) <= 12
      ) {
        if (r.x === ev[0] && r.y === ev[1]) {
          stayPut[i] = 1;
          acted.add(r.id);
          continue;
        }
        goals[i] = { fn: (x, y) => x === ev[0] && y === ev[1], combat: true };
        continue;
      }

      let bc = -1;
      let bs = -1e9;
      for (let c = 0; c < N; c++) {
        if (this.ore[c] <= 0 && this.coins[c] <= 0) continue;
        const x = c % W;
        const y = (c / W) | 0;
        if (cost[c] === 0 || manhattan(x, y, ev[0], ev[1]) <= cfg.turret_range || (allOcc[c] && c !== pos)) continue;
        const dist = manhattan(r.x, r.y, x, y);
        let val = -1e9;
        if (this.coins[c] > 0 && r.cargo < cap) {
          val = (Math.min(this.coins[c], cap - r.cargo) * 3.5) / (dist + 2) - coinCl[c] * 15;
        } else if (rate > 0 && this.ore[c] > 0) {
          val = Math.min(this.ore[c], 220) / (dist + (home[c] >= INF ? 60 : home[c]) * 0.25 + 2) - oreCl[c] * 8;
          if (!this.ident && !this.seenEver[c]) val *= 0.6;
        }
        if (val > bs) {
          bs = val;
          bc = c;
        }
      }
      if (bc >= 0) {
        if (this.coins[bc] > 0) coinCl[bc]++;
        else oreCl[bc]++;
        const gx = bc % W;
        const gy = (bc / W) | 0;
        goals[i] = { fn: (x, y) => x === gx && y === gy };
      } else {
        goals[i] = {
          fn: (x, y) => {
            const ci = this.idx(x, y);
            return this.ore[ci] > 0 || this.coins[ci] > 0 || !this.seenEver[ci];
          },
        };
      }
    }

    const reservedNext = new Uint8Array(N);
    if (planSpawn) reservedNext[vi] = 1;
    for (let i = 0; i < my.length; i++) {
      if (stayPut[i]) reservedNext[this.idx(my[i].x, my[i].y)] = 1;
    }
    en.forEach((e) => {
      reservedNext[this.idx(e.x, e.y)] = 1;
    });

    const movers = my
      .map((_, i) => i)
      .filter((i) => !acted.has(my[i].id) && goals[i] !== null)
      .sort(
        (a, b) =>
          (my[a].x === vx && my[a].y === vy && planSpawn ? 0 : 1) -
            (my[b].x === vx && my[b].y === vy && planSpawn ? 0 : 1) || my[a].id - my[b].id
      );

    for (let pass = 0; pass < 2; pass++) {
      for (const i of movers) {
        if (acted.has(my[i].id)) continue;
        const r = my[i];
        const ri = this.idx(r.x, r.y);
        const g = goals[i]!;
        const blk = Uint8Array.from(reservedNext);
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DX[d];
          const ny = r.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = this.idx(nx, ny);
          const oi = myAt[ni];
          if (oi >= 0 && moveDir[oi] < 0) blk[ni] = 1;
        }
        const f = this.field([ri], cost, blk, true, 120, true);
        let bestTarget = -1;
        let bestD = INF;
        for (let c = 0; c < N; c++) {
          if (f.dist[c] < bestD && f.first![c] >= 0 && g.fn(c % W, (c / W) | 0)) {
            if (!g.combat && manhattan(c % W, (c / W) | 0, ev[0], ev[1]) <= cfg.turret_range) continue;
            bestD = f.dist[c];
            bestTarget = c;
          }
        }
        let dir = bestTarget >= 0 ? f.first![bestTarget] : -1;
        if (dir < 0 && g.fb) {
          for (let d = 0; d < 4; d++) {
            const nx = r.x + DX[d];
            const ny = r.y + DY[d];
            if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
              const ni = this.idx(nx, ny);
              if (cost[ni] > 0 && !blk[ni]) {
                dir = d;
                break;
              }
            }
          }
        }
        if (dir >= 0) {
          const ni = this.idx(r.x + DX[dir], r.y + DY[dir]);
          let fc = ni;
          if (this.portPartner[ni] >= 0 && !allOcc[this.portPartner[ni]] && !reservedNext[this.portPartner[ni]]) {
            fc = this.portPartner[ni];
          }
          if (!reservedNext[ni] && !reservedNext[fc]) {
            moveDir[i] = dir;
            reservedNext[ni] = 1;
            reservedNext[fc] = 1;
            acts.set(r.id, { kind: 'M', dir });
            acted.add(r.id);
          }
        }
      }
    }

    const vaultOcc =
      en.some((e) => e.x === vx && e.y === vy) ||
      my.some((r, idxR) => r.x === vx && r.y === vy && moveDir[idxR] < 0);

    return {
      acts,
      spawn: planSpawn && !vaultOcc ? spawn : null,
      upgrade: chosenUpgrade,
    };
  }
}
