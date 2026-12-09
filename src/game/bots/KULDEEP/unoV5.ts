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

/**
 * UNO v5 — Ultimate Bot for Rover Wars Arena
 */
export class UnoV5Bot implements BotController {
  id: BotProfileId = 'uno_v5';
  name = 'UNO v5';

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
  private armyLatch = false;
  private rallyCell = -1;
  private targets = new Map<number, number>();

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
    this.armyLatch = false;
    this.rallyCell = -1;
    this.targets.clear();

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
            // ignore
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

  private getEnemyVault(view: BotPerception): [number, number] {
    if (view.playersCount === 2) return view.vaults[1 - view.me] ?? [0, 0];
    const [vx, vy] = view.vaults[view.me];
    let bestVault: [number, number] = view.vaults[(view.me + 1) % Math.max(1, view.playersCount)] ?? [0, 0];
    let bestD = INF;
    for (let q = 0; q < view.players.length; q++) {
      if (q === view.me) continue;
      if (view.players[q].alive) {
        const d = manhattan(vx, vy, view.vaults[q][0], view.vaults[q][1]);
        if (d < bestD) {
          bestD = d;
          bestVault = view.vaults[q];
        }
      }
    }
    return bestVault;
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
    const ev = this.getEnemyVault(view);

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
    const inDz = (r: Rover) => manhattan(r.x, r.y, vx, vy) <= cfg.deposit_range;

    if (this.rallyCell < 0) {
      const cf = this.field([this.idx(Math.trunc(W / 2), Math.trunc(H / 2))], cost, null, false, 400, false).dist;
      let b = -1;
      let bs = INF;
      for (let i = 0; i < N; i++) {
        if (cost[i] === 0 || home[i] >= INF || home[i] < 4 || home[i] > 8) continue;
        if (cf[i] < bs) {
          bs = cf[i];
          b = i;
        }
      }
      this.rallyCell = b >= 0 ? b : dz[0];
    }

    const acts = new Map<number, RoverAction>();
    const acted = new Set<number>();
    const planned = new Map<number, number>();
    const blocked = new Uint8Array(N);
    for (const e of en) blocked[this.idx(e.x, e.y)] = 1;
    for (const r of my) blocked[this.idx(r.x, r.y)] = 1;

    const items: Array<{ e: Rover; att: Rover[]; tot: number; kill: boolean; val: number }> = [];
    for (const e of en) {
      const att = my.filter((r) => manhattan(r.x, r.y, e.x, e.y) <= cfg.attack_range);
      if (att.length) {
        const tot = att.reduce((s, r) => s + atkOf(me, r.cls), 0);
        items.push({ e, att, tot, kill: tot >= e.hp, val: getClassStats(cfg, e.cls).cost + e.cargo });
      }
    }
    items.sort((a, b) => Number(b.kill) - Number(a.kill) || b.val - a.val || a.e.hp - b.e.hp);
    for (const it of items) {
      let sum = 0;
      for (const r of it.att) {
        if (acted.has(r.id)) continue;
        if (sum >= it.e.hp && it.kill) break;
        acts.set(r.id, { kind: 'A', target: it.e.id });
        acted.add(r.id);
        planned.set(r.id, this.idx(r.x, r.y));
        sum += atkOf(me, r.cls);
      }
    }

    const cntS = my.filter((r) => r.cls === 'STANDARD').length;
    const cntM = my.filter((r) => r.cls === 'MINER').length;
    const cntC = my.filter((r) => r.cls === 'CARRIER').length;
    const threat = en.filter((e) => manhattan(e.x, e.y, vx, vy) <= 10).length;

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
    if (rem > 20 && lvl[2] < cfg.max_level && bank >= getUpgradeCost(cfg, lvl[2] + 1) && dmgDanger >= 2 && my.length >= 4) {
      upgradeIdx = 2;
    }
    if (upgradeIdx < 0 && rem > 30) {
      const plan: Array<[number, number, number]> = [
        [1, 1, 3],
        [0, 1, 6],
        [3, 1, 6],
        [2, 1, 7],
        [3, 2, 9],
        [2, 2, 10],
        [1, 2, 11],
        [0, 2, 12],
        [3, 3, 14],
        [2, 3, 15],
        [1, 3, 16],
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
    const targetR = Math.min(cfg.max_rovers, Math.max(20, Math.min(36, Math.floor(totOre / 550) + 14)));
    if (rem > 20 && my.length < targetR) {
      let cand: RoverClass = 'STANDARD';
      if (threat === 0 && my.length >= 3) {
        if (cntM < 2 && cntS >= 3) cand = 'MINER';
        else if (cntM >= 2 && cntC === 0 && cntS >= 4) cand = 'CARRIER';
        else if (cntS < 6) cand = 'STANDARD';
        else if (cntM < Math.min(10, Math.floor(my.length * 0.4))) cand = 'MINER';
        else if (cntC < Math.min(3, Math.floor(cntM / 2))) cand = 'CARRIER';
      }
      if (threat > 0 && cntS < threat * 1.5 + 2) cand = 'STANDARD';
      if (bank >= getClassStats(cfg, cand).cost) spawn = cand;
      else if (bank >= cfg.spawn_cost && (my.length < 6 || threat > 0)) spawn = 'STANDARD';
    }

    const vaultRover = my.find((r) => r.x === vx && r.y === vy);
    const enemyOnVault = en.some((e) => e.x === vx && e.y === vy);
    const planSpawn = spawn !== null && !enemyOnVault;
    if (planSpawn) blocked[vi] = 1;

    const move = (r: Rover, d: number) => {
      const x = r.x + DX[d];
      const y = r.y + DY[d];
      const ni = this.idx(x, y);
      blocked[this.idx(r.x, r.y)] = 0;
      blocked[ni] = 1;
      let fc = ni;
      if (this.portPartner[ni] >= 0 && !blocked[this.portPartner[ni]]) {
        fc = this.portPartner[ni];
        blocked[fc] = 1;
      }
      acts.set(r.id, { kind: 'M', dir: d });
      acted.add(r.id);
      planned.set(r.id, fc);
    };
    const stay = (r: Rover) => {
      acted.add(r.id);
      planned.set(r.id, this.idx(r.x, r.y));
    };
    const toDz = (f: { dist: Int32Array; first: Int8Array | null }): number => {
      let best = -1;
      let bd = INF;
      for (const s of dz) {
        if (f.dist[s] < bd && f.first![s] >= 0) {
          bd = f.dist[s];
          best = s;
        }
      }
      return best;
    };
    const posOf = (r: Rover): number => (planned.has(r.id) ? planned.get(r.id)! : this.idx(r.x, r.y));

    if (planSpawn && vaultRover && !acted.has(vaultRover.id) && !vaultRover.stuck) {
      for (let d = 0; d < 4; d++) {
        const nx = vx + DX[d];
        const ny = vy + DY[d];
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && cost[this.idx(nx, ny)] > 0 && !blocked[this.idx(nx, ny)]) {
          move(vaultRover, d);
          break;
        }
      }
    }

    const dangerCost = new Uint8Array(cost);
    for (const e of en) {
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > 3) continue;
          const x = e.x + dx;
          const y = e.y + dy;
          if (x >= 0 && y >= 0 && x < W && y < H) {
            const ci = this.idx(x, y);
            if (dangerCost[ci] > 0) dangerCost[ci] = Math.min(60, dangerCost[ci] + 12);
          }
        }
      }
    }

    if (!this.armyLatch && (cntS >= 6 || (threat > 0 && cntS >= 3))) this.armyLatch = true;
    const armyOn = this.armyLatch;
    const isFighter = (r: Rover) => r.cls === 'STANDARD' && armyOn;
    const carriers = my.filter((r) => r.cls === 'CARRIER');
    const miners = my.filter((r) => r.cls === 'MINER' || (r.cls === 'STANDARD' && !armyOn));

    const donorClaim = new Set<number>();
    for (const c of carriers) {
      if (acted.has(c.id)) continue;
      const cap = capOf('CARRIER');
      const ci = this.idx(c.x, c.y);
      if (c.stuck) {
        stay(c);
        continue;
      }
      const f = this.field([ci], dangerCost, blocked, true, 150, true);
      const endgame = rem <= (home[ci] >= INF ? 0 : home[ci]) + 4;
      const donors = miners.filter((m) => m.cargo >= Math.max(15, capOf(m.cls) * 0.5) && !donorClaim.has(m.id));
      let best: Rover | null = null;
      let bv = 0;
      let bcell = -1;
      for (const m of donors) {
        let cell = -1;
        let cd = INF;
        if (manhattan(c.x, c.y, m.x, m.y) <= cfg.transfer_range) {
          cell = ci;
          cd = 0;
        } else {
          for (let d = 0; d < 4; d++) {
            const x = m.x + DX[d];
            const y = m.y + DY[d];
            if (x >= 0 && y >= 0 && x < W && y < H) {
              const i = this.idx(x, y);
              if (f.dist[i] < cd && f.first![i] >= 0) {
                cd = f.dist[i];
                cell = i;
              }
            }
          }
        }
        if (cell >= 0) {
          const v = Math.min(m.cargo, cap - c.cargo) / (cd + 3);
          if (v > bv) {
            bv = v;
            best = m;
            bcell = cell;
          }
        }
      }
      const full = c.cargo >= cap * 0.85;
      if ((full || endgame || (!best && c.cargo >= cap * 0.35)) && c.cargo > 0 && !inDz(c)) {
        const t = toDz(f);
        if (t >= 0) {
          move(c, f.first![t]);
          continue;
        }
      }
      if (best && !full) {
        donorClaim.add(best.id);
        if (bcell === ci) stay(c);
        else move(c, f.first![bcell]);
        continue;
      }
      if (c.cargo > 0 && !inDz(c)) {
        const t = toDz(f);
        if (t >= 0) {
          move(c, f.first![t]);
          continue;
        }
      }
      let tm: Rover | null = null;
      let td = INF;
      for (const m of miners) {
        const d = f.dist[this.idx(m.x, m.y)];
        if (d < td) {
          td = d;
          tm = m;
        }
      }
      if (tm && manhattan(c.x, c.y, tm.x, tm.y) > 2) {
        let cell = -1;
        let cd = INF;
        for (let d = 0; d < 4; d++) {
          const x = tm.x + DX[d];
          const y = tm.y + DY[d];
          if (x >= 0 && y >= 0 && x < W && y < H) {
            const i = this.idx(x, y);
            if (f.dist[i] < cd && f.first![i] >= 0) {
              cd = f.dist[i];
              cell = i;
            }
          }
        }
        if (cell >= 0) {
          move(c, f.first![cell]);
          continue;
        }
      }
      stay(c);
    }

    for (const r of miners) {
      if (acted.has(r.id)) continue;
      const rate = rateOf(r.cls);
      const cap = capOf(r.cls);
      const i = this.idx(r.x, r.y);
      const nearThreat = en.some((e) => manhattan(r.x, r.y, e.x, e.y) <= 3);
      if (nearThreat && !r.stuck && r.cls === 'MINER') continue;
      if (r.cargo >= Math.max(15, cap * 0.6) || (r.cargo > 0 && this.ore[i] <= 0 && home[i] > 4)) {
        let bc: Rover | null = null;
        let br = 0;
        for (const c of carriers) {
          const ci = posOf(c);
          const cx = ci % W;
          const cy = (ci / W) | 0;
          if (manhattan(r.x, r.y, cx, cy) <= cfg.transfer_range) {
            const room = capOf('CARRIER') - c.cargo;
            if (room > br && room >= Math.min(r.cargo, 20)) {
              br = room;
              bc = c;
            }
          }
        }
        if (bc) {
          acts.set(r.id, { kind: 'T', target: bc.id });
          stay(r);
          continue;
        }
      }
      if (rate > 0 && this.ore[i] > 0 && r.cargo < cap && !(rem <= home[i] + 2 && r.cargo > 0)) {
        acts.set(r.id, { kind: 'X' });
        stay(r);
      }
    }

    const fighters = my.filter((r) => isFighter(r) && !acted.has(r.id));
    if (fighters.length) {
      const allF = my.filter(isFighter);
      const siegeOn = allF.length >= 8 && rem > 25;
      let raiderId = -1;
      if (siegeOn && !en.some((e) => manhattan(e.x, e.y, ev[0], ev[1]) <= 3)) {
        let bd = INF;
        for (const r of allF) {
          if (r.hp < maxHpOf('STANDARD') * 0.5 || r.cargo > capOf('STANDARD') * 0.8) continue;
          const d = manhattan(r.x, r.y, ev[0], ev[1]);
          if (d < bd) {
            bd = d;
            raiderId = r.id;
          }
        }
      }
      for (const f0 of fighters) {
        if (f0.stuck) {
          stay(f0);
          continue;
        }
        const fi = this.idx(f0.x, f0.y);
        const f = this.field([fi], cost, blocked, true, 90, true);
        if (f0.cargo >= capOf('STANDARD') * 0.85 || (f0.cargo > 0 && rem <= (home[fi] >= INF ? 0 : home[fi]) + 4)) {
          const b = toDz(f);
          if (b >= 0) {
            move(f0, f.first![b]);
            continue;
          }
        }
        let coinDest = -1;
        let cd = 5;
        for (let c = 0; c < N; c++) {
          if (this.coins[c] >= 15 && f.dist[c] < cd && f.first![c] >= 0) {
            cd = f.dist[c];
            coinDest = c;
          }
        }
        if (coinDest >= 0 && f0.cargo < capOf('STANDARD') - 15) {
          move(f0, f.first![coinDest]);
          continue;
        }

        let tgt: Rover | null = null;
        let td = INF;
        for (const e of en) {
          const eIdx = this.idx(e.x, e.y);
          const d = f.dist[eIdx] >= INF ? manhattan(f0.x, f0.y, e.x, e.y) + 40 : f.dist[eIdx];
          const near = manhattan(e.x, e.y, vx, vy) <= 12 ? -8 : 0;
          if (d + near < td) {
            td = d + near;
            tgt = e;
          }
        }
        let dest = -1;
        if (tgt && td <= 16) {
          const foes = en.filter((e) => manhattan(e.x, e.y, tgt!.x, tgt!.y) <= 5).length;
          const fr = allF.filter((a) => manhattan(a.x, a.y, tgt!.x, tgt!.y) <= 7).length;
          if (fr + 1 >= foes || manhattan(tgt.x, tgt.y, vx, vy) <= 12) {
            let bd = INF;
            for (let dy = -cfg.attack_range; dy <= cfg.attack_range; dy++) {
              for (let dx = -cfg.attack_range; dx <= cfg.attack_range; dx++) {
                if (Math.abs(dx) + Math.abs(dy) > cfg.attack_range) continue;
                const x = tgt.x + dx;
                const y = tgt.y + dy;
                if (x < 0 || y < 0 || x >= W || y >= H) continue;
                const i = this.idx(x, y);
                if (i !== this.idx(tgt.x, tgt.y) && f.dist[i] < bd && (f.first![i] >= 0 || i === fi)) {
                  bd = f.dist[i];
                  dest = i;
                }
              }
            }
          } else {
            dest = toDz(f);
          }
        } else if (siegeOn) {
          if (f0.id === raiderId) dest = this.idx(ev[0], ev[1]);
          else {
            let bd = INF;
            for (let dy = -3; dy <= 3; dy++) {
              for (let dx = -3; dx <= 3; dx++) {
                if (Math.abs(dx) + Math.abs(dy) !== 3) continue;
                const x = ev[0] + dx;
                const y = ev[1] + dy;
                if (x < 0 || y < 0 || x >= W || y >= H) continue;
                const i = this.idx(x, y);
                if (f.dist[i] < bd && f.first![i] >= 0) {
                  bd = f.dist[i];
                  dest = i;
                }
              }
            }
          }
        } else {
          if (rateOf('STANDARD') > 0 && this.ore[fi] > 0 && f0.cargo < capOf('STANDARD')) {
            acts.set(f0.id, { kind: 'X' });
            stay(f0);
            continue;
          }
          dest = this.rallyCell;
        }
        if (dest >= 0 && dest !== fi && f.first![dest] >= 0) move(f0, f.first![dest]);
        else stay(f0);
      }
    }

    const tgtTaken = new Set(this.targets.values());
    const order = my
      .filter((r) => !acted.has(r.id) && r.cls !== 'CARRIER' && !isFighter(r))
      .sort((a, b) => b.cargo - a.cargo || a.id - b.id);
    for (const r of order) {
      if (r.stuck) {
        stay(r);
        continue;
      }
      const cap = capOf(r.cls);
      const rate = rateOf(r.cls);
      const ri = this.idx(r.x, r.y);
      const hasCar =
        r.cls === 'MINER' &&
        carriers.some((c) => c.cargo < capOf('CARRIER') * 0.6 && manhattan(c.x, c.y, r.x, r.y) <= 14);
      const f = this.field([ri], dangerCost, blocked, true, 120, true);
      const full = r.cargo >= cap * 0.9;
      const nearThreat = r.cls === 'MINER' && en.some((e) => manhattan(r.x, r.y, e.x, e.y) <= 3);

      if (nearThreat || (r.cargo > 0 && (rate <= 0 || rem <= home[ri] + 4 || (full && !hasCar)))) {
        const b = toDz(f);
        if (b >= 0) {
          move(r, f.first![b]);
          continue;
        }
        if (inDz(r)) {
          stay(r);
          continue;
        }
      }
      if (full && hasCar) {
        stay(r);
        continue;
      }

      if (rate > 0) {
        const room = cap - r.cargo;
        let best = -1;
        let bs = 0;
        const curT = this.targets.get(r.id);
        for (let i = 0; i < N; i++) {
          if ((this.ore[i] <= 0 && this.coins[i] <= 0) || f.dist[i] >= INF || i === ri) continue;
          if (tgtTaken.has(i) && curT !== i) continue;
          if (this.coins[i] > 0) {
            const s = (Math.min(room, this.coins[i]) * 2.5) / (f.dist[i] + 1);
            if (s > bs) {
              bs = s;
              best = i;
            }
            continue;
          }
          let avail = Math.min(room, this.ore[i]);
          if (avail < room) {
            for (let d = 0; d < 4; d++) {
              const x = (i % W) + DX[d];
              const y = ((i / W) | 0) + DY[d];
              if (x >= 0 && y >= 0 && x < W && y < H) {
                avail = Math.min(room, avail + this.ore[this.idx(x, y)] * 0.5);
              }
            }
          }
          const hd = home[i] >= INF ? 80 : home[i] * (hasCar ? 0.5 : 1);
          let s = avail / (f.dist[i] + avail / Math.max(1, rate) + hd + 1);
          if (!this.ident && !this.seenEver[i]) s *= 0.6;
          if (home[this.mir(i)] < home[i] - 2) s *= 0.45;
          if (i === curT) s *= 1.25;
          if (s > bs) {
            bs = s;
            best = i;
          }
        }
        if (best >= 0) {
          if (curT !== undefined) tgtTaken.delete(curT);
          this.targets.set(r.id, best);
          tgtTaken.add(best);
          if (r.cargo > 0 && !hasCar && r.cargo >= cap * 0.5 && f.dist[best] > home[ri] * 1.5 && home[ri] < INF) {
            const b = toDz(f);
            if (b >= 0) {
              move(r, f.first![b]);
              continue;
            }
          }
          move(r, f.first![best]);
          continue;
        }
        if (r.cargo > 0) {
          const b = toDz(f);
          if (b >= 0) {
            move(r, f.first![b]);
            continue;
          }
        }
      }
      stay(r);
    }

    for (const id of [...this.targets.keys()]) {
      if (!my.some((r) => r.id === id)) this.targets.delete(id);
    }

    const vaultStillOcc =
      enemyOnVault || (vaultRover !== undefined && (!acted.has(vaultRover.id) || planned.get(vaultRover.id) === vi));

    return {
      acts,
      spawn: planSpawn && !vaultStillOcc ? spawn : null,
      upgrade: chosenUpgrade,
    };
  }
}
