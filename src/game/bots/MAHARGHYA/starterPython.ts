import { BotController, BotPerception, getClassStats, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from '../../types';
import { BaseBotMemory, PY_CYCLE } from '../base';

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
