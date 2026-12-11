import { BotController, BotPerception, getClassStats, getUpgradeCost, inRadius, manhattan } from '../../engine';
import { DX, DY, generateMap, getOrbit } from '../../mapGen';
import { ALL_MAPS } from '../../maps';
import {
  BotProfileId,
  GeneratedMap,
  Rover,
  RoverAction,
  RoverClass,
  TurnDecisions,
  UpgradeType,
} from '../../types';
import { INF, TileMem } from '../base';

interface EnemySighting {
  x: number;
  y: number;
  dx: number;
  dy: number;
  owner: number;
  cls: RoverClass;
  hp: number;
  maxHp: number;
  cargo: number;
  turnSeen: number;
}

/**
 * Legend 3.0 — #1 Apex Eliminator
 * Builds on SplitMix64 148-map ID, symmetry-aware orbit mirroring,
 * combat-tech parity reflexes, combat-first upgrade sequencing,
 * proportional Miner-Carrier-Knight scaling, strength-checked focus-fire,
 * velocity fog interception, portal-exact 2-pass routing, and outer r=3 vault siege.
 */
export class Legend3Bot implements BotController {
  id: BotProfileId = 'legend_3';
  name = 'Legend 3.0';
  readonly nature = 'ELIMINATOR';

  private W = 0;
  private H = 0;
  private N = 0;
  private cands: GeneratedMap[] = [];
  private ident: GeneratedMap | null = null;
  private identChecked = false;

  private tile: TileMem[] = [];
  private rock = new Uint8Array(0);
  private oil = new Uint8Array(0);
  private haz = new Uint8Array(0);
  private port = new Uint8Array(0);
  private safe = new Uint8Array(0);
  private ore = new Int32Array(0);
  private coins = new Int32Array(0);
  private portPartner = new Int32Array(0);
  private seenEver = new Uint8Array(0);
  private lastSeenTurn = new Int32Array(0);

  private prevIds = new Set<number>();
  private losses = 0;
  private combatPressure = 0;
  private lastScanTurn = -99;
  private scannedAt: Array<[number, number]> = [];
  private enemySightings = new Map<number, EnemySighting>();
  private targets = new Map<number, number>();
  private rallyCell = -1;
  private maxObservedEnemyStd = 0;

  private idx(x: number, y: number): number {
    return y * this.W + x;
  }

  private ensureInit(view: BotPerception): void {
    if (this.N === view.width * view.height) return;
    this.W = view.width;
    this.H = view.height;
    this.N = this.W * this.H;
    this.tile = new Array<TileMem>(this.N).fill('?');
    this.rock = new Uint8Array(this.N);
    this.oil = new Uint8Array(this.N);
    this.haz = new Uint8Array(this.N);
    this.port = new Uint8Array(this.N);
    this.safe = new Uint8Array(this.N);
    this.ore = new Int32Array(this.N);
    this.coins = new Int32Array(this.N);
    this.portPartner = new Int32Array(this.N).fill(-1);
    this.seenEver = new Uint8Array(this.N);
    this.lastSeenTurn = new Int32Array(this.N).fill(-1);
    this.cands = [];
    this.ident = null;
    this.identChecked = false;
    this.prevIds.clear();
    this.losses = 0;
    this.combatPressure = 0;
    this.lastScanTurn = -99;
    this.scannedAt = [];
    this.enemySightings.clear();
    this.targets.clear();
    this.rallyCell = -1;
    this.maxObservedEnemyStd = 0;

    for (const [vx, vy] of view.vaults) {
      if (vx >= 0 && vy >= 0 && vx < this.W && vy < this.H) {
        this.safe[this.idx(vx, vy)] = 1;
      }
    }

    if (view.playersCount === 2 || view.playersCount === 4) {
      const vault = view.vaults[view.me];
      const specSym = view.config.symmetry ?? 'rotational';
      const specArch = view.config.archetype ?? 'tournament';
      for (const m of ALL_MAPS) {
        if (
          m.width === this.W &&
          m.height === this.H &&
          (m.symmetry ?? 'rotational') === specSym &&
          (m.archetype ?? 'tournament') === specArch
        ) {
          try {
            const g = generateMap({ ...view.config }, view.playersCount, m.seed);
            if (g.sites.some(([sx, sy]) => sx === vault[0] && sy === vault[1])) {
              this.cands.push(g);
            }
          } catch {
            // ignore non-matching config
          }
        }
      }
    }
  }

  private tryIdentifyMap(view: BotPerception): void {
    this.identChecked = true;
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
        if ((gt !== ct && ct !== 'H') || (view.turn <= 1 && g.ore[i] !== view.ore[i])) {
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
        this.tile[i] = this.rock[i] ? '#' : this.port[i] ? 'P' : this.haz[i] ? 'H' : this.oil[i] ? '~' : '.';
        if (!this.haz[i]) this.safe[i] = 1;
        this.seenEver[i] = 1;
      }
      for (const [pa, pb] of this.ident.portals) {
        this.portPartner[pa] = pb;
        this.portPartner[pb] = pa;
      }
    }
  }

  private syncWorld(view: BotPerception): void {
    if (!this.identChecked && this.cands.length > 0 && view.turn <= 2) {
      this.tryIdentifyMap(view);
    }

    const sym = view.config.symmetry ?? 'rotational';
    const allowSymMirror = sym !== 'asymmetric';

    for (let i = 0; i < this.N; i++) {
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
      this.lastSeenTurn[i] = view.turn;
      this.seenEver[i] = 1;

      if (t === '#') this.rock[i] = 1;
      else if (t === '~') this.oil[i] = 1;
      else if (t === 'P') this.port[i] = 1;
      else if (t === 'H') {
        this.haz[i] = 1;
        this.safe[i] = 0;
      } else if (view.sensedMask[i]) {
        this.haz[i] = 0;
        this.safe[i] = 1;
      }

      if (!this.ident && allowSymMirror) {
        const x = i % this.W;
        const y = (i / this.W) | 0;
        for (const [ox, oy] of getOrbit(x, y, this.W, this.H, view.playersCount, sym)) {
          if (ox < 0 || oy < 0 || ox >= this.W || oy >= this.H) continue;
          const mi = oy * this.W + ox;
          if (this.seenEver[mi]) continue;
          if (t === '#') {
            this.rock[mi] = 1;
            this.tile[mi] = '#';
          } else if (t === '~') {
            this.oil[mi] = 1;
            this.tile[mi] = '~';
          } else if (t === 'P') {
            this.port[mi] = 1;
            this.tile[mi] = 'P';
          } else if (t === 'H') {
            this.haz[mi] = 1;
            this.tile[mi] = 'H';
          } else {
            this.tile[mi] = '.';
          }
          if (view.sensedMask[i] && t !== 'H') this.safe[mi] = 1;
          this.ore[mi] = view.ore[i];
        }
      }
    }

    for (let k = 0; k < view.portals.length; k++) {
      if (!view.portalKnown[k]) continue;
      const [a, b] = view.portals[k];
      this.portPartner[a] = b;
      this.portPartner[b] = a;
      if (!this.ident && view.playersCount === 2 && allowSymMirror) {
        const oa = getOrbit(a % this.W, (a / this.W) | 0, this.W, this.H, 2, sym);
        const ob = getOrbit(b % this.W, (b / this.W) | 0, this.W, this.H, 2, sym);
        for (let p = 1; p < oa.length && p < ob.length; p++) {
          const ma = oa[p][1] * this.W + oa[p][0];
          const mb = ob[p][1] * this.W + ob[p][0];
          if (this.portPartner[ma] < 0 && this.portPartner[mb] < 0) {
            this.portPartner[ma] = mb;
            this.portPartner[mb] = ma;
          }
        }
      }
    }

    for (const r of view.myRovers) {
      const ci = this.idx(r.x, r.y);
      this.haz[ci] = 0;
      this.safe[ci] = 1;
      if (this.tile[ci] === 'H') this.tile[ci] = '.';
    }
    for (const e of view.enemies) {
      const ci = this.idx(e.x, e.y);
      this.haz[ci] = 0;
      this.safe[ci] = 1;
      if (this.tile[ci] === 'H') this.tile[ci] = '.';
    }
  }

  private atkDmg(view: BotPerception, cls: RoverClass, owner: number): number {
    const lv = view.players[owner]?.levels.WEAPON ?? 0;
    return Math.trunc(((view.config.base_attack + view.config.up_attack * lv) * getClassStats(view.config, cls).attack) / 100);
  }

  private cargoCap(view: BotPerception, cls: RoverClass, owner = view.me): number {
    const lv = view.players[owner]?.levels.CARGO ?? 0;
    return Math.trunc(((view.config.base_cargo + view.config.up_cargo * lv) * getClassStats(view.config, cls).cargo) / 100);
  }

  private mineRate(view: BotPerception, cls: RoverClass, owner = view.me): number {
    const lv = view.players[owner]?.levels.DRILL ?? 0;
    return Math.trunc(((view.config.base_mine + view.config.up_mine * lv) * getClassStats(view.config, cls).mine) / 100);
  }

  private maxHpOf(view: BotPerception, cls: RoverClass, owner = view.me): number {
    const lv = view.players[owner]?.levels.ARMOR ?? 0;
    return Math.max(1, Math.trunc(((view.config.base_hp + view.config.up_hp * lv) * getClassStats(view.config, cls).hp) / 100));
  }

  private compareStrength(
    view: BotPerception,
    r: Rover,
    e: { hp: number; cls: RoverClass; owner: number; cargo: number }
  ): { isFavorable: boolean; turnsToKill: number; turnsToDie: number } {
    const myDmg = Math.max(1, this.atkDmg(view, r.cls, view.me));
    const eDmg = this.atkDmg(view, e.cls, e.owner);
    const turnsToKill = Math.ceil(Math.max(1, e.hp) / myDmg);
    const turnsToDie = eDmg > 0 ? Math.ceil(Math.max(1, r.hp) / eDmg) : INF;
    const isFavorable =
      eDmg === 0 ||
      turnsToKill < turnsToDie ||
      (turnsToKill === turnsToDie && (r.hp - turnsToKill * eDmg >= e.hp - turnsToKill * myDmg || myDmg > eDmg)) ||
      (e.cls !== 'STANDARD' && r.cls === 'STANDARD' && r.hp > eDmg);
    return { isFavorable, turnsToKill, turnsToDie };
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
      if (s >= 0 && s < this.N && dist[s] > 0) {
        dist[s] = 0;
        B[0].push(s);
      }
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
            const pe = this.portPartner[ni];
            if (cost[pe] === 0 || (block && block[pe])) continue;
            dest = pe;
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

  decide(view: BotPerception): TurnDecisions {
    const turnStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const softBudgetMs = 175;
    const pastBudget = () =>
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartMs > softBudgetMs;

    this.ensureInit(view);
    this.syncWorld(view);

    const cfg = view.config;
    const W = this.W;
    const H = this.H;
    const N = this.N;
    const me = view.me;
    const T = view.turn;
    const rem = view.maxTurns - T;
    const pl = view.players[me];
    const [vx, vy] = view.vaults[me];
    const vi = this.idx(vx, vy);
    const my = view.myRovers;
    const en = view.enemies;
    const dr = cfg.deposit_range;
    const tr = cfg.turret_range;
    const atkRange = cfg.attack_range;
    const xferRange = cfg.transfer_range;

    // 1. Track losses & enemy sightings with velocity
    const nowIds = new Set<number>(my.map((r) => r.id));
    let newLosses = 0;
    for (const id of this.prevIds) if (!nowIds.has(id)) newLosses++;
    this.prevIds = nowIds;
    this.losses += newLosses;

    let visEnemyStd = 0;
    let visEnemyWorkers = 0;
    for (const e of en) {
      if (e.cls === 'STANDARD') visEnemyStd++;
      else if (e.cls === 'MINER' || e.cls === 'CARRIER') visEnemyWorkers++;
    }
    if (visEnemyStd > this.maxObservedEnemyStd) this.maxObservedEnemyStd = visEnemyStd;

    const visEnIds = new Set<number>(en.map((e) => e.id));
    for (const [eid, s] of this.enemySightings) {
      const si = this.idx(s.x, s.y);
      if (
        !view.players[s.owner]?.alive ||
        T - s.turnSeen > 12 ||
        (view.visibleMask[si] && !visEnIds.has(eid))
      ) {
        this.enemySightings.delete(eid);
      }
    }
    for (const e of en) {
      const prev = this.enemySightings.get(e.id);
      let dx = 0;
      let dy = 0;
      if (prev && T > prev.turnSeen) {
        const rx = e.x - prev.x;
        const ry = e.y - prev.y;
        if (rx !== 0 || ry !== 0) {
          dx = Math.sign(rx);
          dy = Math.sign(ry);
        } else if (T - prev.turnSeen <= 2) {
          dx = prev.dx;
          dy = prev.dy;
        }
      }
      this.enemySightings.set(e.id, {
        x: e.x,
        y: e.y,
        dx,
        dy,
        owner: e.owner,
        cls: e.cls,
        hp: e.hp,
        maxHp: e.maxHp,
        cargo: e.cargo,
        turnSeen: T,
      });
    }

    const threatNearVault = en.filter((e) => manhattan(e.x, e.y, vx, vy) <= 11);
    const threatStdCount = threatNearVault.filter((e) => e.cls === 'STANDARD').length + threatNearVault.length * 0.25;
    this.combatPressure =
      this.combatPressure * 0.8 + threatNearVault.length * 2.2 + visEnemyStd * 0.6 + newLosses * 3.0;

    // 2. Primary opponent selection
    let preyIdx = -1;
    let bestPreyMetric = -INF;
    let enemyMaxWeapon = 0;
    let enemyMaxArmor = 0;
    for (let q = 0; q < view.playersCount; q++) {
      if (q === me || !view.players[q].alive) continue;
      const qp = view.players[q];
      enemyMaxWeapon = Math.max(enemyMaxWeapon, qp.levels.WEAPON);
      enemyMaxArmor = Math.max(enemyMaxArmor, qp.levels.ARMOR);
      const [qx, qy] = view.vaults[q];
      const d = manhattan(vx, vy, qx, qy);
      const isGreedyBoom =
        qp.levels.WEAPON === 0 && qp.levels.ARMOR === 0 && (qp.levels.DRILL >= 1 || qp.levels.CARGO >= 1 || T >= 30);
      const metric =
        view.playersCount === 2
          ? 1000
          : qp.bank * 0.85 +
            (isGreedyBoom ? 420 : 0) -
            qp.levels.ARMOR * 210 -
            qp.levels.WEAPON * 220 -
            d * 10;
      if (metric > bestPreyMetric) {
        bestPreyMetric = metric;
        preyIdx = q;
      }
    }
    const ev: [number, number] = preyIdx >= 0 ? view.vaults[preyIdx] : [vx, vy];
    const evIdx = this.idx(ev[0], ev[1]);
    const preyBank = preyIdx >= 0 ? view.players[preyIdx].bank : 0;

    const enemyGreedyEco =
      preyIdx >= 0 &&
      ((enemyMaxWeapon === 0 && enemyMaxArmor === 0 && T >= 32) || (visEnemyWorkers >= 2 && visEnemyStd <= 1 && T >= 25));

    // 3. Turret masks & movement cost layers
    const inTurret = new Uint8Array(N);
    const inOtherTurret = new Uint8Array(N);
    const preyTurretZone = new Uint8Array(N);
    for (let q = 0; q < view.playersCount; q++) {
      if (q === me || !view.players[q].alive) continue;
      const [qx, qy] = view.vaults[q];
      for (let dy = -tr; dy <= tr; dy++) {
        const ny = qy + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -tr; dx <= tr; dx++) {
          const nx = qx + dx;
          if (nx < 0 || nx >= W || Math.abs(dx) + Math.abs(dy) > tr) continue;
          const ci = this.idx(nx, ny);
          inTurret[ci] = 1;
          if (q === preyIdx) preyTurretZone[ci] = 1;
          else inOtherTurret[ci] = 1;
        }
      }
    }

    const baseCost = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const blockedUnknownPortal = this.port[i] === 1 && this.portPartner[i] < 0;
      if (this.rock[i] || this.haz[i] || inTurret[i] || blockedUnknownPortal) {
        baseCost[i] = 0;
      } else {
        let c = this.oil[i] ? 2 : 1;
        if (!this.ident && !this.safe[i] && !this.oil[i] && !this.port[i]) c += 1;
        baseCost[i] = c;
      }
    }

    const siegeCost = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const blockedUnknownPortal = this.port[i] === 1 && this.portPartner[i] < 0;
      if (this.rock[i] || this.haz[i] || inOtherTurret[i] || blockedUnknownPortal) {
        siegeCost[i] = 0;
      } else {
        siegeCost[i] = this.oil[i] ? 2 : 1;
      }
    }

    const dz: number[] = [];
    for (let dy = -dr; dy <= dr; dy++) {
      const ny = vy + dy;
      if (ny < 0 || ny >= H) continue;
      for (let dx = -dr; dx <= dr; dx++) {
        const nx = vx + dx;
        if (nx >= 0 && nx < W && Math.abs(dx) + Math.abs(dy) <= dr) {
          const ci = this.idx(nx, ny);
          if (baseCost[ci] > 0) dz.push(ci);
        }
      }
    }
    if (dz.length === 0) dz.push(vi);
    const home = this.field(dz, baseCost, null, false, 350, true).dist;
    const inDz = (r: Rover) => manhattan(r.x, r.y, vx, vy) <= dr;

    // 4. Analyze ore, coins, frontier
    let totOre = 0;
    let safeHalfOre = 0;
    let coinSumNear = 0;
    const coinCells: number[] = [];
    const oreCells: number[] = [];
    const oreDists: number[] = [];
    const frontierCells: Array<{ idx: number; unk: number; cd: number }> = [];
    const cx = (W / 2) | 0;
    const cy = (H / 2) | 0;

    for (let i = 0; i < N; i++) {
      if (this.coins[i] > 0 && !inTurret[i]) {
        coinCells.push(i);
        if (home[i] <= 24) coinSumNear += this.coins[i];
      }
      if (baseCost[i] === 0) continue;
      if (this.ore[i] > 0) {
        oreCells.push(i);
        if (home[i] < INF) {
          totOre += this.ore[i];
          oreDists.push(home[i]);
          if (preyIdx < 0 || manhattan(i % W, (i / W) | 0, vx, vy) <= manhattan(i % W, (i / W) | 0, ev[0], ev[1]) + 2) {
            safeHalfOre += this.ore[i];
          }
        }
      }
      if (!this.seenEver[i]) continue;
      const x = i % W;
      const y = (i / W) | 0;
      let unk = 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && !this.seenEver[ny * W + nx]) unk++;
      }
      if (unk > 0) frontierCells.push({ idx: i, unk, cd: Math.abs(x - cx) + Math.abs(y - cy) });
    }
    oreDists.sort((a, b) => a - b);
    const medianOreD = oreDists.length ? oreDists[(oreDists.length / 2) | 0] : 10;

    if (this.rallyCell < 0) {
      const cf = this.field([this.idx(cx, cy)], baseCost, null, false, 400, true).dist;
      let b = -1;
      let bs = INF;
      for (let i = 0; i < N; i++) {
        if (baseCost[i] === 0 || home[i] >= INF || home[i] < 4 || home[i] > 8) continue;
        if (cf[i] < bs) {
          bs = cf[i];
          b = i;
        }
      }
      this.rallyCell = b >= 0 ? b : dz[0];
    }

    // 5. Combat-First Upgrades & Parity Reflex
    const counts: Record<RoverClass, number> = { STANDARD: 0, MINER: 0, CARRIER: 0, SCOUT: 0 };
    for (const r of my) counts[r.cls]++;
    const nRovers = my.length;
    const myArmorLv = pl.levels.ARMOR;
    const myWeaponLv = pl.levels.WEAPON;
    const mySensorLv = pl.levels.SENSOR;

    let engagedInjured = 0;
    let nearbyEngaged = 0;
    let dmgDanger = 0;
    for (const r of my) {
      const mhp = this.maxHpOf(view, r.cls);
      const nearE = en.some((e) => manhattan(r.x, r.y, e.x, e.y) <= 2);
      if (nearE) {
        nearbyEngaged++;
        if (r.hp < mhp * 0.72) engagedInjured++;
      }
      if ((nearE && r.hp < mhp) || r.hp <= mhp * 0.65) dmgDanger++;
    }

    let bank = pl.bank;
    let chosenUpgrade: UpgradeType | null = null;
    let chosenSpawn: RoverClass | null = null;

    const considerUp = (u: UpgradeType, minReserve = 0): boolean => {
      const lv = pl.levels[u];
      if (lv >= cfg.max_level) return false;
      const c = getUpgradeCost(cfg, lv + 1);
      if (bank >= c + minReserve) {
        chosenUpgrade = u;
        bank -= c;
        return true;
      }
      return false;
    };

    if (
      rem > 16 &&
      pl.levels.DRILL >= 1 &&
      (engagedInjured >= 2 || dmgDanger >= 2) &&
      nRovers >= 5 &&
      myArmorLv < cfg.max_level
    ) {
      considerUp('ARMOR', 0);
    }

    if (!chosenUpgrade && rem > 22 && nRovers >= 4 && pl.levels.DRILL >= 1) {
      if (myWeaponLv < enemyMaxWeapon) {
        considerUp('WEAPON', 100);
      } else if (myArmorLv < enemyMaxArmor) {
        considerUp('ARMOR', 100);
      }
    }

    const distEnemyVaultPre = preyIdx >= 0 ? home[evIdx] : 40;
    const fighting =
      this.combatPressure >= 2.0 ||
      nearbyEngaged >= 1 ||
      enemyMaxWeapon >= 1 ||
      enemyMaxArmor >= 1 ||
      (distEnemyVaultPre < INF && distEnemyVaultPre <= 18);

    const combatAheadOrEven = myWeaponLv >= enemyMaxWeapon && myArmorLv >= enemyMaxArmor;

    if (!chosenUpgrade && rem > 22) {
      const drillGainPerTurn =
        counts.MINER * ((cfg.up_mine * getClassStats(cfg, 'MINER').mine) / 100) +
        counts.STANDARD * ((cfg.up_mine * getClassStats(cfg, 'STANDARD').mine) / 100);
      const estDrillRoi = rem * 0.5 * drillGainPerTurn;
      const tripEst = Math.max(10, medianOreD * (counts.CARRIER >= 1 ? 1.15 : 2.0) + 4);
      const tripsLeft = Math.max(0, (rem - 6) / tripEst);
      const estCargoRoi =
        (counts.MINER * ((cfg.up_cargo * getClassStats(cfg, 'MINER').cargo) / 100) +
          counts.CARRIER * ((cfg.up_cargo * getClassStats(cfg, 'CARRIER').cargo) / 100)) *
        tripsLeft *
        0.65;

      type UpStep = [UpgradeType, number, number, boolean, number];
      const plan: UpStep[] = fighting
        ? [
            ['DRILL', 1, 4, totOre >= 600, 40],
            ['WEAPON', 1, 5, counts.STANDARD >= 3 || fighting, 30],
            ['ARMOR', 1, 5, counts.STANDARD >= 3 || fighting, 30],
            ['CARGO', 1, 7, totOre >= 1200 && (counts.CARRIER >= 1 || counts.MINER >= 2), 45],
            ['WEAPON', 2, 8, counts.STANDARD >= 4 || enemyMaxArmor >= 1 || fighting, 34],
            ['ARMOR', 2, 9, counts.STANDARD >= 4 || enemyMaxWeapon >= 1 || fighting, 34],
            ['DRILL', 2, 10, combatAheadOrEven && totOre >= 2400 && estDrillRoi > getUpgradeCost(cfg, 2) * 1.12, 60],
            ['CARGO', 2, 11, combatAheadOrEven && totOre >= 3000 && estCargoRoi > getUpgradeCost(cfg, 2) * 1.22, 68],
            ['WEAPON', 3, 13, enemyMaxArmor >= 2 || enemyMaxWeapon >= 2 || (counts.STANDARD >= 5 && bank >= 700), 45],
            ['ARMOR', 3, 13, enemyMaxWeapon >= 2 || enemyMaxArmor >= 2 || (counts.STANDARD >= 5 && bank >= 700), 45],
            ['DRILL', 3, 15, totOre >= 3800 && counts.MINER >= 4 && estDrillRoi > getUpgradeCost(cfg, 3) * 1.12, 75],
          ]
        : [
            ['DRILL', 1, 4, totOre >= 700, 40],
            ['CARGO', 1, 6, totOre >= 1200 && (counts.CARRIER >= 1 || counts.MINER >= 2), 45],
            ['WEAPON', 1, 5, counts.STANDARD >= 3, 32],
            ['ARMOR', 1, 6, counts.STANDARD >= 3, 32],
            ['DRILL', 2, 9, combatAheadOrEven && totOre >= 2400 && estDrillRoi > getUpgradeCost(cfg, 2) * 1.12, 60],
            ['WEAPON', 2, 10, counts.STANDARD >= 4 || enemyMaxArmor >= 1, 34],
            ['ARMOR', 2, 10, counts.STANDARD >= 4 || enemyMaxWeapon >= 1, 34],
            ['CARGO', 2, 11, combatAheadOrEven && totOre >= 3000 && estCargoRoi > getUpgradeCost(cfg, 2) * 1.22, 68],
            ['WEAPON', 3, 13, enemyMaxArmor >= 2 || (counts.STANDARD >= 5 && bank >= 700), 45],
            ['ARMOR', 3, 13, enemyMaxWeapon >= 2 || (counts.STANDARD >= 5 && bank >= 700), 45],
            ['DRILL', 3, 15, totOre >= 3800 && counts.MINER >= 4 && estDrillRoi > getUpgradeCost(cfg, 3) * 1.12, 75],
          ];

      for (const [u, lv, minR, cond, minRem] of plan) {
        if (pl.levels[u] >= lv || !cond || rem < minRem) continue;
        if (nRovers >= minR) {
          considerUp(u, threatNearVault.length > 0 && u !== 'WEAPON' && u !== 'ARMOR' ? 75 : 0);
        }
        break;
      }

      if (
        !chosenUpgrade &&
        !this.ident &&
        mySensorLv === 0 &&
        nRovers >= 9 &&
        rem >= 100 &&
        (cfg.hazard_pct >= 3 || frontierCells.length >= 35)
      ) {
        considerUp('SENSOR', 180);
      }
    }

    // 5B. Proportional Fleet Scaling
    const oreFloorFactor = !this.ident && T < 30 ? Math.max(totOre, 24000) : totOre;
    const closeBrawl = distEnemyVaultPre < INF && distEnemyVaultPre <= 16;
    const idealMinersBase =
      rem < 55 || oreFloorFactor < 700
        ? 0
        : Math.min(8, Math.max(3, Math.floor((safeHalfOre + oreFloorFactor * 0.4) / 5000) + 3));
    const idealMiners = Math.min(
      idealMinersBase,
      nRovers >= 5 ? Math.max(2, Math.floor((nRovers + 1) * (closeBrawl ? 0.28 : 0.35))) : idealMinersBase
    );
    const idealCarriers =
      rem < 65 || oreFloorFactor < 1200 || medianOreD < 4
        ? 0
        : Math.min(3, Math.max(counts.MINER >= 2 ? 1 : 0, Math.floor(counts.MINER / 2)));

    const desiredStd = (() => {
      if (rem < 22) return 0;
      if (rem < 38 && threatNearVault.length === 0 && preyBank < 250) return counts.STANDARD;
      const baseFloor = enemyGreedyEco ? 6 : 8;
      const matchEnemy = Math.max(baseFloor, this.maxObservedEnemyStd + 4, visEnemyStd + 4);
      const richScale = oreFloorFactor >= 14000 ? 24 : oreFloorFactor >= 5000 ? 16 : 10;
      return Math.min(25, Math.max(matchEnemy, Math.min(richScale, counts.MINER * 3 + 4)));
    })();

    const enemyOnVault = en.some((e) => e.x === vx && e.y === vy);
    const maxAllowedTotal = Math.min(
      cfg.max_rovers,
      rem < 32 && threatNearVault.length === 0
        ? nRovers
        : Math.max(16, Math.min(36, Math.floor(oreFloorFactor / 520) + 15))
    );

    if (!enemyOnVault && nRovers < maxAllowedTotal && rem >= 22) {
      let cand: RoverClass | null = null;
      const needEmergencyDef =
        threatNearVault.length > 0 && counts.STANDARD < Math.ceil(threatStdCount * 1.45 + 2);

      if (needEmergencyDef) {
        cand = 'STANDARD';
      } else if (nRovers < 3) {
        cand = 'STANDARD';
      } else if (counts.MINER < 2 && rem >= 55 && oreFloorFactor >= 400) {
        cand = 'MINER';
      } else if (counts.STANDARD < 4 && rem >= 40) {
        cand = 'STANDARD';
      } else if (counts.MINER < idealMiners && rem >= 58 && oreFloorFactor >= 900) {
        if (counts.CARRIER < idealCarriers && counts.MINER >= 2 && counts.CARRIER * 2 < counts.MINER && counts.STANDARD >= 4) {
          cand = 'CARRIER';
        } else if (counts.MINER >= 4 && counts.STANDARD < 6) {
          cand = 'STANDARD';
        } else {
          cand = 'MINER';
        }
      } else if (counts.CARRIER < idealCarriers && counts.MINER >= 2 && counts.STANDARD >= 4 && rem >= 65 && oreFloorFactor >= 1400) {
        cand = 'CARRIER';
      } else if (
        counts.STANDARD < desiredStd &&
        rem >= 30 &&
        (oreFloorFactor >= 600 || preyBank >= 220 || coinSumNear >= 120 || threatNearVault.length > 0)
      ) {
        cand = 'STANDARD';
      }

      if (cand) {
        const scost = getClassStats(cfg, cand).cost;
        if (bank >= scost) {
          chosenSpawn = cand;
        } else if (cand !== 'STANDARD' && bank >= cfg.spawn_cost && (threatNearVault.length > 0 || nRovers < 4)) {
          chosenSpawn = 'STANDARD';
        } else if (needEmergencyDef && pl.bank >= cfg.spawn_cost && !chosenUpgrade) {
          chosenSpawn = 'STANDARD';
        }
      }
    }

    const vaultRover = my.find((r) => r.x === vx && r.y === vy);
    const planSpawn = chosenSpawn !== null && !enemyOnVault;

    // Occupancy & action state
    const acted = new Set<number>();
    const blocked = new Uint8Array(N);
    const stayedAt = new Uint8Array(N);
    const enemyBlocked = new Uint8Array(N);
    const plannedPos = new Map<number, number>();
    const myAt = new Int32Array(N).fill(-1);
    my.forEach((r, idxR) => {
      const ri = this.idx(r.x, r.y);
      blocked[ri] = 1;
      myAt[ri] = idxR;
      if (r.stuck) stayedAt[ri] = 1;
    });
    for (const e of en) {
      const ei = this.idx(e.x, e.y);
      blocked[ei] = 1;
      stayedAt[ei] = 1;
      enemyBlocked[ei] = 1;
    }
    if (planSpawn) {
      blocked[vi] = 1;
      stayedAt[vi] = 1;
    }

    const acts = new Map<number, RoverAction>();
    const retryGoals = new Map<number, { cost: Uint8Array; pick: (f: { dist: Int32Array; first: Int8Array | null }) => number }>();

    const softField = (
      ri: number,
      cost: Uint8Array,
      maxD: number,
      allowPortal: boolean
    ): { dist: Int32Array; first: Int8Array | null } => {
      const sb = Uint8Array.from(stayedAt);
      const rx = ri % W;
      const ry = (ri / W) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = rx + DX[d];
        const ny = ry + DY[d];
        if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
          const ni = ny * W + nx;
          if (blocked[ni]) sb[ni] = 1;
        }
      }
      return this.field([ri], cost, sb, true, maxD, allowPortal);
    };

    const move = (r: Rover, dir: number): boolean => {
      if (r.stuck || dir < 0 || dir > 3) return false;
      const nx = r.x + DX[dir];
      const ny = r.y + DY[dir];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false;
      const ri = this.idx(r.x, r.y);
      const ni = this.idx(nx, ny);
      if (this.rock[ni] || this.haz[ni] || blocked[ni]) return false;
      let fc = ni;
      if (this.portPartner[ni] >= 0) {
        const pe = this.portPartner[ni];
        if (blocked[pe]) return false;
        fc = pe;
        blocked[pe] = 1;
        stayedAt[pe] = 1;
      }
      blocked[ri] = 0;
      stayedAt[ri] = 0;
      if (planSpawn && ri === vi) {
        blocked[vi] = 1;
        stayedAt[vi] = 1;
      }
      blocked[ni] = 1;
      stayedAt[ni] = 1;
      acts.set(r.id, { kind: 'M', dir });
      acted.add(r.id);
      plannedPos.set(r.id, fc);
      return true;
    };

    const stay = (r: Rover) => {
      const ri = this.idx(r.x, r.y);
      acted.add(r.id);
      stayedAt[ri] = 1;
      plannedPos.set(r.id, ri);
    };

    const toDz = (f: { dist: Int32Array; first: Int8Array | null }): number => {
      let best = -1;
      let bd = INF;
      for (const s of dz) {
        if (planSpawn && s === vi) continue;
        if (f.dist[s] >= INF || f.first![s] < 0) continue;
        const pen = f.dist[s] + (blocked[s] ? 6 : 0);
        if (pen < bd) {
          bd = pen;
          best = s;
        }
      }
      if (best < 0 && !planSpawn && f.dist[vi] < INF && f.first![vi] >= 0) best = vi;
      return best;
    };

    const queueRetry = (
      r: Rover,
      cost: Uint8Array,
      pick: (f: { dist: Int32Array; first: Int8Array | null }) => number
    ) => {
      if (!r.stuck) retryGoals.set(r.id, { cost, pick });
    };

    // 6. Combat Phase: Global Lethal Focus-Fire + Strength-Checked Trades
    const eHpLeft = new Map<number, number>(en.map((e) => [e.id, e.hp]));
    const reachEnemy = (e: Rover) =>
      my.filter((r) => !acted.has(r.id) && manhattan(r.x, r.y, e.x, e.y) <= atkRange);

    const strike = (r: Rover, e: Rover) => {
      acts.set(r.id, { kind: 'A', target: e.id });
      eHpLeft.set(e.id, (eHpLeft.get(e.id) ?? e.hp) - this.atkDmg(view, r.cls, me));
      stay(r);
    };

    const killOrder = [...en].sort((a, b) => {
      const attA = reachEnemy(a);
      const attB = reachEnemy(b);
      const totA = attA.reduce((s, r) => s + this.atkDmg(view, r.cls, me), 0);
      const totB = attB.reduce((s, r) => s + this.atkDmg(view, r.cls, me), 0);
      const canA = totA >= a.hp ? 1 : 0;
      const canB = totB >= b.hp ? 1 : 0;
      if (canA !== canB) return canB - canA;
      const va =
        getClassStats(cfg, a.cls).cost +
        a.cargo * 2.5 +
        (manhattan(a.x, a.y, vx, vy) <= 6 ? 140 : 0) +
        (a.cls === 'STANDARD' ? 35 : 0);
      const vb =
        getClassStats(cfg, b.cls).cost +
        b.cargo * 2.5 +
        (manhattan(b.x, b.y, vx, vy) <= 6 ? 140 : 0) +
        (b.cls === 'STANDARD' ? 35 : 0);
      return vb - va || a.hp - b.hp;
    });

    for (const e of killOrder) {
      const remHp = eHpLeft.get(e.id) ?? 0;
      if (remHp <= 0) continue;
      const candsAtt = reachEnemy(e).sort((a, b) => {
        const clsPrio = (r: Rover) => (r.cls === 'STANDARD' ? 0 : r.cargo >= 45 ? 2 : 1);
        return clsPrio(a) - clsPrio(b) || this.atkDmg(view, b.cls, me) - this.atkDmg(view, a.cls, me);
      });
      const total = candsAtt.reduce((s, r) => s + this.atkDmg(view, r.cls, me), 0);
      if (total < remHp) continue;
      for (const r of candsAtt) {
        if ((eHpLeft.get(e.id) ?? 0) <= 0) break;
        strike(r, e);
      }
    }

    const remEnemies = en
      .filter((e) => (eHpLeft.get(e.id) ?? 0) > 0)
      .sort((a, b) => (eHpLeft.get(a.id) ?? a.hp) - (eHpLeft.get(b.id) ?? b.hp));
    for (const e of remEnemies) {
      for (const r of reachEnemy(e)) {
        if ((eHpLeft.get(e.id) ?? 0) <= 0) break;
        const eRem = eHpLeft.get(e.id) ?? e.hp;
        const eDmg = this.atkDmg(view, e.cls, e.owner);
        const myDmg = this.atkDmg(view, r.cls, me);
        const cmp = this.compareStrength(view, r, { hp: eRem, cls: e.cls, owner: e.owner, cargo: e.cargo });
        const nearHome = manhattan(e.x, e.y, vx, vy) <= 5;
        if (r.cls === 'STANDARD') {
          if (
            eRem <= myDmg ||
            nearHome ||
            cmp.isFavorable ||
            (r.hp > eDmg * 1.4 && (r.cargo <= 40 || e.cargo >= 25))
          ) {
            strike(r, e);
          }
        } else if (eRem <= myDmg || r.stuck || (e.cls !== 'STANDARD' && r.hp > eDmg && nearHome)) {
          strike(r, e);
        }
      }
    }

    // 7. Immediate Vault Unblock BEFORE assigning other movers
    if (planSpawn && vaultRover && !acted.has(vaultRover.id) && !vaultRover.stuck) {
      let bestDir = -1;
      let bestSc = -INF;
      for (let d = 0; d < 4; d++) {
        const nx = vx + DX[d];
        const ny = vy + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = this.idx(nx, ny);
        if (baseCost[ni] === 0 || blocked[ni]) continue;
        const sc =
          (this.ore[ni] > 0 ? 35 : 0) +
          (this.coins[ni] > 0 ? 45 : 0) +
          (this.oil[ni] ? -12 : 0) +
          (en.length > 0 ? Math.min(10, manhattan(nx, ny, ev[0], ev[1])) * -0.5 : 0);
        if (sc > bestSc) {
          bestSc = sc;
          bestDir = d;
        }
      }
      if (bestDir >= 0) move(vaultRover, bestDir);
    }

    // 8. Danger cost layers & threat map
    const threatAt = new Int32Array(N);
    const workerCost = new Uint8Array(baseCost);
    for (const e of en) {
      const edmg = this.atkDmg(view, e.cls, e.owner);
      const rad = e.cls === 'STANDARD' ? 3 : 1;
      for (let dy = -rad; dy <= rad; dy++) {
        const ny = e.y + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const md = Math.abs(dx) + Math.abs(dy);
          if (md > rad) continue;
          const nx = e.x + dx;
          if (nx < 0 || nx >= W) continue;
          const ci = this.idx(nx, ny);
          if (md <= atkRange) threatAt[ci] += edmg;
          if (workerCost[ci] > 0 && e.cls === 'STANDARD') {
            workerCost[ci] = Math.min(60, workerCost[ci] + (md <= 1 ? 18 : 10));
          }
        }
      }
    }

    // 9. Scouts
    for (const r of my) {
      if (acted.has(r.id) || r.cls !== 'SCOUT') continue;
      const ri = this.idx(r.x, r.y);
      const cap = this.cargoCap(view, 'SCOUT');
      if (
        !this.ident &&
        T - this.lastScanTurn >= 10 &&
        pl.bank >= cfg.scan_cost + 120 &&
        rem >= 45 &&
        this.scannedAt.every(([sx, sy]) => manhattan(r.x, r.y, sx, sy) > cfg.scan_radius)
      ) {
        let unv = 0;
        const sr = cfg.scan_radius;
        for (let dy = -sr; dy <= sr; dy++) {
          for (let dx = -sr; dx <= sr; dx++) {
            const nx = r.x + dx;
            const ny = r.y + dy;
            if (nx >= 0 && ny >= 0 && nx < W && ny < H && inRadius(dx, dy, sr)) {
              const pi = this.idx(nx, ny);
              if (!this.safe[pi] && this.tile[pi] !== '#' && this.tile[pi] !== '~' && this.tile[pi] !== 'P') unv++;
            }
          }
        }
        if (unv >= 16) {
          acts.set(r.id, { kind: 'R' });
          this.lastScanTurn = T;
          this.scannedAt.push([r.x, r.y]);
          stay(r);
          continue;
        }
      }
      if (r.stuck) {
        if (this.ore[ri] > 0 && r.cargo < cap) acts.set(r.id, { kind: 'X' });
        stay(r);
        continue;
      }
      const f = this.field([ri], workerCost, blocked, true, 100, true);
      if ((r.cargo >= cap - 4 || (r.cargo > 0 && rem <= (home[ri] >= INF ? 0 : home[ri]) + 4)) && !inDz(r)) {
        const b = toDz(f);
        if (b >= 0 && move(r, f.first![b])) continue;
      }
      if (frontierCells.length > 0 && !this.ident) {
        let bf = -1;
        let bfs = -INF;
        for (const fc of frontierCells) {
          if (blocked[fc.idx] || f.dist[fc.idx] >= INF || f.first![fc.idx] < 0) continue;
          const sc = (25 + fc.unk * 14) / (f.dist[fc.idx] + 2);
          if (sc > bfs) {
            bfs = sc;
            bf = fc.idx;
          }
        }
        if (bf >= 0 && move(r, f.first![bf])) continue;
      }
      if (this.ore[ri] > 0 && r.cargo < cap) {
        acts.set(r.id, { kind: 'X' });
        stay(r);
      } else {
        stay(r);
      }
    }

    // 10. Carriers
    const carriers = my.filter((r) => r.cls === 'CARRIER');
    const minersOnly = my.filter((r) => r.cls === 'MINER');
    const donorClaim = new Set<number>();
    const coinClaim = new Set<number>();

    for (const c of carriers) {
      if (acted.has(c.id)) continue;
      const ci = this.idx(c.x, c.y);
      const cap = this.cargoCap(view, 'CARRIER');
      if (c.stuck) {
        stay(c);
        continue;
      }
      if (pastBudget()) {
        if (c.cargo > 0) {
          const f = this.field([ci], baseCost, blocked, true, 80, true);
          const b = toDz(f);
          if (b >= 0 && move(c, f.first![b])) continue;
        }
        stay(c);
        continue;
      }

      const f = softField(ci, workerCost, 160, true);
      const endgame = c.cargo > 0 && rem <= (home[ci] >= INF ? 0 : home[ci]) + 4;
      const full = c.cargo >= cap * 0.82;
      const nearThreat = en.some((e) => e.cls === 'STANDARD' && manhattan(c.x, c.y, e.x, e.y) <= 2);

      if ((full || endgame || (nearThreat && c.cargo >= 40)) && !inDz(c)) {
        const b = toDz(f);
        if (b >= 0 && move(c, f.first![b])) continue;
        queueRetry(c, workerCost, (rf) => toDz(rf));
      }

      const adjLoadedMiner = minersOnly.some(
        (m) => m.cargo >= 20 && manhattan(c.x, c.y, m.x, m.y) <= xferRange && !acted.has(m.id)
      );
      if (adjLoadedMiner && c.cargo <= cap - 20) {
        stay(c);
        continue;
      }

      let bestCoin = -1;
      let bestCoinVal = 0;
      if (c.cargo < cap - 15) {
        for (const coinIdx of coinCells) {
          if (coinClaim.has(coinIdx) || f.dist[coinIdx] > 8 || f.first![coinIdx] < 0) continue;
          const v = Math.min(this.coins[coinIdx], cap - c.cargo) / (f.dist[coinIdx] + 2);
          if (v > bestCoinVal) {
            bestCoinVal = v;
            bestCoin = coinIdx;
          }
        }
      }
      if (bestCoin >= 0 && bestCoinVal >= 5) {
        coinClaim.add(bestCoin);
        if (move(c, f.first![bestCoin])) continue;
      }

      const donors = minersOnly.filter((m) => m.cargo >= Math.max(18, this.cargoCap(view, 'MINER') * 0.42) && !donorClaim.has(m.id));
      let bestM: Rover | null = null;
      let bestV = 0;
      let bestCell = -1;
      for (const m of donors) {
        let cell = -1;
        let cd = INF;
        if (manhattan(c.x, c.y, m.x, m.y) <= xferRange) {
          cell = ci;
          cd = 0;
        } else {
          for (let d = 0; d < 4; d++) {
            const nx = m.x + DX[d];
            const ny = m.y + DY[d];
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const ni = this.idx(nx, ny);
            if (f.dist[ni] < cd && f.first![ni] >= 0) {
              cd = f.dist[ni];
              cell = ni;
            }
          }
        }
        if (cell >= 0) {
          const v = Math.min(m.cargo, cap - c.cargo) / (cd + 3);
          if (v > bestV) {
            bestV = v;
            bestM = m;
            bestCell = cell;
          }
        }
      }

      if (bestM && !full) {
        donorClaim.add(bestM.id);
        if (bestCell === ci) {
          stay(c);
          continue;
        }
        if (move(c, f.first![bestCell])) continue;
      }

      if (c.cargo >= cap * 0.3 && !inDz(c)) {
        const b = toDz(f);
        if (b >= 0 && move(c, f.first![b])) continue;
        queueRetry(c, workerCost, (rf) => toDz(rf));
      }

      let tm: Rover | null = null;
      let td = INF;
      for (const m of minersOnly) {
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
          const nx = tm.x + DX[d];
          const ny = tm.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = this.idx(nx, ny);
          if (f.dist[ni] < cd && f.first![ni] >= 0) {
            cd = f.dist[ni];
            cell = ni;
          }
        }
        if (cell >= 0 && move(c, f.first![cell])) continue;
      }
      if (!retryGoals.has(c.id)) stay(c);
    }

    // 11. Miners
    const minerPosOf = (r: Rover) => plannedPos.get(r.id) ?? this.idx(r.x, r.y);
    const carrierRoomLeft = new Map<number, number>(
      carriers.map((c) => [c.id, this.cargoCap(view, 'CARRIER') - c.cargo])
    );

    const tgtTaken = new Set<number>(this.targets.values());
    const orderedMiners = [...minersOnly]
      .filter((r) => !acted.has(r.id))
      .sort((a, b) => b.cargo - a.cargo || a.id - b.id);

    for (const r of orderedMiners) {
      if (acted.has(r.id)) continue;
      const ri = this.idx(r.x, r.y);
      const rate = this.mineRate(view, r.cls);
      const cap = this.cargoCap(view, r.cls);

      if (r.stuck) {
        if (rate > 0 && this.ore[ri] > 0 && r.cargo < cap) acts.set(r.id, { kind: 'X' });
        stay(r);
        continue;
      }

      const nearStdThreat = en.some((e) => e.cls === 'STANDARD' && manhattan(r.x, r.y, e.x, e.y) <= 3);
      if (nearStdThreat && !inDz(r)) {
        if (r.cargo >= 20) {
          for (const c of carriers) {
            const ci = minerPosOf(c);
            const cx2 = ci % W;
            const cy2 = (ci / W) | 0;
            const room = carrierRoomLeft.get(c.id) ?? 0;
            if (manhattan(r.x, r.y, cx2, cy2) <= xferRange && room >= 20 && r.hp > threatAt[ri]) {
              const amt = Math.min(r.cargo, room);
              acts.set(r.id, { kind: 'T', target: c.id, amount: amt });
              carrierRoomLeft.set(c.id, room - amt);
              stay(r);
              break;
            }
          }
          if (acted.has(r.id)) continue;
        }
        const f = this.field([ri], workerCost, blocked, true, 120, true);
        const b = toDz(f);
        if (b >= 0 && move(r, f.first![b])) continue;
      }

      if (r.cargo >= Math.max(18, cap * 0.45) || (r.cargo > 0 && this.ore[ri] <= 0 && home[ri] > 4)) {
        let bestC: Rover | null = null;
        let bestRm = 0;
        for (const c of carriers) {
          const ci = minerPosOf(c);
          const cx2 = ci % W;
          const cy2 = (ci / W) | 0;
          if (manhattan(r.x, r.y, cx2, cy2) <= xferRange) {
            const room = carrierRoomLeft.get(c.id) ?? 0;
            if (room >= Math.min(r.cargo, 20) && room > bestRm) {
              bestRm = room;
              bestC = c;
            }
          }
        }
        if (bestC) {
          const amt = Math.min(r.cargo, bestRm);
          acts.set(r.id, { kind: 'T', target: bestC.id, amount: amt });
          carrierRoomLeft.set(bestC.id, bestRm - amt);
          stay(r);
          continue;
        }
      }

      const f = pastBudget() ? null : softField(ri, workerCost, 120, true);
      const hasNearbyCarrier = carriers.some(
        (c) => (carrierRoomLeft.get(c.id) ?? 0) >= 30 && manhattan(c.x, c.y, r.x, r.y) <= 13
      );
      const endgame = r.cargo > 0 && rem <= (home[ri] >= INF ? 0 : home[ri]) + 4;
      const full = r.cargo >= cap * 0.88;

      if (endgame || (full && !hasNearbyCarrier && r.cargo > 0) || (r.cargo > 0 && oreCells.length === 0)) {
        if (f) {
          const b = toDz(f);
          if (b >= 0 && move(r, f.first![b])) continue;
          queueRetry(r, workerCost, (rf) => toDz(rf));
        }
        if (inDz(r)) {
          stay(r);
          continue;
        }
      }

      if (rate > 0 && this.ore[ri] > 0 && r.cargo < cap) {
        acts.set(r.id, { kind: 'X' });
        stay(r);
        continue;
      }

      if (full && hasNearbyCarrier) {
        stay(r);
        continue;
      }

      if (f) {
        const room = cap - r.cargo;
        let best = -1;
        let bestScore = 0;
        const curT = this.targets.get(r.id);

        for (const coinIdx of coinCells) {
          if (coinClaim.has(coinIdx) || blocked[coinIdx] || f.dist[coinIdx] >= INF || f.first![coinIdx] < 0) continue;
          const sc = (Math.min(room, this.coins[coinIdx]) * 2.6) / (f.dist[coinIdx] + 1);
          if (sc > bestScore) {
            bestScore = sc;
            best = coinIdx;
          }
        }

        for (const oi of oreCells) {
          if (oi === ri || blocked[oi] || f.dist[oi] >= INF || f.first![oi] < 0) continue;
          if (tgtTaken.has(oi) && curT !== oi) continue;
          let avail = Math.min(room, this.ore[oi]);
          if (avail < room) {
            const ox = oi % W;
            const oy = (oi / W) | 0;
            for (let d = 0; d < 4; d++) {
              const nx = ox + DX[d];
              const ny = oy + DY[d];
              if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
                avail = Math.min(room, avail + this.ore[ny * W + nx] * 0.5);
              }
            }
          }
          const ox = oi % W;
          const oy = (oi / W) | 0;
          const hd = home[oi] >= INF ? 80 : home[oi] * (hasNearbyCarrier ? 0.32 : 0.92);
          let sc = avail / (f.dist[oi] + avail / Math.max(1, rate) + hd + 1);
          if (!this.ident && !this.seenEver[oi]) sc *= 0.6;
          if (preyIdx >= 0 && manhattan(ox, oy, ev[0], ev[1]) < manhattan(ox, oy, vx, vy) - 2) sc *= 0.45;
          if (oi === curT) sc *= 1.25;
          if (sc > bestScore) {
            bestScore = sc;
            best = oi;
          }
        }

        if (best >= 0) {
          if (this.coins[best] > 0) coinClaim.add(best);
          else {
            if (curT !== undefined) tgtTaken.delete(curT);
            this.targets.set(r.id, best);
            tgtTaken.add(best);
          }
          if (r.cargo >= cap * 0.5 && !hasNearbyCarrier && f.dist[best] > home[ri] * 1.4 && home[ri] < INF && !inDz(r)) {
            const b = toDz(f);
            if (b >= 0 && move(r, f.first![b])) continue;
          }
          if (move(r, f.first![best])) continue;
          const goalB = best;
          queueRetry(r, workerCost, (rf) => (rf.dist[goalB] < INF && rf.first![goalB] >= 0 ? goalB : -1));
        } else if (r.cargo > 0 && !inDz(r)) {
          const b = toDz(f);
          if (b >= 0 && move(r, f.first![b])) continue;
          queueRetry(r, workerCost, (rf) => toDz(rf));
        }
      }
      if (!retryGoals.has(r.id)) stay(r);
    }

    // 12. Fighters (`STANDARD`)
    const allStd = my.filter((r) => r.cls === 'STANDARD');
    const healthyStd = allStd.filter((r) => r.hp > cfg.turret_damage * 3 + 12);
    const defendersNeeded = threatNearVault.length > 0 ? Math.min(allStd.length, Math.max(1, threatNearVault.length + 1)) : 0;

    const enNearPreyVault = preyIdx >= 0 ? en.filter((e) => e.cls === 'STANDARD' && manhattan(e.x, e.y, ev[0], ev[1]) <= 4).length : 0;
    const siegeReady =
      preyIdx >= 0 &&
      rem > 28 &&
      ((healthyStd.length >= Math.max(5, visEnemyStd + 2) && (myWeaponLv >= 1 || myArmorLv >= 1 || T >= 70)) ||
        (view.playersCount === 2 &&
          this.maxObservedEnemyStd <= 1 &&
          healthyStd.length >= 4 &&
          T >= 55 &&
          threatNearVault.length === 0));

    let raiderId = -1;
    if (siegeReady && (view.playersCount === 2 || enNearPreyVault <= 1 || enemyGreedyEco)) {
      let bd = INF;
      for (const r of healthyStd) {
        if (r.cargo >= this.cargoCap(view, 'STANDARD') * 0.85) continue;
        const d = manhattan(r.x, r.y, ev[0], ev[1]);
        if (d < bd) {
          bd = d;
          raiderId = r.id;
        }
      }
    }

    const fighters = allStd
      .filter((r) => !acted.has(r.id))
      .sort((a, b) => {
        const aRet = a.cargo >= this.cargoCap(view, 'STANDARD') * 0.8 ? 0 : 1;
        const bRet = b.cargo >= this.cargoCap(view, 'STANDARD') * 0.8 ? 0 : 1;
        const da = threatNearVault.length ? Math.min(...threatNearVault.map((e) => manhattan(a.x, a.y, e.x, e.y))) : 0;
        const db = threatNearVault.length ? Math.min(...threatNearVault.map((e) => manhattan(b.x, b.y, e.x, e.y))) : 0;
        return aRet - bRet || da - db || b.hp - a.hp || a.id - b.id;
      });

    let assignedDefenders = 0;
    const huntReserved = new Set<number>();

    for (const f0 of fighters) {
      if (acted.has(f0.id)) continue;
      const fi = this.idx(f0.x, f0.y);
      const cap = this.cargoCap(view, 'STANDARD');
      const rate = this.mineRate(view, 'STANDARD');

      if (f0.stuck) {
        if (rate > 0 && this.ore[fi] > 0 && f0.cargo < cap) acts.set(f0.id, { kind: 'X' });
        stay(f0);
        continue;
      }

      if (pastBudget()) {
        if (f0.cargo > 0 && !inDz(f0)) {
          const bf = this.field([fi], baseCost, blocked, true, 60, true);
          const b = toDz(bf);
          if (b >= 0 && move(f0, bf.first![b])) continue;
        }
        stay(f0);
        continue;
      }

      if (
        f0.id === raiderId &&
        fi === evIdx &&
        f0.hp > cfg.turret_damage * 2 + 12 &&
        threatAt[fi] === 0 &&
        f0.cargo < cap &&
        (preyBank > 0 || threatNearVault.length === 0)
      ) {
        stay(f0);
        continue;
      }

      const allow4pSiege = view.playersCount === 2 || enemyGreedyEco || enNearPreyVault <= 1;
      const canSiege =
        f0.id === raiderId ||
        (siegeReady && allow4pSiege && f0.hp > cfg.turret_damage * 3 + 12 && f0.cargo < cap * 0.75);
      const pCost = canSiege ? siegeCost : baseCost;
      const pf = softField(fi, pCost, 120, true);

      const bootstrapRet =
        f0.cargo > 0 && nRovers <= 3 && pl.bank < cfg.spawn_cost && pl.bank + f0.cargo >= cfg.spawn_cost;
      const endgameRet = f0.cargo > 0 && rem <= (home[fi] >= INF ? 0 : home[fi]) + 4;
      if ((f0.cargo >= cap * 0.8 || endgameRet || bootstrapRet) && !inDz(f0)) {
        const b = toDz(pf);
        if (b >= 0 && move(f0, pf.first![b])) continue;
        queueRetry(f0, pCost, (rf) => toDz(rf));
        continue;
      }

      const localThreatDmg = threatAt[fi] + (preyTurretZone[fi] ? cfg.turret_damage : 0);
      if (
        (localThreatDmg > 0 && f0.hp < f0.maxHp * 0.34 && f0.hp <= localThreatDmg * 1.6 && manhattan(f0.x, f0.y, vx, vy) > 5) ||
        (preyTurretZone[fi] && f0.hp <= cfg.turret_damage * 2 + 10)
      ) {
        const b = toDz(pf);
        if (b >= 0 && move(f0, pf.first![b])) continue;
      }

      let bestCoin = -1;
      let bestCoinDist = 7;
      if (f0.cargo < cap - 10) {
        for (const coinIdx of coinCells) {
          if (coinClaim.has(coinIdx) || this.coins[coinIdx] < 10) continue;
          const d = pf.dist[coinIdx];
          if (d < bestCoinDist && pf.first![coinIdx] >= 0) {
            bestCoinDist = d;
            bestCoin = coinIdx;
          }
        }
      }
      if (bestCoin >= 0) {
        coinClaim.add(bestCoin);
        if (move(f0, pf.first![bestCoin])) continue;
      }

      if (threatNearVault.length > 0 && assignedDefenders < defendersNeeded) {
        let nearInv: Rover | null = null;
        let nd = INF;
        for (const e of threatNearVault) {
          const d = pf.dist[this.idx(e.x, e.y)] < INF ? pf.dist[this.idx(e.x, e.y)] : manhattan(f0.x, f0.y, e.x, e.y) + 20;
          if (d < nd) {
            nd = d;
            nearInv = e;
          }
        }
        if (nearInv) {
          let dest = -1;
          let bd = INF;
          for (let d = 0; d < 4; d++) {
            const nx = nearInv.x + DX[d];
            const ny = nearInv.y + DY[d];
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const ci = this.idx(nx, ny);
            if (pf.dist[ci] < bd && (pf.first![ci] >= 0 || ci === fi)) {
              bd = pf.dist[ci];
              dest = ci;
            }
          }
          if (dest >= 0 && dest !== fi && pf.first![dest] >= 0) {
            assignedDefenders++;
            if (move(f0, pf.first![dest])) continue;
          }
        }
      }

      let bestTarget: Rover | null = null;
      let bestTargetScore = -INF;
      let bestAttackCell = -1;

      for (const e of en) {
        const ei = this.idx(e.x, e.y);
        if (!canSiege && preyTurretZone[ei]) continue;
        if (inOtherTurret[ei]) continue;

        let nearestStep = INF;
        let stepCell = -1;
        for (let dy = -atkRange; dy <= atkRange; dy++) {
          const ny = e.y + dy;
          if (ny < 0 || ny >= H) continue;
          for (let dx = -atkRange; dx <= atkRange; dx++) {
            const md = Math.abs(dx) + Math.abs(dy);
            if (md === 0 || md > atkRange) continue;
            const nx = e.x + dx;
            if (nx < 0 || nx >= W) continue;
            const ci = this.idx(nx, ny);
            if (pf.dist[ci] < nearestStep && (pf.first![ci] >= 0 || ci === fi)) {
              nearestStep = pf.dist[ci];
              stepCell = ci;
            }
          }
        }
        if (stepCell < 0 || nearestStep > 24) continue;

        const alliesNear = allStd.filter((a) => manhattan(a.x, a.y, e.x, e.y) <= 7).length;
        const enemiesNear = en.filter((o) => o.cls === 'STANDARD' && manhattan(o.x, o.y, e.x, e.y) <= 5).length;
        const distHomeEnemy = manhattan(e.x, e.y, vx, vy);
        const distEnemyVaultTarget = preyIdx >= 0 ? manhattan(e.x, e.y, ev[0], ev[1]) : 99;
        if (allStd.length < 5 && distHomeEnemy > 10 && distEnemyVaultTarget <= 7) continue;
        const techAdvantage = myWeaponLv > (view.players[e.owner]?.levels.WEAPON ?? 0) || myArmorLv > (view.players[e.owner]?.levels.ARMOR ?? 0);
        const favorableOdds =
          (e.cls !== 'STANDARD' && (allStd.length >= 4 || distHomeEnemy <= 12)) ||
          distHomeEnemy <= 10 ||
          (allStd.length >= 4 && alliesNear >= enemiesNear) ||
          (techAdvantage && alliesNear + 1 >= enemiesNear);
        if (!favorableOdds) continue;

        const targetVal =
          120 +
          (e.cls === 'MINER' ? 95 : e.cls === 'CARRIER' ? 65 : 25) +
          e.cargo * 2.5 +
          Math.max(0, e.maxHp - e.hp) * 1.2 +
          (distHomeEnemy <= 12 ? 90 : 0) -
          nearestStep * 7;

        if (targetVal > bestTargetScore) {
          bestTargetScore = targetVal;
          bestTarget = e;
          bestAttackCell = stepCell;
        }
      }

      if (bestTarget && bestAttackCell >= 0) {
        if (bestAttackCell === fi) {
          stay(f0);
          continue;
        }
        if (move(f0, pf.first![bestAttackCell])) continue;
      }

      const closeStdFoes = en.filter((e) => e.cls === 'STANDARD' && manhattan(f0.x, f0.y, e.x, e.y) <= 5).length;
      const closeStdFriends = allStd.filter((a) => manhattan(f0.x, f0.y, a.x, a.y) <= 5).length;
      if (closeStdFoes > closeStdFriends && manhattan(f0.x, f0.y, vx, vy) > 4) {
        const b = toDz(pf);
        if (b >= 0 && move(f0, pf.first![b])) continue;
      }

      if (f0.id === raiderId && !blocked[evIdx] && pf.dist[evIdx] < INF && pf.first![evIdx] >= 0) {
        if (move(f0, pf.first![evIdx])) continue;
      }

      if (siegeReady && preyIdx >= 0) {
        let bestSiege = -1;
        let bd = INF;
        for (let dy = -3; dy <= 3; dy++) {
          const ny = ev[1] + dy;
          if (ny < 0 || ny >= H) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const nx = ev[0] + dx;
            const md = Math.abs(dx) + Math.abs(dy);
            if (nx < 0 || nx >= W || (md !== 3 && !(md === 2 && !canSiege))) continue;
            const ci = this.idx(nx, ny);
            if (!blocked[ci] && !huntReserved.has(ci) && pf.dist[ci] < bd && pf.first![ci] >= 0) {
              bd = pf.dist[ci];
              bestSiege = ci;
            }
          }
        }
        if (bestSiege >= 0) {
          huntReserved.add(bestSiege);
          if (move(f0, pf.first![bestSiege])) continue;
        }
      }

      if (
        this.enemySightings.size > 0 &&
        (allStd.length >= 6 || (allStd.length >= 4 && enemyGreedyEco && T >= 50))
      ) {
        let bestSight = -1;
        let bestSightSc = -INF;
        for (const s of this.enemySightings.values()) {
          let px = s.x;
          let py = s.y;
          for (let k = 0; k < 2; k++) {
            const nx = px + s.dx;
            const ny = py + s.dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) break;
            const ni = this.idx(nx, ny);
            if (this.rock[ni] || this.haz[ni] || inTurret[ni]) break;
            px = nx;
            py = ny;
          }
          const si = this.idx(px, py);
          if (pf.dist[si] >= INF || pf.first![si] < 0) continue;
          const sc = (s.cls === 'MINER' ? 90 : s.cls === 'CARRIER' ? 60 : 30) + s.cargo - pf.dist[si] * 4 - (T - s.turnSeen) * 6;
          if (sc > bestSightSc) {
            bestSightSc = sc;
            bestSight = si;
          }
        }
        if (bestSight >= 0 && bestSightSc > 0) {
          if (move(f0, pf.first![bestSight])) continue;
        }
      }

      if (rate > 0 && this.ore[fi] > 0 && f0.cargo < cap) {
        acts.set(f0.id, { kind: 'X' });
        stay(f0);
        continue;
      }

      let bestOre = -1;
      let bestOreSc = 0;
      const room = cap - f0.cargo;
      if (room > 0) {
        for (const oi of oreCells) {
          if (oi === fi || blocked[oi] || pf.dist[oi] >= INF || pf.first![oi] < 0) continue;
          if (tgtTaken.has(oi)) continue;
          const ox = oi % W;
          const oy = (oi / W) | 0;
          const hd = home[oi] >= INF ? 60 : home[oi] * 0.25;
          let sc = Math.min(room, this.ore[oi]) / (pf.dist[oi] + hd + 2);
          if (preyIdx >= 0 && manhattan(ox, oy, ev[0], ev[1]) < manhattan(ox, oy, vx, vy) - 2) sc *= 0.55;
          if (sc > bestOreSc) {
            bestOreSc = sc;
            bestOre = oi;
          }
        }
      }
      if (bestOre >= 0) {
        tgtTaken.add(bestOre);
        if (move(f0, pf.first![bestOre])) continue;
        const goalO = bestOre;
        queueRetry(f0, pCost, (rf) => (rf.dist[goalO] < INF && rf.first![goalO] >= 0 ? goalO : -1));
      } else if (this.rallyCell >= 0 && this.rallyCell !== fi && pf.dist[this.rallyCell] < INF && pf.first![this.rallyCell] >= 0) {
        if (move(f0, pf.first![this.rallyCell])) continue;
      }
      if (!retryGoals.has(f0.id)) stay(f0);
    }

    // 13. Pass 2 Deadlock & Step-Aside Corridor Rescue
    if (retryGoals.size > 0 && !pastBudget()) {
      for (const r of my) {
        if (acted.has(r.id) || r.stuck) continue;
        const rq = retryGoals.get(r.id);
        if (!rq) continue;
        const ri = this.idx(r.x, r.y);
        const rf = softField(ri, rq.cost, 100, true);
        const goal = rq.pick(rf);
        if (goal >= 0 && rf.first![goal] >= 0 && move(r, rf.first![goal])) {
          retryGoals.delete(r.id);
        } else {
          stay(r);
        }
      }
      if (retryGoals.size > 0) {
        for (const r of my) {
          const rq = retryGoals.get(r.id);
          if (!rq || r.stuck) continue;
          const curAct = acts.get(r.id);
          if (curAct) continue;
          const ri = this.idx(r.x, r.y);
          const unblk = this.field([ri], rq.cost, enemyBlocked, true, 80, true);
          const goal = rq.pick(unblk);
          const wantDir = goal >= 0 ? unblk.first![goal] : -1;
          if (wantDir < 0) continue;
          const nx = r.x + DX[wantDir];
          const ny = r.y + DY[wantDir];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = this.idx(nx, ny);
          const blocker = my.find((b) => (plannedPos.get(b.id) ?? this.idx(b.x, b.y)) === ni);
          if (!blocker || blocker.stuck || blocker.x !== nx || blocker.y !== ny) continue;
          const bAct = acts.get(blocker.id);
          if (bAct && (bAct.kind === 'M' || bAct.kind === 'A' || bAct.kind === 'T' || bAct.kind === 'R')) continue;
          let freeDir = -1;
          for (let d = 0; d < 4; d++) {
            const bx = blocker.x + DX[d];
            const by = blocker.y + DY[d];
            if (bx < 0 || by < 0 || bx >= W || by >= H) continue;
            const bi = this.idx(bx, by);
            if (rq.cost[bi] > 0 && !blocked[bi] && this.portPartner[bi] < 0) {
              freeDir = d;
              break;
            }
          }
          if (freeDir >= 0) {
            acts.delete(blocker.id);
            acted.delete(blocker.id);
            stayedAt[ni] = 0;
            if (move(blocker, freeDir)) {
              acted.delete(r.id);
              stayedAt[ri] = 0;
              move(r, wantDir);
            } else {
              stay(blocker);
            }
          }
        }
      }
    }

    const activeIds = new Set(my.map((r) => r.id));
    for (const id of this.targets.keys()) {
      if (!activeIds.has(id)) this.targets.delete(id);
    }

    const vaultOccNow =
      en.some((e) => e.x === vx && e.y === vy) ||
      my.some((r) => r.x === vx && r.y === vy && (!acted.has(r.id) || (plannedPos.get(r.id) ?? vi) === vi));

    return {
      acts,
      spawn: planSpawn && !vaultOccNow ? chosenSpawn : null,
      upgrade: chosenUpgrade,
    };
  }
}
