import { BotController, BotPerception, getClassStats, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from '../../types';
import { BaseBotMemory, PY_CYCLE } from '../base';

export class StarterPythonPlusBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'starter_python_plus';
  name = 'Starter Python (Focus + Armor)';
  private spawnedCount = 0;
  private lastScan = -99;
  private enemyTurns = 0;

  private atkDmg(view: BotPerception, cls: RoverClass): number {
    const base = view.config.base_attack + view.config.up_attack * view.players[view.me].levels.WEAPON;
    return Math.trunc((base * getClassStats(view.config, cls).attack) / 100);
  }

  private armorPolicy(view: BotPerception, bank: number): UpgradeType | null {
    if (view.enemies.length > 0) this.enemyTurns++;
    const lv = view.players[view.me].levels.ARMOR;
    if (lv >= Math.min(2, view.config.max_level)) return null;
    const cost = getUpgradeCost(view.config, lv + 1);
    if (this.enemyTurns < 3 || view.myRovers.length < 3) return null;
    if (view.maxTurns - view.turn < 60) return null;
    if (bank < cost + view.config.spawn_cost) return null;
    return 'ARMOR';
  }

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

    const armorUp = this.armorPolicy(view, bank);
    if (armorUp) {
      upgrade = armorUp;
      bank -= getUpgradeCost(cfg, view.players[view.me].levels.ARMOR + 1);
    } else {
      const drillLv = view.players[view.me].levels.DRILL;
      if (drillLv < cfg.max_level && bank >= 2 * getUpgradeCost(cfg, drillLv + 1)) {
        upgrade = 'DRILL';
        bank -= getUpgradeCost(cfg, drillLv + 1);
      }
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

    // Focus-fire attack phase
    const attacked = new Set<number>();
    const enemyHp = new Map<number, number>();
    for (const e of view.enemies) enemyHp.set(e.id, e.hp);

    const fire = (r: Rover, e: Rover) => {
      acts.set(r.id, { kind: 'A', target: e.id });
      attacked.add(r.id);
      enemyHp.set(e.id, (enemyHp.get(e.id) ?? e.hp) - this.atkDmg(view, r.cls));
    };

    const reach = (e: Rover) =>
      view.myRovers.filter((r) => !attacked.has(r.id) && manhattan(r.x, r.y, e.x, e.y) <= cfg.attack_range);

    for (const e of [...view.enemies].sort((a, b) => getClassStats(cfg, b.cls).cost - getClassStats(cfg, a.cls).cost)) {
      const atk = reach(e).sort((a, b) => this.atkDmg(view, b.cls) - this.atkDmg(view, a.cls));
      const totalDmg = atk.reduce((s, r) => s + this.atkDmg(view, r.cls), 0);
      if (totalDmg < (enemyHp.get(e.id) ?? e.hp)) continue;
      for (const r of atk) {
        if ((enemyHp.get(e.id) ?? 0) <= 0) break;
        fire(r, e);
      }
    }

    for (const e of [...view.enemies]
      .filter((x) => (enemyHp.get(x.id) ?? 0) > 0)
      .sort((a, b) => (enemyHp.get(a.id) ?? a.hp) - (enemyHp.get(b.id) ?? b.hp))) {
      for (const r of reach(e)) {
        if ((enemyHp.get(e.id) ?? 0) <= 0) break;
        if (r.cls === 'STANDARD') fire(r, e);
      }
    }

    for (const r of view.myRovers) {
      if (attacked.has(r.id)) continue;
      const cap = cargoCapOf(r.cls);
      const room = cap - r.cargo;
      const posIdx = r.y * this.W + r.x;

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
