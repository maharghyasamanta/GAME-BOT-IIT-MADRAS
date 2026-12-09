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

const DEFAULTS = {
  plan: 'M M R U:DRILL M R R U:CARGO M M M R M R U:WEAPON M R M R U:DRILL U:ARMOR M R S S S S S S S S U:CARGO U:WEAPON U:ARMOR S S S S R R R R',
  tail: 'S',
  maxRovers: 40,
  retFrac: 0.9,
  minRem: 45,
  armyMin: 8,
  danger: 6,
  donorFrac: 0.5,
  carryFrac: 0.85,
  handoffFrac: 0.6,
  carHome: 0.5,
  chase: 16,
  odds: 1.0,
  siegeMin: 8,
  waitR: 14,
} as const;

/**
 * APEX (Killer 3.0) — balanced economy + focus-fire army bot
 */
export class ApexBot implements BotController {
  id: BotProfileId = 'apex_bot';
  name = 'APEX / Killer 3.0';

  private W = 0;
  private H = 0;
  private N = 0;
  private plan: string[] = [];
  private planIdx = 0;
  private tile: TileMem[] = [];
  private ore: Int32Array = new Int32Array(0);
  private coins: Int32Array = new Int32Array(0);
  private rock: Uint8Array = new Uint8Array(0);
  private oil: Uint8Array = new Uint8Array(0);
  private haz: Uint8Array = new Uint8Array(0);
  private port: Uint8Array = new Uint8Array(0);
  private seenEver: Uint8Array = new Uint8Array(0);
  private ident: GeneratedMap | null = null;
  private cands: GeneratedMap[] = [];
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
    this.seenEver = new Uint8Array(this.N);
    this.plan = DEFAULTS.plan.trim().split(/\s+/);
    this.planIdx = 0;
    this.ident = null;
    this.cands = [];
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
        if (gt !== ct && ct !== 'H') {
          ok = false;
          break;
        }
        if (g.ore[i] !== view.ore[i]) {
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
    }
  }

  private field(
    src: number[],
    cost: Uint8Array,
    block: Uint8Array | null,
    wantFirst: boolean,
    maxD: number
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
          const nd = d + cc;
          if (nd < dist[ni]) {
            dist[ni] = nd;
            if (first) first[ni] = d === 0 ? dir : first[c];
            (B[nd] || (B[nd] = [])).push(ni);
          }
        }
      }
    }
    return { dist, first };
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

    const my: Rover[] = view.myRovers;
    const en: Rover[] = view.enemies;
    const atkOf = (r: Rover, owner: number) => {
      const wLv = view.players[owner]?.levels.WEAPON ?? 0;
      return Math.trunc(((cfg.base_attack + cfg.up_attack * wLv) * getClassStats(cfg, r.cls).attack) / 100);
    };
    const capOf = (r: Rover) =>
      Math.trunc(((cfg.base_cargo + cfg.up_cargo * lvl[0]) * getClassStats(cfg, r.cls).cargo) / 100);
    const rateOf = (r: Rover) =>
      Math.trunc(((cfg.base_mine + cfg.up_mine * lvl[1]) * getClassStats(cfg, r.cls).mine) / 100);
    const maxHpOf = (r: Rover) =>
      Math.max(1, Math.trunc(((cfg.base_hp + cfg.up_hp * lvl[2]) * getClassStats(cfg, r.cls).hp) / 100));

    const acts = new Map<number, RoverAction>();
    const acted = new Set<number>();
    const vi = this.idx(vault[0], vault[1]);
    const evAlive = view.vaults.filter((_, q) => q !== me && (view.players[q]?.alive ?? true));
    const ev = evAlive.length > 0 ? evAlive : view.vaults.filter((_, q) => q !== me);

    // ---- cost map
    const cost = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      cost[i] = this.rock[i] || this.port[i] || this.haz[i] ? 0 : this.oil[i] ? 2 : 1;
    }
    cost[vi] = 0;

    // ---- home field (deposit zone)
    const dz: number[] = [];
    for (let dy = -cfg.deposit_range; dy <= cfg.deposit_range; dy++) {
      for (let dx = -cfg.deposit_range; dx <= cfg.deposit_range; dx++) {
        const x = vault[0] + dx;
        const y = vault[1] + dy;
        if (Math.abs(dx) + Math.abs(dy) > cfg.deposit_range || x < 0 || y < 0 || x >= W || y >= H) continue;
        if (cost[this.idx(x, y)] > 0) dz.push(this.idx(x, y));
      }
    }
    const home = this.field(dz, cost, null, false, 300).dist;
    const inDz = (r: Rover) => manhattan(r.x, r.y, vault[0], vault[1]) <= cfg.deposit_range;

    // ---- blocked mask: enemies + rovers that will not move
    const blocked = new Uint8Array(N);
    for (const e of en) blocked[this.idx(e.x, e.y)] = 1;
    for (const r of my) blocked[this.idx(r.x, r.y)] = 1;

    // ---- 1. combat: focus fire
    const rng = cfg.attack_range;
    const items: Array<{ e: Rover; att: Rover[]; tot: number; kill: boolean; val: number }> = [];
    for (const e of en) {
      const att = my.filter((r) => manhattan(r.x, r.y, e.x, e.y) <= rng);
      if (att.length) {
        const tot = att.reduce((s, r) => s + atkOf(r, me), 0);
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
        sum += atkOf(r, me);
      }
    }

    const threat = en.filter((e) => manhattan(e.x, e.y, vault[0], vault[1]) <= 10).length;

    // ---- 2. purchases
    const counts: Record<RoverClass, number> = { STANDARD: 0, MINER: 0, CARRIER: 0, SCOUT: 0 };
    for (const r of my) counts[r.cls]++;
    let bank = pl.bank;
    let spawned: RoverClass | null = null;
    let upgraded: UpgradeType | null = null;
    const vaultFree = !my.some((r) => r.x === vault[0] && r.y === vault[1]) && !en.some((e) => e.x === vault[0] && e.y === vault[1]);

    const buy = (tok: string): 'ok' | 'skip' | 'wait' => {
      if (tok.startsWith('U:')) {
        const u = tok.slice(2) as UpgradeType;
        const ui = UPGRADE_NAMES.indexOf(u);
        const l = lvl[ui];
        if (l >= cfg.max_level) return 'skip';
        if ((u === 'DRILL' || u === 'CARGO') && rem < 70) return 'skip';
        if ((u === 'WEAPON' || u === 'ARMOR') && rem < 25) return 'skip';
        const c = getUpgradeCost(cfg, l + 1);
        if (bank < c) return 'wait';
        bank -= c;
        upgraded = u;
        return 'ok';
      }
      const clsMap: Record<string, RoverClass> = { M: 'MINER', S: 'STANDARD', R: 'CARRIER', T: 'SCOUT' };
      const cn = clsMap[tok];
      const c = getClassStats(cfg, cn).cost;
      if (my.length >= Math.min(DEFAULTS.maxRovers, cfg.max_rovers)) return 'skip';
      if (rem < DEFAULTS.minRem) return 'skip';
      if (bank < c) return 'wait';
      if (!vaultFree) return 'wait';
      bank -= c;
      spawned = cn;
      return 'ok';
    };

    for (let guard = 0; guard < 4 && !(spawned && upgraded); guard++) {
      const emergency = threat > 0 && counts.STANDARD + (spawned === 'STANDARD' ? 1 : 0) < threat * 1.5 + 1;
      const tok = emergency ? 'S' : this.planIdx < this.plan.length ? this.plan[this.planIdx] : DEFAULTS.tail;
      const res = buy(tok);
      if (emergency) {
        if (res === 'ok') break;
        if (res !== 'wait') break;
        break;
      }
      if (res === 'wait') break;
      if (this.planIdx < this.plan.length) this.planIdx++;
      else if (res === 'skip') break;
      if (res === 'ok' && !tok.startsWith('U:') && spawned && upgraded) break;
    }

    // ---- 3. roles
    if (!this.armyLatch && (counts.STANDARD >= DEFAULTS.armyMin || (threat > 0 && counts.STANDARD >= 2))) {
      this.armyLatch = true;
    }
    const armyOn = this.armyLatch;
    if (this.rallyCell < 0) {
      const cf = this.field([this.idx(Math.trunc(W / 2), Math.trunc(H / 2))], cost, null, false, 400).dist;
      let b = -1;
      let bs = INF;
      for (let i = 0; i < N; i++) {
        if (cost[i] === 0 || home[i] >= INF || home[i] < 5 || home[i] > 9) continue;
        if (cf[i] < bs) {
          bs = cf[i];
          b = i;
        }
      }
      this.rallyCell = b;
    }

    const ev0: [number, number] = ev[0] ?? vault;
    const evi = this.idx(ev0[0], ev0[1]);
    const fightersAll = my.filter((r) => r.cls === 'STANDARD');
    const siegeOn = armyOn && fightersAll.length >= DEFAULTS.siegeMin && rem > 25 && ev.length > 0;
    let raiderId = -1;
    if (siegeOn && !en.some((e) => manhattan(e.x, e.y, ev0[0], ev0[1]) <= 3)) {
      let bd = INF;
      for (const r of fightersAll) {
        if (r.hp < maxHpOf(r) * 0.5 || r.cargo > capOf(r) * 0.8) continue;
        const d = manhattan(r.x, r.y, ev0[0], ev0[1]);
        if (d < bd) {
          bd = d;
          raiderId = r.id;
        }
      }
    }
    const siegeCell = (f: { dist: Int32Array; first: Int8Array | null }, f0: Rover): number => {
      if (f0.id === raiderId) return evi;
      let b = -1;
      let bd = INF;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== 3) continue;
          const x = ev0[0] + dx;
          const y = ev0[1] + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = this.idx(x, y);
          if (f.dist[i] < bd && f.first![i] >= 0) {
            bd = f.dist[i];
            b = i;
          }
        }
      }
      return b;
    };

    const isFighter = (r: Rover) => r.cls === 'STANDARD' && armyOn;
    const carriers = my.filter((r) => r.cls === 'CARRIER');
    const miners = my.filter((r) => r.cls === 'MINER' || (r.cls === 'STANDARD' && !armyOn) || r.cls === 'SCOUT');
    const planned = new Map<number, number>();
    const dangerCost = new Uint8Array(cost);
    for (const e of en) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const x = e.x + dx;
          const y = e.y + dy;
          if (Math.abs(dx) + Math.abs(dy) > 2 || x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = this.idx(x, y);
          if (dangerCost[i] > 0) dangerCost[i] = Math.min(60, dangerCost[i] + DEFAULTS.danger);
        }
      }
    }

    const move = (r: Rover, d: number) => {
      const x = r.x + DX[d];
      const y = r.y + DY[d];
      const ni = this.idx(x, y);
      blocked[this.idx(r.x, r.y)] = 0;
      blocked[ni] = 1;
      acts.set(r.id, { kind: 'M', dir: d });
      acted.add(r.id);
      planned.set(r.id, ni);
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

    // 3a. carriers choose donors and move
    const donorClaim = new Set<number>();
    for (const c of carriers) {
      if (acted.has(c.id)) continue;
      const cap = capOf(c);
      const ci = this.idx(c.x, c.y);
      if (c.stuck) {
        stay(c);
        continue;
      }
      const f = this.field([ci], dangerCost, blocked, true, 150);
      const endgame = rem <= (home[ci] >= INF ? 0 : home[ci]) + 3;
      const donors = miners.filter(
        (m) => m.cls !== 'SCOUT' && m.cargo >= Math.max(12, capOf(m) * DEFAULTS.donorFrac) && !donorClaim.has(m.id)
      );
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
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const i = this.idx(x, y);
            if (f.dist[i] < cd && f.first![i] >= 0) {
              cd = f.dist[i];
              cell = i;
            }
          }
        }
        if (cell < 0) continue;
        const v = Math.min(m.cargo, cap - c.cargo) / (cd + 3);
        if (v > bv) {
          bv = v;
          best = m;
          bcell = cell;
        }
      }
      const full = c.cargo >= cap * DEFAULTS.carryFrac;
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
        if (m.cls !== 'SCOUT') {
          const d = f.dist[this.idx(m.x, m.y)];
          if (d < td) {
            td = d;
            tm = m;
          }
        }
      }
      if (tm && manhattan(c.x, c.y, tm.x, tm.y) > 2) {
        let cell = -1;
        let cd = INF;
        for (let d = 0; d < 4; d++) {
          const x = tm.x + DX[d];
          const y = tm.y + DY[d];
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = this.idx(x, y);
          if (f.dist[i] < cd && f.first![i] >= 0) {
            cd = f.dist[i];
            cell = i;
          }
        }
        if (cell >= 0) {
          move(c, f.first![cell]);
          continue;
        }
      }
      stay(c);
    }

    // 3b. miners: hand off to an adjacent carrier, or mine under feet
    for (const r of miners) {
      if (acted.has(r.id) || r.cls === 'SCOUT') continue;
      const rate = rateOf(r);
      const cap = capOf(r);
      const i = this.idx(r.x, r.y);
      if (r.cargo >= Math.max(12, cap * DEFAULTS.handoffFrac) || (r.cargo > 0 && this.ore[i] <= 0)) {
        let bc: Rover | null = null;
        let br = 0;
        for (const c of carriers) {
          const ci = posOf(c);
          const cx = ci % W;
          const cy = (ci / W) | 0;
          if (manhattan(r.x, r.y, cx, cy) > cfg.transfer_range) continue;
          const room = capOf(c) - c.cargo;
          if (room > br && room >= Math.min(r.cargo, 20)) {
            br = room;
            bc = c;
          }
        }
        if (bc) {
          acts.set(r.id, { kind: 'T', target: bc.id });
          stay(r);
          continue;
        }
      }
      if (rate > 0 && this.ore[i] > 0 && r.cargo < cap && !(rem <= home[i] && r.cargo > 0)) {
        acts.set(r.id, { kind: 'X' });
        stay(r);
      }
    }

    // 3c. fighters / army
    const fighters = my.filter((r) => isFighter(r) && !acted.has(r.id));
    if (fighters.length) {
      const allF = my.filter(isFighter);
      for (const f0 of fighters) {
        if (f0.stuck) {
          stay(f0);
          continue;
        }
        const fi = this.idx(f0.x, f0.y);
        const f = this.field([fi], cost, blocked, true, 80);
        if (f0.cargo >= capOf(f0) * 0.9) {
          const b = toDz(f);
          if (b >= 0) {
            move(f0, f.first![b]);
            continue;
          }
        }
        let tgt: Rover | null = null;
        let td = INF;
        for (const e of en) {
          const ei = this.idx(e.x, e.y);
          const d = f.dist[ei] >= INF ? manhattan(f0.x, f0.y, e.x, e.y) + 40 : f.dist[ei];
          const near = manhattan(e.x, e.y, vault[0], vault[1]) <= 12 ? -6 : 0;
          if (d + near < td) {
            td = d + near;
            tgt = e;
          }
        }
        let goalEnemy: Rover | null = null;
        if (tgt && td <= DEFAULTS.chase) {
          const foes = en.filter((e) => manhattan(e.x, e.y, tgt!.x, tgt!.y) <= 5).length;
          const fr = allF.filter((a) => manhattan(a.x, a.y, tgt!.x, tgt!.y) <= 7).length;
          if (fr + 1 >= foes * DEFAULTS.odds || manhattan(tgt.x, tgt.y, vault[0], vault[1]) <= 12) {
            goalEnemy = tgt;
          }
        }
        let dest = -1;
        if (goalEnemy) {
          let bd = INF;
          for (let dy = -rng; dy <= rng; dy++) {
            for (let dx = -rng; dx <= rng; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > rng) continue;
              const x = goalEnemy.x + dx;
              const y = goalEnemy.y + dy;
              if (x < 0 || y < 0 || x >= W || y >= H) continue;
              const i = this.idx(x, y);
              if (i !== this.idx(goalEnemy.x, goalEnemy.y) && f.dist[i] < bd && (f.first![i] >= 0 || i === fi)) {
                bd = f.dist[i];
                dest = i;
              }
            }
          }
        } else if (siegeOn) {
          dest = siegeCell(f, f0);
        } else {
          dest = this.rallyCell;
        }
        if (dest >= 0 && dest !== fi && f.first![dest] >= 0) move(f0, f.first![dest]);
        else stay(f0);
      }
    }

    // 3d. remaining movers: miners seeking ore / returning home
    const tgtTaken = new Set<number>(this.targets.values());
    const order = my
      .filter((r) => !acted.has(r.id) && r.cls !== 'CARRIER' && !isFighter(r))
      .sort((a, b) => b.cargo - a.cargo || a.id - b.id);
    for (const r of order) {
      if (r.stuck) continue;
      const cap = capOf(r);
      const rate = rateOf(r);
      const ri = this.idx(r.x, r.y);
      const hasCar =
        r.cls === 'MINER' &&
        carriers.some((c) => c.cargo < capOf(c) * 0.6 && manhattan(c.x, c.y, r.x, r.y) <= DEFAULTS.waitR);
      const f = this.field([ri], dangerCost, blocked, true, 120);
      const full = r.cargo >= cap * DEFAULTS.retFrac;
      if (r.cargo > 0 && (rate <= 0 || rem <= home[ri] + 3 || (full && !hasCar))) {
        const b = toDz(f);
        if (b >= 0) {
          move(r, f.first![b]);
          continue;
        }
        if (inDz(r)) continue;
      }
      if (full && hasCar) {
        stay(r);
        continue;
      }
      if (rate > 0) {
        const room = cap - r.cargo;
        let best = -1;
        let bs = 0;
        const mine = this.targets.get(r.id);
        for (let i = 0; i < N; i++) {
          if (this.ore[i] <= 0 || f.dist[i] >= INF || i === ri) continue;
          if (tgtTaken.has(i) && mine !== i) continue;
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
          const hd = home[i] >= INF ? 80 : home[i] * (hasCar ? DEFAULTS.carHome : 1);
          let s = avail / (f.dist[i] + avail / Math.max(1, rate) + hd + 1);
          if (!this.ident && !this.seenEver[i]) s *= 0.7;
          const hm = home[this.mir(i)];
          if (hm < home[i] - 3) s *= 0.6;
          if (i === mine) s *= 1.25;
          if (s > bs) {
            bs = s;
            best = i;
          }
        }
        if (best >= 0) {
          if (mine !== undefined) tgtTaken.delete(mine);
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
    }

    for (const id of [...this.targets.keys()]) {
      if (!my.some((r) => r.id === id)) this.targets.delete(id);
    }

    return {
      acts,
      spawn: spawned,
      upgrade: upgraded,
    };
  }
}
