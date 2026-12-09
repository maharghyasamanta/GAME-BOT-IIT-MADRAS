import { BotController, BotPerception, getClassStats, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import {
  BotProfileId,
  Rover,
  RoverAction,
  RoverClass,
  TurnDecisions,
  UPGRADE_NAMES,
  UpgradeType,
} from '../../types';
import { INF, TileMem } from '../base';

interface GoalSpec {
  fn: (x: number, y: number) => boolean;
  avoidT?: boolean;
  fb?: boolean;
}

/**
 * UNO v3 — Zero-Bounce 2-Pass + Army-First Economy + Lethal Focus Fire
 */
export class UnoV3Bot implements BotController {
  id: BotProfileId = 'uno_v3';
  name = 'UNO v3';

  private W = 0;
  private H = 0;
  private N = 0;
  private tile: TileMem[] = [];
  private ore: Int32Array = new Int32Array(0);
  private coins: Int32Array = new Int32Array(0);
  private lastSeen: Int32Array = new Int32Array(0);
  private portPartner: Int32Array = new Int32Array(0);

  private ensureInit(view: BotPerception): void {
    if (this.N === view.width * view.height) return;
    this.W = view.width;
    this.H = view.height;
    this.N = this.W * this.H;
    this.tile = new Array<TileMem>(this.N).fill('?');
    this.ore = new Int32Array(this.N);
    this.coins = new Int32Array(this.N);
    this.lastSeen = new Int32Array(this.N).fill(-1);
    this.portPartner = new Int32Array(this.N).fill(-1);
  }

  private idx(x: number, y: number): number {
    return y * this.W + x;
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

  private bfs(
    sx: number,
    sy: number,
    goalFn: (x: number, y: number) => boolean,
    blk: Uint8Array | null,
    avoidT: boolean | undefined,
    ev: [number, number],
    turretRange: number,
    occSet: Uint8Array | null
  ): number {
    if (goalFn(sx, sy)) return -1;
    const start = this.idx(sx, sy);
    const first = new Int8Array(this.N).fill(-2);
    const q: number[] = [start];
    first[start] = -1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const x = c % this.W;
      const y = (c / this.W) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const ni = this.idx(nx, ny);
        if (this.tile[ni] === '#' || this.tile[ni] === 'H') continue;
        if (blk && blk[ni]) continue;
        if (avoidT && manhattan(nx, ny, ev[0], ev[1]) <= turretRange && !goalFn(nx, ny)) continue;
        const fd = first[c] === -1 ? d : first[c];
        let dest = ni;
        if (this.portPartner[ni] >= 0 && (!occSet || !occSet[this.portPartner[ni]])) {
          if (goalFn(nx, ny)) return fd;
          dest = this.portPartner[ni];
        }
        if (first[dest] !== -2) continue;
        first[dest] = fd;
        if (goalFn(dest % this.W, (dest / this.W) | 0)) return fd;
        q.push(dest);
      }
    }
    return -1;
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
      this.lastSeen[i] = T;
      const mi = N - 1 - i;
      if (this.lastSeen[mi] < 0) this.tile[mi] = t;
    }

    for (let k = 0; k < view.portals.length; k++) {
      if (!view.portalKnown[k]) continue;
      const [a, b] = view.portals[k];
      this.portPartner[a] = b;
      this.portPartner[b] = a;
      if (this.portPartner[N - 1 - a] < 0) {
        this.portPartner[N - 1 - a] = N - 1 - b;
        this.portPartner[N - 1 - b] = N - 1 - a;
      }
    }

    const mine: Rover[] = view.myRovers;
    const enemies: Rover[] = view.enemies;

    const maxHp = (c: RoverClass) =>
      Math.max(1, Math.trunc(((cfg.base_hp + cfg.up_hp * lvl[2]) * getClassStats(cfg, c).hp) / 100));
    const capOf = (c: RoverClass) =>
      Math.trunc(((cfg.base_cargo + cfg.up_cargo * lvl[0]) * getClassStats(cfg, c).cargo) / 100);
    const rateOf = (c: RoverClass) =>
      Math.trunc(((cfg.base_mine + cfg.up_mine * lvl[1]) * getClassStats(cfg, c).mine) / 100);
    const atkOf = (p: number, c: RoverClass) => {
      const wLv = view.players[p]?.levels.WEAPON ?? 0;
      return Math.trunc(((cfg.base_attack + cfg.up_attack * wLv) * getClassStats(cfg, c).attack) / 100);
    };

    const vx = vault[0];
    const vy = vault[1];
    const vIdx = this.idx(vx, vy);
    const distHome = new Int32Array(N).fill(999999);
    const dq: number[] = [];
    for (let d = 0; d < 4; d++) {
      const nx = vx + DX[d];
      const ny = vy + DY[d];
      if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
        const ni = this.idx(nx, ny);
        if (this.tile[ni] !== '#') {
          distHome[ni] = 0;
          dq.push(ni);
        }
      }
    }
    for (let h = 0; h < dq.length; h++) {
      const c = dq[h];
      const x = c % W;
      const y = (c / W) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = this.idx(nx, ny);
        if (this.tile[ni] === '#' || this.tile[ni] === 'H') continue;
        if (distHome[ni] > distHome[c] + 1) {
          distHome[ni] = distHome[c] + 1;
          dq.push(ni);
        }
      }
    }

    let bank = pl.bank;
    let upgradeIdx = -1;
    let spawn: RoverClass | null = null;
    let dmgD = 0;
    for (const r of mine) {
      const mhp = maxHp(r.cls);
      if ((enemies.some((e) => manhattan(r.x, r.y, e.x, e.y) <= 2) && r.hp < mhp) || r.hp <= mhp * 0.65) {
        dmgD++;
      }
    }
    if (rem > 15 && lvl[2] < cfg.max_level && bank >= getUpgradeCost(cfg, lvl[2] + 1) && dmgD >= 2 && mine.length >= 3) {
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
      for (const [u, lv, mr] of plan) {
        if (lvl[u] < lv) {
          const cost = getUpgradeCost(cfg, lvl[u] + 1);
          if (mine.length >= mr && bank >= cost) upgradeIdx = u;
          break;
        }
      }
    }

    const acts = new Map<number, RoverAction>();
    let chosenUpgrade: UpgradeType | null = null;
    if (upgradeIdx >= 0) {
      bank -= getUpgradeCost(cfg, lvl[upgradeIdx] + 1);
      chosenUpgrade = UPGRADE_NAMES[upgradeIdx];
    }

    const cntM = mine.filter((r) => r.cls === 'MINER').length;
    let totOre = 0;
    for (let i = 0; i < N; i++) totOre += this.ore[i];
    const targetR = Math.min(cfg.max_rovers, Math.max(18, Math.min(34, Math.floor(totOre / 600) + 14)));
    if (!(rem <= 15 && mine.length > 0) && mine.length < targetR) {
      const underP = enemies.some((e) => manhattan(e.x, e.y, vx, vy) <= 8) || enemies.length > mine.length;
      let cand: RoverClass = 'STANDARD';
      if (!underP && mine.length >= 6 && cntM < Math.floor(mine.length / 3) && cntM < 10 && bank >= cfg.miner_cost) {
        cand = 'MINER';
      }
      if (bank >= getClassStats(cfg, cand).cost) spawn = cand;
      else if (bank >= cfg.spawn_cost) spawn = 'STANDARD';
    }
    const planSpawn = spawn !== null && !enemies.some((e) => e.x === vx && e.y === vy);

    const eHp = enemies.map((e) => e.hp);
    const acted = new Uint8Array(mine.length);
    const moveDir = new Int8Array(mine.length).fill(-1);
    const allOcc = new Uint8Array(N);
    const myAt = new Int32Array(N).fill(-1);
    mine.forEach((r, i) => {
      allOcc[this.idx(r.x, r.y)] = 1;
      myAt[this.idx(r.x, r.y)] = i;
    });
    enemies.forEach((e) => {
      allOcc[this.idx(e.x, e.y)] = 1;
    });

    for (let i = 0; i < mine.length; i++) {
      const r = mine[i];
      const atk = atkOf(me, r.cls);
      let bestE = -1;
      let bestSc = -1e9;
      for (let j = 0; j < enemies.length; j++) {
        if (eHp[j] <= 0 || manhattan(r.x, r.y, enemies[j].x, enemies[j].y) > cfg.attack_range) continue;
        const sc =
          100 +
          (eHp[j] <= atk ? 1000 : 0) +
          enemies[j].cargo * 2.5 +
          getClassStats(cfg, enemies[j].cls).cost * 0.6 -
          eHp[j] * 2;
        if (sc > bestSc) {
          bestSc = sc;
          bestE = j;
        }
      }
      if (bestE >= 0) {
        acts.set(r.id, { kind: 'A', target: enemies[bestE].id });
        eHp[bestE] -= atk;
        acted[i] = 1;
      }
    }

    for (let i = 0; i < mine.length; i++) {
      if (acted[i] || !mine[i].stuck) continue;
      const r = mine[i];
      const pos = this.idx(r.x, r.y);
      if (rateOf(r.cls) > 0 && this.ore[pos] > 0 && r.cargo < capOf(r.cls)) {
        acts.set(r.id, { kind: 'X' });
      }
      acted[i] = 1;
    }

    const goals: Array<GoalSpec | null> = new Array(mine.length).fill(null);
    const stayPut = new Uint8Array(mine.length);
    const oreCl = new Int32Array(N);
    const coinCl = new Int32Array(N);

    for (let i = 0; i < mine.length; i++) {
      if (acted[i]) {
        stayPut[i] = 1;
        continue;
      }
      const r = mine[i];
      const pos = this.idx(r.x, r.y);
      const cap = capOf(r.cls);
      const mrate = rateOf(r.cls);

      if (r.x === vx && r.y === vy && planSpawn) {
        goals[i] = { fn: (x, y) => (x !== vx || y !== vy) && this.ore[this.idx(x, y)] > 0, avoidT: true, fb: true };
        continue;
      }
      if (r.cargo >= cap || (rem <= distHome[pos] + 4 && r.cargo >= 15) || (r.cargo >= cap * 0.8 && distHome[pos] <= 3 && this.ore[pos] === 0)) {
        if (manhattan(r.x, r.y, vx, vy) <= cfg.deposit_range) {
          stayPut[i] = 1;
          acted[i] = 1;
          continue;
        }
        goals[i] = {
          fn: (x, y) => manhattan(x, y, vx, vy) <= cfg.deposit_range && !(planSpawn && x === vx && y === vy),
          avoidT: true,
        };
        continue;
      }
      if (mrate > 0 && this.ore[pos] > 0 && r.cargo < cap) {
        acts.set(r.id, { kind: 'X' });
        acted[i] = 1;
        stayPut[i] = 1;
        continue;
      }
      if (enemies.length > 0) {
        let nearE = enemies[0];
        let minD = INF;
        for (const e of enemies) {
          const d = manhattan(r.x, r.y, e.x, e.y);
          if (d < minD) {
            minD = d;
            nearE = e;
          }
        }
        const lA = mine.filter((a) => manhattan(a.x, a.y, r.x, r.y) <= 5).length;
        const lE = enemies.filter((e) => manhattan(e.x, e.y, nearE.x, nearE.y) <= 5).length;
        const nearH = manhattan(nearE.x, nearE.y, vx, vy) <= 8;
        const edge = lvl[3] > oppLvl[3] || lvl[2] > oppLvl[2];
        if (minD <= 4 && lA < lE && !nearH && !edge) {
          goals[i] = {
            fn: (x, y) => manhattan(x, y, vx, vy) <= 2 && !(planSpawn && x === vx && y === vy),
            avoidT: true,
          };
          continue;
        }
        if (nearH || (minD <= 9 && (lA >= lE || (edge && lA + 1 >= lE))) || (mine.length >= enemies.length + 3 && r.cargo < cap * 0.5)) {
          if (manhattan(nearE.x, nearE.y, ev[0], ev[1]) > cfg.turret_range || mine.length >= enemies.length + 5) {
            const targetEx = nearE.x;
            const targetEy = nearE.y;
            goals[i] = { fn: (x, y) => manhattan(x, y, targetEx, targetEy) <= cfg.attack_range, avoidT: true };
            continue;
          }
        }
      }

      let bc = -1;
      let bs = -1e9;
      for (let c = 0; c < N; c++) {
        if (this.ore[c] <= 0 && this.coins[c] <= 0) continue;
        const x = c % W;
        const y = (c / W) | 0;
        if (this.tile[c] === '#' || this.tile[c] === 'H' || manhattan(x, y, ev[0], ev[1]) <= cfg.turret_range || (allOcc[c] && c !== pos)) {
          continue;
        }
        const dist = manhattan(r.x, r.y, x, y);
        let val = -1e9;
        if (this.coins[c] > 0 && r.cargo < cap) {
          val = (Math.min(this.coins[c], cap - r.cargo) * 3.5) / (dist + 2) - coinCl[c] * 15;
        } else if (mrate > 0 && this.ore[c] > 0) {
          val = Math.min(this.ore[c], 220) / (dist + distHome[c] * 0.25 + 2) - oreCl[c] * 8;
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
        goals[i] = { fn: (x, y) => x === gx && y === gy, avoidT: true };
      } else {
        goals[i] = {
          fn: (x, y) => {
            const ci = this.idx(x, y);
            return this.ore[ci] > 0 || this.coins[ci] > 0 || this.lastSeen[ci] < 0;
          },
          avoidT: true,
        };
      }
    }

    const reservedNext = new Uint8Array(N);
    if (planSpawn) reservedNext[vIdx] = 1;
    for (let i = 0; i < mine.length; i++) {
      if (stayPut[i]) reservedNext[this.idx(mine[i].x, mine[i].y)] = 1;
    }
    enemies.forEach((e) => {
      reservedNext[this.idx(e.x, e.y)] = 1;
    });

    const movers = mine
      .map((_, i) => i)
      .filter((i) => !acted[i] && goals[i] !== null)
      .sort(
        (a, b) =>
          (mine[a].x === vx && mine[a].y === vy && planSpawn ? 0 : 1) -
            (mine[b].x === vx && mine[b].y === vy && planSpawn ? 0 : 1) || mine[a].id - mine[b].id
      );

    for (let pass = 0; pass < 2; pass++) {
      for (const i of movers) {
        if (acted[i]) continue;
        const r = mine[i];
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
        let d = this.bfs(r.x, r.y, g.fn, blk, g.avoidT, ev, cfg.turret_range, allOcc);
        if (d < 0 && g.fb) {
          for (let dir = 0; dir < 4; dir++) {
            const nx = r.x + DX[dir];
            const ny = r.y + DY[dir];
            if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
              const ni = this.idx(nx, ny);
              if (this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !blk[ni]) {
                d = dir;
                break;
              }
            }
          }
        }
        if (d >= 0) {
          const ni = this.idx(r.x + DX[d], r.y + DY[d]);
          let fc = ni;
          if (this.portPartner[ni] >= 0 && !allOcc[this.portPartner[ni]] && !reservedNext[this.portPartner[ni]]) {
            fc = this.portPartner[ni];
          }
          if (!reservedNext[ni] && !reservedNext[fc]) {
            moveDir[i] = d;
            reservedNext[ni] = 1;
            reservedNext[fc] = 1;
            acts.set(r.id, { kind: 'M', dir: d });
            acted[i] = 1;
          }
        }
      }
    }

    const vaultOcc =
      enemies.some((e) => e.x === vx && e.y === vy) ||
      mine.some((r, idxR) => r.x === vx && r.y === vy && moveDir[idxR] < 0);

    return {
      acts,
      spawn: planSpawn && !vaultOcc ? spawn : null,
      upgrade: chosenUpgrade,
    };
  }
}
