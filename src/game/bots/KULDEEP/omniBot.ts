import { BotController, BotPerception, getUpgradeCost, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from '../../types';
import { BaseBotMemory } from '../base';

export class OmniBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'omni_bot';
  name = 'Omni Bot';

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

  private goalOwnVault(view: BotPerception, x: number, y: number): boolean {
    const [vx, vy] = view.vaults[view.me];
    return manhattan(x, y, vx, vy) <= view.config.deposit_range;
  }

  private shouldPrioritizeMining(view: BotPerception, r: Rover): boolean {
    const idx = r.y * this.W + r.x;
    return this.ore[idx] > 0 && r.cargo < this.cargoCap(view) && r.hp > 30;
  }

  private portalBeneficial(view: BotPerception, r: Rover): number {
    for (let d = 0; d < 4; d++) {
      const nx = r.x + DX[d];
      const ny = r.y + DY[d];
      if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
      const ni = ny * this.W + nx;
      if (this.tile[ni] === 'P') {
        const partner = this.portalExit[ni];
        if (partner >= 0) {
          const px = partner % this.W;
          const py = Math.trunc(partner / this.W);
          if (this.ore[partner] > 0 || this.goalOwnVault(view, px, py)) {
            return d;
          }
        }
      }
    }
    return -1;
  }

  private shouldAttackOpportunistically(view: BotPerception, r: Rover): Rover | undefined {
    for (const e of view.enemies) {
      if (manhattan(e.x, e.y, r.x, r.y) <= view.config.attack_range) {
        if (r.hp > 50 || view.turn > 100) return e;
      }
    }
    return undefined;
  }

  private shouldCollectCoins(view: BotPerception, r: Rover): boolean {
    if (view.players[view.me].bank >= 300 || r.hp <= 40 || r.cargo >= this.cargoCap(view)) {
      return false;
    }
    for (let i = 0; i < this.N; i++) {
      if (this.coins[i] > 0) return true;
    }
    return false;
  }

  private positionIsSafe(view: BotPerception, r: Rover): boolean {
    const dangerRange = view.config.attack_range * 2;
    for (const e of view.enemies) {
      if (manhattan(e.x, e.y, r.x, r.y) <= dangerRange && r.hp < 60) {
        return false;
      }
    }
    return true;
  }

  private findSafestDirection(r: Rover, enemies: Rover[], blocked: Set<number>): number {
    let bestDir = -1;
    let bestSafe = -1;
    for (let d = 0; d < 4; d++) {
      const nx = r.x + DX[d];
      const ny = r.y + DY[d];
      if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
      const ni = ny * this.W + nx;
      if (this.tile[ni] === '#' || this.tile[ni] === 'H' || blocked.has(ni)) continue;
      let minDist = 999;
      for (const e of enemies) {
        minDist = Math.min(minDist, manhattan(e.x, e.y, nx, ny));
      }
      if (minDist > bestSafe) {
        bestSafe = minDist;
        bestDir = d;
      }
    }
    return bestDir;
  }

  private desiredUpgrade(view: BotPerception, bank: number): UpgradeType | null {
    const turn = view.turn;
    const cfg = view.config;
    const levels = view.players[view.me].levels;
    const maxLv = cfg.max_level;

    // Early game (turn < 50): SENSOR
    if (turn < 50 && levels.SENSOR < Math.min(2, maxLv)) {
      const cost = getUpgradeCost(cfg, levels.SENSOR + 1);
      if (bank >= cost) return 'SENSOR';
    } else if (turn >= 50 && turn < 150) {
      // Mid game (turn 50-150): balance ARMOR and WEAPON
      if (levels.ARMOR < levels.WEAPON + 1 && levels.ARMOR < maxLv) {
        const cost = getUpgradeCost(cfg, levels.ARMOR + 1);
        if (bank >= cost) return 'ARMOR';
      }
      if (levels.WEAPON < Math.min(2, maxLv)) {
        const cost = getUpgradeCost(cfg, levels.WEAPON + 1);
        if (bank >= cost) return 'WEAPON';
      }
    } else if (turn >= 150) {
      // Late game (turn >= 150): MAX ARMOR
      if (levels.ARMOR < Math.min(3, maxLv)) {
        const cost = getUpgradeCost(cfg, levels.ARMOR + 1);
        if (bank >= cost) return 'ARMOR';
      }
    }
    return null;
  }

  decide(view: BotPerception): TurnDecisions {
    this.syncPerception(view);
    const acts = new Map<number, RoverAction>();
    const cfg = view.config;
    let bank = view.players[view.me].bank;
    let spawn: RoverClass | null = null;

    // Spawn: balanced
    if (bank >= cfg.spawn_cost && view.myRovers.length < cfg.max_rovers) {
      if (!(view.turn < 10 && view.myRovers.length >= 2)) {
        spawn = 'STANDARD';
        bank -= cfg.spawn_cost;
      }
    }

    const upgrade = this.desiredUpgrade(view, bank);

    const claimed = new Set<number>();
    for (const r of view.myRovers) claimed.add(r.y * this.W + r.x);
    for (const e of view.enemies) claimed.add(e.y * this.W + e.x);

    const cap = this.cargoCap(view);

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

      // 1. Mining: primary focus for Omni Bot
      if (this.shouldPrioritizeMining(view, r)) {
        acts.set(r.id, { kind: 'X' });
        continue;
      }

      // 2. Portal strategic use
      const portalDir = this.portalBeneficial(view, r);
      if (portalDir >= 0 && moveDir(r, portalDir)) {
        continue;
      }

      // 3. Opportunistic attack
      const atkTarget = this.shouldAttackOpportunistically(view, r);
      if (atkTarget) {
        acts.set(r.id, { kind: 'A', target: atkTarget.id });
        continue;
      }

      // 4. Coin collection
      if (this.shouldCollectCoins(view, r)) {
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

      // 5. Positioning: toward vault if full, else toward ore if safe
      if (r.cargo >= cap) {
        const homeDir = this.bfsStep(r.x, r.y, (x, y) => this.goalOwnVault(view, x, y), blocked);
        if (homeDir >= 0 && moveDir(r, homeDir)) {
          continue;
        }
      } else if (this.positionIsSafe(view, r)) {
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
        const exploreDir = this.bfsStep(
          r.x,
          r.y,
          (x, y) => {
            for (let d = 0; d < 4; d++) {
              const nx = x + DX[d];
              const ny = y + DY[d];
              if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H && this.tile[ny * this.W + nx] === '?') {
                return true;
              }
            }
            return false;
          },
          blocked
        );
        if (exploreDir >= 0 && moveDir(r, exploreDir)) {
          continue;
        }
      }

      // 6. Defensive adjustment: move to safer position
      if (!this.positionIsSafe(view, r)) {
        const safeDir = this.findSafestDirection(r, view.enemies, blocked);
        if (safeDir >= 0) {
          moveDir(r, safeDir);
        }
      }
    }

    return { acts, spawn, upgrade };
  }
}
