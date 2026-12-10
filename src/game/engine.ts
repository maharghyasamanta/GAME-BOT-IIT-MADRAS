import { DX, generateMap, getOrbit } from './mapGen';
import { DY } from './mapGen';
import {
  BotProfileId,
  GameConfig,
  GeneratedMap,
  MatchReplay,
  PlayerStats,
  ROVER_CLASSES,
  Rover,
  RoverAction,
  RoverClass,
  TurnDecisions,
  TurnEvent,
  TurnSnapshot,
  UPGRADE_NAMES,
  UpgradeType,
} from './types';

export interface ClassStatBlock {
  cost: number;
  hp: number;
  cargo: number;
  mine: number;
  attack: number;
  vision: number;
  sense: number;
}

export interface BotPerception {
  me: number;
  playersCount: number;
  width: number;
  height: number;
  maxTurns: number;
  turn: number;
  config: GameConfig;
  vaults: Array<[number, number]>;
  players: Array<{
    bank: number;
    alive: boolean;
    levels: Record<UpgradeType, number>;
  }>;
  myRovers: Rover[];
  enemies: Rover[];
  visibleMask: Uint8Array;
  sensedMask: Uint8Array;
  revealedHazards: Uint8Array;
  portalKnown: Uint8Array;
  rock: Uint8Array;
  hazard: Uint8Array;
  oil: Uint8Array;
  ore: Int32Array;
  coins: Int32Array;
  portalAt: Int32Array;
  portals: Array<[number, number]>;
}

export interface BotController {
  id: BotProfileId;
  name: string;
  decide(view: BotPerception): TurnDecisions;
}

export function getClassStats(cfg: GameConfig, cls: RoverClass): ClassStatBlock {
  switch (cls) {
    case 'MINER':
      return {
        cost: cfg.miner_cost,
        hp: cfg.miner_hp,
        cargo: cfg.miner_cargo,
        mine: cfg.miner_mine,
        attack: cfg.miner_attack,
        vision: cfg.miner_vision,
        sense: cfg.miner_sense,
      };
    case 'CARRIER':
      return {
        cost: cfg.carrier_cost,
        hp: cfg.carrier_hp,
        cargo: cfg.carrier_cargo,
        mine: cfg.carrier_mine,
        attack: cfg.carrier_attack,
        vision: cfg.carrier_vision,
        sense: cfg.carrier_sense,
      };
    case 'SCOUT':
      return {
        cost: cfg.scout_cost,
        hp: cfg.scout_hp,
        cargo: cfg.scout_cargo,
        mine: cfg.scout_mine,
        attack: cfg.scout_attack,
        vision: cfg.scout_vision,
        sense: cfg.scout_sense,
      };
    default:
      return {
        cost: cfg.spawn_cost,
        hp: 100,
        cargo: 100,
        mine: 100,
        attack: 100,
        vision: 0,
        sense: 0,
      };
  }
}

export function getUpgradeCost(cfg: GameConfig, nextLevel: number): number {
  if (nextLevel === 1) return cfg.up_cost_1;
  if (nextLevel === 2) return cfg.up_cost_2;
  if (nextLevel === 3) return cfg.up_cost_3;
  return cfg.up_cost_3 * (1 << (nextLevel - 3));
}

export function inRadius(dx: number, dy: number, r: number): boolean {
  return dx * dx + dy * dy <= r * r + r;
}

export function manhattan(x1: number, y1: number, x2: number, y2: number): number {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

const START_OFFSETS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
  [-1, 0],
  [0, -1],
];

export class GameEngine {
  readonly cfg: GameConfig;
  readonly P: number;
  readonly W: number;
  readonly H: number;
  readonly seed: number;
  readonly map: GeneratedMap;

  rock: Uint8Array;
  hazard: Uint8Array;
  oil: Uint8Array;
  ore: Int32Array;
  coins: Int32Array;
  portalAt: Int32Array;
  portals: Array<[number, number]>;
  sites: Array<[number, number]>;

  rovers: Rover[] = [];
  players: Array<PlayerStats & { revealed: Uint8Array; portalKnown: Uint8Array }> = [];
  nextId = 0;
  turn = 0;
  events: TurnEvent[] = [];

  constructor(
    cfg: GameConfig,
    playersCount: number,
    seed: number,
    playerSpecs: Array<{ name: string; botId: BotProfileId }>
  ) {
    this.cfg = cfg;
    this.P = playersCount;
    this.W = cfg.width;
    this.H = cfg.height;
    this.seed = seed;
    this.map = generateMap(cfg, playersCount, seed);

    this.rock = new Uint8Array(this.map.rock);
    this.hazard = new Uint8Array(this.map.hazard);
    this.oil = new Uint8Array(this.map.oil);
    this.ore = new Int32Array(this.map.ore);
    this.coins = new Int32Array(this.W * this.H);
    this.portalAt = new Int32Array(this.map.portalAt);
    this.portals = this.map.portals.map(([a, b]) => [a, b]);
    this.sites = this.map.sites.map(([x, y]) => [x, y]);

    for (let p = 0; p < this.P; p++) {
      this.players.push({
        index: p,
        name: playerSpecs[p]?.name ?? `Player ${p}`,
        botId: playerSpecs[p]?.botId ?? 'conquest_heuristic',
        bank: cfg.start_bank,
        levels: { CARGO: 0, DRILL: 0, ARMOR: 0, WEAPON: 0, SENSOR: 0 },
        eliminated: false,
        elimTurn: -1,
        mined: 0,
        deposited: 0,
        raided: 0,
        raidedFrom: 0,
        picked: 0,
        transferred: 0,
        kills: 0,
        lost: 0,
        spawned: 0,
        scans: 0,
        revealed: new Uint8Array(this.W * this.H),
        portalKnown: new Uint8Array(this.portals.length),
      });
    }

    const sym = cfg.symmetry ?? 'rotational';
    const [v0x, v0y] = this.sites[0];
    const occupied = new Set<number>();
    const findOpenNearSite = (sx: number, sy: number): [number, number] => {
      for (const [dx, dy] of START_OFFSETS) {
        const tx = sx + dx;
        const ty = sy + dy;
        if (this.inb(tx, ty) && !this.rock[this.idx(tx, ty)] && !occupied.has(this.idx(tx, ty))) {
          return [tx, ty];
        }
      }
      return [sx, sy];
    };

    for (let p = 0; p < this.P; p++) {
      const [spx, spy] = this.sites[p] ?? this.sites[0];
      for (let k = 0; k < cfg.start_rovers; k++) {
        const [ox, oy] = START_OFFSETS[k % START_OFFSETS.length];
        let x: number;
        let y: number;
        if (sym === 'asymmetric') {
          [x, y] = findOpenNearSite(spx, spy);
        } else {
          const orb = getOrbit(v0x + ox, v0y + oy, this.W, this.H, this.P, sym);
          const orbIdx = this.P === 2 && sym === 'quad' && p === 1 ? 2 : p;
          const pt = orb[orbIdx];
          if (pt && this.inb(pt[0], pt[1]) && !this.rock[this.idx(pt[0], pt[1])] && !occupied.has(this.idx(pt[0], pt[1]))) {
            [x, y] = pt;
          } else {
            [x, y] = findOpenNearSite(spx, spy);
          }
        }
        occupied.add(this.idx(x, y));
        this.rovers.push({
          id: this.nextId++,
          owner: p,
          x,
          y,
          hp: this.maxHp(p, 'STANDARD'),
          maxHp: this.maxHp(p, 'STANDARD'),
          cargo: 0,
          maxCargo: this.cargoCap(p, 'STANDARD'),
          cls: 'STANDARD',
          stuck: false,
        });
      }
    }
  }

  idx(x: number, y: number): number {
    return y * this.W + x;
  }

  inb(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.W && y < this.H;
  }

  maxHp(p: number, c: RoverClass): number {
    return Math.max(
      1,
      Math.trunc(((this.cfg.base_hp + this.cfg.up_hp * this.players[p].levels.ARMOR) * getClassStats(this.cfg, c).hp) / 100)
    );
  }

  cargoCap(p: number, c: RoverClass): number {
    return Math.trunc(
      ((this.cfg.base_cargo + this.cfg.up_cargo * this.players[p].levels.CARGO) * getClassStats(this.cfg, c).cargo) / 100
    );
  }

  mineRate(p: number, c: RoverClass): number {
    return Math.trunc(
      ((this.cfg.base_mine + this.cfg.up_mine * this.players[p].levels.DRILL) * getClassStats(this.cfg, c).mine) / 100
    );
  }

  attackDmg(p: number, c: RoverClass): number {
    return Math.trunc(
      ((this.cfg.base_attack + this.cfg.up_attack * this.players[p].levels.WEAPON) * getClassStats(this.cfg, c).attack) / 100
    );
  }

  vision(p: number, c: RoverClass): number {
    return this.cfg.base_vision + this.cfg.up_vision * this.players[p].levels.SENSOR + getClassStats(this.cfg, c).vision;
  }

  sense(p: number, c: RoverClass): number {
    return this.cfg.base_sense + this.cfg.up_sense * this.players[p].levels.SENSOR + getClassStats(this.cfg, c).sense;
  }

  roverCount(p: number): number {
    let n = 0;
    for (const r of this.rovers) if (r.owner === p) n++;
    return n;
  }

  alivePlayers(): number {
    let n = 0;
    for (const p of this.players) if (!p.eliminated) n++;
    return n;
  }

  minSpawnCost(): number {
    let m = Infinity;
    for (const c of ROVER_CLASSES) {
      m = Math.min(m, getClassStats(this.cfg, c).cost);
    }
    return m;
  }

  discMask(p: number, useSense: boolean): Uint8Array {
    const mask = new Uint8Array(this.W * this.H);
    const mark = (x0: number, y0: number, r: number) => {
      for (let dy = -r; dy <= r; dy++) {
        const ny = y0 + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -r; dx <= r; dx++) {
          const nx = x0 + dx;
          if (nx >= 0 && nx < this.W && inRadius(dx, dy, r)) {
            mask[this.idx(nx, ny)] = 1;
          }
        }
      }
    };
    const [sx, sy] = this.sites[p];
    mark(sx, sy, useSense ? this.sense(p, 'STANDARD') : this.vision(p, 'STANDARD'));
    for (const r of this.rovers) {
      if (r.owner === p) {
        mark(r.x, r.y, useSense ? this.sense(p, r.cls) : this.vision(p, r.cls));
      }
    }
    return mask;
  }

  perception(p: number): BotPerception {
    const vis = this.discMask(p, false);
    const sen = this.discMask(p, true);
    const myRovers: Rover[] = [];
    const enemies: Rover[] = [];
    for (const r of this.rovers) {
      const copy = { ...r };
      if (r.owner === p) myRovers.push(copy);
      else if (vis[this.idx(r.x, r.y)]) enemies.push(copy);
    }
    return {
      me: p,
      playersCount: this.P,
      width: this.W,
      height: this.H,
      maxTurns: this.cfg.max_turns,
      turn: this.turn,
      config: this.cfg,
      vaults: this.sites,
      players: this.players.map((pl) => ({
        bank: pl.bank,
        alive: !pl.eliminated,
        levels: { ...pl.levels },
      })),
      myRovers,
      enemies,
      visibleMask: vis,
      sensedMask: sen,
      revealedHazards: this.players[p].revealed,
      portalKnown: this.players[p].portalKnown,
      rock: this.rock,
      hazard: this.hazard,
      oil: this.oil,
      ore: this.ore,
      coins: this.coins,
      portalAt: this.portalAt,
      portals: this.portals,
    };
  }

  private killDead(cause: string): void {
    const keep: Rover[] = [];
    for (const r of this.rovers) {
      if (r.hp > 0) {
        keep.push(r);
        continue;
      }
      const salvage = Math.trunc((getClassStats(this.cfg, r.cls).cost * this.cfg.salvage_pct) / 100);
      this.coins[this.idx(r.x, r.y)] += r.cargo + salvage;
      this.players[r.owner].lost++;
      this.events.push({ type: 'die', roverId: r.id, cause });
    }
    this.rovers = keep;
  }

  private partner(cell: number): number {
    const [a, b] = this.portals[this.portalAt[cell]];
    return cell === a ? b : a;
  }

  step(inputs: TurnDecisions[]): void {
    this.events = [];

    // 1. Upgrades
    for (let p = 0; p < this.P; p++) {
      if (this.players[p].eliminated) continue;
      const u = inputs[p]?.upgrade;
      if (!u) continue;
      const lv = this.players[p].levels[u];
      if (lv >= this.cfg.max_level) continue;
      const cost = getUpgradeCost(this.cfg, lv + 1);
      if (this.players[p].bank < cost) continue;
      this.players[p].bank -= cost;
      this.players[p].levels[u] = lv + 1;
      for (const r of this.rovers) {
        if (r.owner === p) {
          r.maxHp = this.maxHp(p, r.cls);
          r.maxCargo = this.cargoCap(p, r.cls);
          if (u === 'ARMOR') {
            r.hp += Math.trunc((this.cfg.up_hp * getClassStats(this.cfg, r.cls).hp) / 100);
          }
        }
      }
      this.events.push({ type: 'up', player: p, upgrade: u, level: lv + 1 });
    }

    const actOf = (r: Rover): RoverAction | undefined => inputs[r.owner]?.acts.get(r.id);

    // 2. Simultaneous attacks
    {
      const byId = new Map<number, number>();
      this.rovers.forEach((r, i) => byId.set(r.id, i));
      const dmg = new Int32Array(this.rovers.length);
      const hitters: number[][] = this.rovers.map(() => []);

      for (const r of this.rovers) {
        const a = actOf(r);
        if (!a || a.kind !== 'A' || a.target === undefined) continue;
        const ti = byId.get(a.target);
        if (ti === undefined) continue;
        const t = this.rovers[ti];
        if (t.owner === r.owner) continue;
        if (manhattan(r.x, r.y, t.x, t.y) > this.cfg.attack_range) continue;
        dmg[ti] += this.attackDmg(r.owner, r.cls);
        hitters[ti].push(r.owner);
        this.events.push({ type: 'atk', roverId: r.id, targetId: t.id, owner: r.owner });
      }

      for (let i = 0; i < this.rovers.length; i++) {
        const wasAlive = this.rovers[i].hp > 0;
        this.rovers[i].hp -= dmg[i];
        if (wasAlive && this.rovers[i].hp <= 0 && hitters[i].length > 0) {
          const uniq = Array.from(new Set(hitters[i]));
          const bounty = Math.trunc(
            Math.trunc((getClassStats(this.cfg, this.rovers[i].cls).cost * this.cfg.bounty_pct) / 100) / uniq.length
          );
          for (const k of uniq) {
            this.players[k].kills++;
            this.players[k].bank += bounty;
          }
        }
      }
      this.killDead('combat');
    }

    // 3. Simultaneous movement
    const n = this.rovers.length;
    const tx = new Int32Array(n);
    const ty = new Int32Array(n);
    const moving = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = this.rovers[i];
      tx[i] = r.x;
      ty[i] = r.y;
      const wasStuck = r.stuck;
      r.stuck = false;
      const a = actOf(r);
      if (!a || a.kind !== 'M' || a.dir === undefined || a.dir < 0 || a.dir > 3 || wasStuck) continue;
      const nx = r.x + DX[a.dir];
      const ny = r.y + DY[a.dir];
      if (!this.inb(nx, ny) || this.rock[this.idx(nx, ny)]) continue;
      tx[i] = nx;
      ty[i] = ny;
      moving[i] = 1;
    }

    const startOcc = new Int32Array(this.W * this.H).fill(-1);
    for (let i = 0; i < n; i++) startOcc[this.idx(this.rovers[i].x, this.rovers[i].y)] = i;

    for (let changed = true; changed; ) {
      changed = false;
      const claims = new Int32Array(this.W * this.H);
      for (let i = 0; i < n; i++) claims[this.idx(tx[i], ty[i])]++;
      for (let i = 0; i < n; i++) {
        if (!moving[i]) continue;
        const targetCell = this.idx(tx[i], ty[i]);
        let bounce = claims[targetCell] > 1;
        const j = startOcc[targetCell];
        if (!bounce && j >= 0 && j !== i && moving[j] && tx[j] === this.rovers[i].x && ty[j] === this.rovers[i].y) {
          bounce = true;
        }
        if (bounce) {
          tx[i] = this.rovers[i].x;
          ty[i] = this.rovers[i].y;
          moving[i] = 0;
          changed = true;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      this.rovers[i].x = tx[i];
      this.rovers[i].y = ty[i];
    }

    // 3b. Portals
    {
      const occ = new Uint8Array(this.W * this.H);
      for (const r of this.rovers) occ[this.idx(r.x, r.y)] = 1;
      for (let i = 0; i < n; i++) {
        const r = this.rovers[i];
        const c = this.idx(r.x, r.y);
        if (!moving[i] || this.portalAt[c] < 0) continue;
        const d = this.partner(c);
        if (occ[d]) continue;
        occ[c] = 0;
        occ[d] = 1;
        r.x = d % this.W;
        r.y = Math.trunc(d / this.W);
        this.players[r.owner].portalKnown[this.portalAt[c]] = 1;
        this.events.push({ type: 'warp', roverId: r.id, from: c, to: d });
      }
    }

    // 3c. Oil
    for (let i = 0; i < n; i++) {
      if (moving[i] && this.oil[this.idx(this.rovers[i].x, this.rovers[i].y)]) {
        this.rovers[i].stuck = true;
      }
    }

    // 4. Concealed mines
    for (let i = 0; i < n; i++) {
      if (!moving[i]) continue;
      const r = this.rovers[i];
      const c = this.idx(r.x, r.y);
      if (!this.hazard[c]) continue;
      r.hp -= this.cfg.hazard_damage;
      this.hazard[c] = 0;
      this.events.push({ type: 'haz', roverId: r.id, x: r.x, y: r.y });
    }
    this.killDead('hazard');

    // 5. Pick up coins
    for (const r of this.rovers) {
      const c = this.idx(r.x, r.y);
      const room = this.cargoCap(r.owner, r.cls) - r.cargo;
      const g = Math.min(this.coins[c], room);
      if (g <= 0) continue;
      this.coins[c] -= g;
      r.cargo += g;
      this.players[r.owner].picked += g;
      this.events.push({ type: 'pick', roverId: r.id, amount: g });
    }

    // 6. Mining and scans
    for (const r of this.rovers) {
      const a = actOf(r);
      if (!a) continue;
      if (a.kind === 'X') {
        const c = this.idx(r.x, r.y);
        const room = this.cargoCap(r.owner, r.cls) - r.cargo;
        const rate = this.mineRate(r.owner, r.cls);
        const g = Math.min(rate, this.ore[c], room);
        if (rate <= 0 || g <= 0) continue;
        r.cargo += g;
        this.ore[c] -= g;
        this.players[r.owner].mined += g;
      } else if (a.kind === 'R') {
        const pl = this.players[r.owner];
        if (pl.bank < this.cfg.scan_cost) continue;
        pl.bank -= this.cfg.scan_cost;
        pl.scans++;
        const sr = this.cfg.scan_radius;
        for (let dy = -sr; dy <= sr; dy++) {
          const ny = r.y + dy;
          if (ny < 0 || ny >= this.H) continue;
          for (let dx = -sr; dx <= sr; dx++) {
            const nx = r.x + dx;
            if (nx >= 0 && nx < this.W && inRadius(dx, dy, sr)) {
              const ci = this.idx(nx, ny);
              if (this.hazard[ci]) pl.revealed[ci] = 1;
            }
          }
        }
        this.events.push({ type: 'scan', roverId: r.id, player: r.owner });
      }
    }

    // 7. Transfers (increasing giver id)
    {
      const byId = new Map<number, Rover>();
      for (const r of this.rovers) byId.set(r.id, r);
      const givers = this.rovers
        .filter((r) => actOf(r)?.kind === 'T')
        .sort((a, b) => a.id - b.id);
      for (const r of givers) {
        const a = actOf(r)!;
        if (a.target === undefined || a.target === r.id) continue;
        const t = byId.get(a.target);
        if (!t || t.owner !== r.owner) continue;
        if (manhattan(r.x, r.y, t.x, t.y) > this.cfg.transfer_range) continue;
        const want =
          a.amount === undefined || !Number.isFinite(a.amount) || a.amount < 0
            ? r.cargo
            : Math.min(Math.trunc(a.amount), r.cargo);
        const g = Math.min(want, this.cargoCap(t.owner, t.cls) - t.cargo);
        if (g <= 0) continue;
        r.cargo -= g;
        t.cargo += g;
        this.players[r.owner].transferred += g;
        this.events.push({ type: 'xfer', roverId: r.id, targetId: t.id, amount: g });
      }
    }

    // 8. Vault turrets
    for (let q = 0; q < this.P; q++) {
      if (this.players[q].eliminated) continue;
      const [vx, vy] = this.sites[q];
      for (const r of this.rovers) {
        if (r.owner !== q && manhattan(r.x, r.y, vx, vy) <= this.cfg.turret_range) {
          r.hp -= this.cfg.turret_damage;
          this.events.push({ type: 'turret', vaultOwner: q, roverId: r.id });
        }
      }
    }
    this.killDead('turret');

    // 9. Deposits, then raids
    for (const r of this.rovers) {
      const [vx, vy] = this.sites[r.owner];
      if (r.cargo > 0 && manhattan(r.x, r.y, vx, vy) <= this.cfg.deposit_range) {
        this.players[r.owner].bank += r.cargo;
        this.players[r.owner].deposited += r.cargo;
        this.events.push({ type: 'dep', roverId: r.id, owner: r.owner, amount: r.cargo });
        r.cargo = 0;
      }
    }

    for (const r of this.rovers) {
      for (let q = 0; q < this.P; q++) {
        if (q === r.owner) continue;
        const [vx, vy] = this.sites[q];
        if (r.x !== vx || r.y !== vy) continue;
        const take = Math.min(this.cfg.raid_rate, this.players[q].bank, this.cargoCap(r.owner, r.cls) - r.cargo);
        if (take <= 0) continue;
        this.players[q].bank -= take;
        this.players[q].raidedFrom += take;
        r.cargo += take;
        this.players[r.owner].raided += take;
        this.events.push({ type: 'raid', roverId: r.id, fromPlayer: q, amount: take });
      }
    }

    // 10. Spawns
    for (let p = 0; p < this.P; p++) {
      if (this.players[p].eliminated) continue;
      const c = inputs[p]?.spawn;
      if (!c) continue;
      const [vx, vy] = this.sites[p];
      const occupied = this.rovers.some((r) => r.x === vx && r.y === vy);
      if (occupied) continue;
      if (this.roverCount(p) >= this.cfg.max_rovers) continue;
      const cost = getClassStats(this.cfg, c).cost;
      if (this.players[p].bank < cost) continue;
      this.players[p].bank -= cost;
      this.players[p].spawned++;
      const newRover: Rover = {
        id: this.nextId++,
        owner: p,
        x: vx,
        y: vy,
        hp: this.maxHp(p, c),
        maxHp: this.maxHp(p, c),
        cargo: 0,
        maxCargo: this.cargoCap(p, c),
        cls: c,
        stuck: false,
      };
      this.rovers.push(newRover);
      this.events.push({ type: 'spawn', roverId: newRover.id, owner: p, cls: c });
    }

    // 11. Wiped out check
    if (this.P >= 2) {
      const minCost = this.minSpawnCost();
      for (let p = 0; p < this.P; p++) {
        if (!this.players[p].eliminated && this.roverCount(p) === 0 && this.players[p].bank < minCost) {
          this.players[p].eliminated = true;
          this.players[p].elimTurn = this.turn;
          this.events.push({ type: 'elim', player: p, reason: 'wiped out' });
        }
      }
    }
  }

  snapshot(): TurnSnapshot {
    const visibleMasks: Uint8Array[] = [];
    const sensedMasks: Uint8Array[] = [];
    const revealedMasks: Uint8Array[] = [];
    for (let p = 0; p < this.P; p++) {
      visibleMasks.push(this.discMask(p, false));
      sensedMasks.push(this.discMask(p, true));
      revealedMasks.push(new Uint8Array(this.players[p].revealed));
    }
    return {
      turn: this.turn,
      rovers: this.rovers.map((r) => ({ ...r })),
      ore: new Int32Array(this.ore),
      coins: new Int32Array(this.coins),
      hazard: new Uint8Array(this.hazard),
      players: this.players.map((pl, idx) => {
        let roverCount = 0;
        let cargoHeld = 0;
        for (const r of this.rovers) {
          if (r.owner === idx) {
            roverCount++;
            cargoHeld += r.cargo;
          }
        }
        return {
          bank: pl.bank,
          alive: !pl.eliminated,
          levels: { ...pl.levels },
          roverCount,
          cargoHeld,
          mined: pl.mined,
          deposited: pl.deposited,
          kills: pl.kills,
          lost: pl.lost,
        };
      }),
      events: [...this.events],
      visibleMasks,
      sensedMasks,
      revealedMasks,
    };
  }

  ranks(): number[] {
    const rk = new Array(this.P).fill(1);
    const key = (p: number): [number, number, number, number, number] => [
      this.players[p].eliminated ? 0 : 1,
      this.players[p].eliminated ? this.players[p].elimTurn : Number.MAX_SAFE_INTEGER,
      this.players[p].bank,
      this.players[p].deposited,
      this.roverCount(p),
    ];
    for (let p = 0; p < this.P; p++) {
      const kp = key(p);
      for (let q = 0; q < this.P; q++) {
        const kq = key(q);
        for (let k = 0; k < kp.length; k++) {
          if (kq[k] > kp[k]) {
            rk[p]++;
            break;
          }
          if (kq[k] < kp[k]) break;
        }
      }
    }
    return rk;
  }
}

export class MatchSession {
  readonly mapId: string;
  readonly cfg: GameConfig;
  readonly seed: number;
  readonly bots: BotController[];
  readonly engine: GameEngine;
  readonly turns: TurnSnapshot[];
  readonly recordSnapshots: boolean;
  private startTime: number;

  constructor(
    mapId: string,
    cfg: GameConfig,
    seed: number,
    bots: BotController[],
    options?: { recordSnapshots?: boolean }
  ) {
    this.mapId = mapId;
    this.cfg = cfg;
    this.seed = seed;
    this.bots = bots;
    this.recordSnapshots = options?.recordSnapshots ?? true;
    this.startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.engine = new GameEngine(
      cfg,
      bots.length,
      seed,
      bots.map((b, i) => ({ name: `${b.name} (P${i})`, botId: b.id }))
    );
    this.turns = this.recordSnapshots ? [this.engine.snapshot()] : [];
  }

  get isFinished(): boolean {
    return (
      this.engine.turn >= this.cfg.max_turns ||
      (this.bots.length >= 2 && this.engine.alivePlayers() <= 1)
    );
  }

  advance(maxSteps: number): boolean {
    let steps = 0;
    while (!this.isFinished && steps < maxSteps) {
      this.engine.turn++;
      const inputs: TurnDecisions[] = [];
      for (let p = 0; p < this.bots.length; p++) {
        if (this.engine.players[p].eliminated) {
          inputs.push({ acts: new Map(), spawn: null, upgrade: null });
        } else {
          try {
            inputs.push(this.bots[p].decide(this.engine.perception(p)));
          } catch (err) {
            console.error(`[turn ${this.engine.turn}] bot P${p} (${this.bots[p].name}) threw:`, err);
            inputs.push({ acts: new Map(), spawn: null, upgrade: null });
          }
        }
      }
      this.engine.step(inputs);
      if (this.recordSnapshots) {
        this.turns.push(this.engine.snapshot());
      }
      steps++;
    }
    return this.isFinished;
  }

  advanceWithBudget(maxSteps: number, budgetMs: number): boolean {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let steps = 0;
    while (!this.isFinished && steps < maxSteps) {
      this.advance(1);
      steps++;
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      if (elapsed >= budgetMs) break;
    }
    return this.isFinished;
  }

  toReplay(): MatchReplay {
    const P = this.bots.length;
    const rk = this.engine.ranks();
    let winner = -1;
    let firsts = 0;
    for (let p = 0; p < P; p++) {
      if (rk[p] === 1) {
        winner = p;
        firsts++;
      }
    }
    if (firsts !== 1 || P === 1) winner = -1;

    const finalPlayers = this.engine.players.map((pl, idx) => ({
      index: pl.index,
      name: pl.name,
      botId: pl.botId,
      bank: pl.bank,
      levels: { ...pl.levels },
      eliminated: pl.eliminated,
      elimTurn: pl.elimTurn,
      mined: pl.mined,
      deposited: pl.deposited,
      raided: pl.raided,
      raidedFrom: pl.raidedFrom,
      picked: pl.picked,
      transferred: pl.transferred,
      kills: pl.kills,
      lost: pl.lost,
      spawned: pl.spawned,
      scans: pl.scans,
      rank: rk[idx],
      roversAlive: this.engine.roverCount(idx),
    }));

    const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      mapId: this.mapId,
      seed: this.seed,
      width: this.cfg.width,
      height: this.cfg.height,
      numPlayers: P,
      config: this.cfg,
      initialMap: this.engine.map,
      turns: this.turns,
      finalPlayers,
      winner,
      durationMs: Math.max(1, Math.round(endTime - this.startTime)),
    };
  }
}

export function runMatch(
  mapId: string,
  cfg: GameConfig,
  seed: number,
  bots: BotController[]
): MatchReplay {
  const session = new MatchSession(mapId, cfg, seed, bots);
  session.advance(cfg.max_turns + 1);
  return session.toReplay();
}
