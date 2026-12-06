import { BotController, BotPerception, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from '../../types';
import { BaseBotMemory } from '../base';

export class KillerBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'killer_bot';
  name = 'Killer Bot';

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

  private cargoCap(view: BotPerception): number {
    return view.config.base_cargo + view.config.up_cargo * view.players[view.me].levels.CARGO;
  }

  private findAttackTarget(view: BotPerception, r: Rover): Rover | undefined {
    for (const e of view.enemies) {
      if (manhattan(e.x, e.y, r.x, r.y) <= view.config.attack_range) {
        return e;
      }
    }
    return undefined;
  }

  private portalLeadToAttack(view: BotPerception, x: number, y: number): boolean {
    const idx = y * this.W + x;
    if (this.tile[idx] !== 'P') return false;
    const exitIdx = this.portalExit[idx];
    if (exitIdx < 0) return false;
    const px = exitIdx % this.W;
    const py = Math.trunc(exitIdx / this.W);
    for (const e of view.enemies) {
      if (manhattan(e.x, e.y, px, py) <= view.config.attack_range) {
        return true;
      }
    }
    return false;
  }

  private enemyCanAttack(view: BotPerception, x: number, y: number): boolean {
    for (const e of view.enemies) {
      if (manhattan(e.x, e.y, x, y) <= view.config.attack_range) {
        return true;
      }
    }
    return false;
  }

  private desiredUpgrade(view: BotPerception, bank: number): UpgradeType | null {
    const cfg = view.config;
    const levels = view.players[view.me].levels;
    const maxLv = cfg.max_level;

    // Always weapon first up to 3
    if (levels.WEAPON < Math.min(3, maxLv)) {
      const cost = getUpgradeCost(cfg, levels.WEAPON + 1);
      if (bank >= cost) return 'WEAPON';
    }
    // Armor only up to 2
    if (levels.ARMOR < Math.min(2, maxLv)) {
      const cost = getUpgradeCost(cfg, levels.ARMOR + 1);
      if (bank >= cost) return 'ARMOR';
    }
    return null;
  }

  decide(view: BotPerception): TurnDecisions {
    this.syncPerception(view);
    const acts = new Map<number, RoverAction>();
    const cfg = view.config;
    let bank = view.players[view.me].bank;
    let spawn: RoverClass | null = null;

    // Spawn: aggressive
    if (bank >= cfg.spawn_cost && view.myRovers.length < cfg.max_rovers) {
      spawn = 'STANDARD';
      bank -= cfg.spawn_cost;
    }

    const upgrade = this.desiredUpgrade(view, bank);

    const claimed = new Set<number>();
    for (const r of view.myRovers) claimed.add(r.y * this.W + r.x);
    for (const e of view.enemies) claimed.add(e.y * this.W + e.x);

    const [hx, hy] = view.vaults[view.me];
    const cap = this.cargoCap(view);
    let hasCoins = false;
    for (let i = 0; i < this.N; i++) {
      if (this.coins[i] > 0) {
        hasCoins = true;
        break;
      }
    }

    const moveDir = (r: Rover, d: number): boolean => {
      if (d < 0 || r.stuck) return false;
      const nx = r.x + DX[d];
      const ny = r.y + DY[d];
      if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) return false;
      const posIdx = r.y * this.W + r.x;
      const nxtIdx = ny * this.W + nx;
      if (this.tile[nxtIdx] === '#' || this.tile[nxtIdx] === 'H' || claimed.has(nxtIdx)) return false;
      claimed.delete(posIdx);
      claimed.add(nxtIdx);
      acts.set(r.id, { kind: 'M', dir: d });
      return true;
    };

    for (const r of view.myRovers) {
      const posIdx = r.y * this.W + r.x;
      const blocked = new Set(claimed);
      blocked.delete(posIdx);

      // 1. ATTACK: HIGHEST PRIORITY
      const target = this.findAttackTarget(view, r);
      if (target) {
        acts.set(r.id, { kind: 'A', target: target.id });
        continue;
      }

      // 2. PORTAL ATTACK: Use portal to get close enough to kill
      if (view.enemies.length > 0) {
        const portalDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => this.portalLeadToAttack(view, x, y) && !blocked.has(y * this.W + x),
          blocked
        );
        if (portalDir >= 0 && moveDir(r, portalDir)) {
          continue;
        }
      }

      // 3. SURVIVAL RETREAT: Only if critically low HP (< 20)
      if (r.hp < 20 && this.enemyCanAttack(view, r.x, r.y)) {
        const retreatDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => !this.enemyCanAttack(view, x, y),
          blocked
        );
        if (retreatDir >= 0 && moveDir(r, retreatDir)) {
          continue;
        }
      }

      // 4. ATTACK POSITIONING when enemies are visible
      if (view.enemies.length > 0) {
        const huntDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => this.enemyCanAttack(view, x, y) && !blocked.has(y * this.W + x),
          blocked
        );
        if (huntDir >= 0 && moveDir(r, huntDir)) {
          continue;
        }
      }

      // 5. DEPOSIT / MINING / COIN COLLECTION when enemies are not visible or unreachable
      if (r.cargo >= cap) {
        const homeDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => manhattan(x, y, hx, hy) <= cfg.deposit_range,
          blocked
        );
        if (homeDir >= 0 && moveDir(r, homeDir)) {
          continue;
        }
      }

      if (view.enemies.length === 0 && hasCoins) {
        const coinDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => {
            const idx = y * this.W + x;
            return this.coins[idx] > 0 && !blocked.has(idx);
          },
          blocked
        );
        if (coinDir >= 0 && moveDir(r, coinDir)) {
          continue;
        }
      }

      if (view.enemies.length === 0 && r.cargo < cap && !this.enemyCanAttack(view, r.x, r.y)) {
        if (this.ore[posIdx] > 0) {
          acts.set(r.id, { kind: 'X' });
          continue;
        }
        const oreDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => {
            const idx = y * this.W + x;
            return this.ore[idx] > 0 && !blocked.has(idx);
          },
          blocked
        );
        if (oreDir >= 0 && moveDir(r, oreDir)) {
          continue;
        }
      }
    }

    return { acts, spawn, upgrade };
  }
}
