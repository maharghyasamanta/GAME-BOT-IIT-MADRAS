import { BotController, BotPerception, manhattan } from '../../engine';
import { DX, DY } from '../../mapGen';
import { BotProfileId, RoverAction, RoverClass, TurnDecisions } from '../../types';
import { BaseBotMemory } from '../base';

export class StarterCppBot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'starter_cpp';
  name = 'Starter C++';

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
    const cfg = view.config;
    const bank = view.players[view.me].bank;

    if (bank >= cfg.spawn_cost && view.myRovers.length < cfg.max_rovers) {
      spawn = 'STANDARD';
    }

    const claimed = new Set<number>();
    for (const r of view.myRovers) claimed.add(r.y * this.W + r.x);
    for (const e of view.enemies) claimed.add(e.y * this.W + e.x);

    const [hx, hy] = view.vaults[view.me];
    const cap = cfg.base_cargo + cfg.up_cargo * view.players[view.me].levels.CARGO;
    let hasCoins = false;
    for (let i = 0; i < this.N; i++) {
      if (this.coins[i] > 0) {
        hasCoins = true;
        break;
      }
    }

    for (const r of view.myRovers) {
      const target = view.enemies.find((e) => manhattan(e.x, e.y, r.x, r.y) <= cfg.attack_range);
      if (target) {
        acts.set(r.id, { kind: 'A', target: target.id });
        continue;
      }

      const posIdx = r.y * this.W + r.x;
      const blocked = new Set(claimed);
      blocked.delete(posIdx);

      let d = -1;
      if (r.cargo >= cap) {
        d = this.bfsStep(r.x, r.y, (x, y) => manhattan(x, y, hx, hy) <= cfg.deposit_range, blocked);
      } else {
        let coinDir = -1;
        if (hasCoins) {
          coinDir = this.bfsStep(
            r.x,
            r.y,
            (x, y) => {
              const i = y * this.W + x;
              return this.coins[i] > 0 && !claimed.has(i);
            },
            blocked
          );
        }
        if (coinDir >= 0) {
          d = coinDir;
        } else if (this.ore[posIdx] > 0) {
          acts.set(r.id, { kind: 'X' });
          continue;
        } else {
          d = this.bfsStep(
            r.x,
            r.y,
            (x, y) => {
              const i = y * this.W + x;
              return this.ore[i] > 0 && !claimed.has(i);
            },
            blocked
          );
        }
      }

      if (d < 0 || r.stuck) continue;
      claimed.delete(posIdx);
      claimed.add((r.y + DY[d]) * this.W + (r.x + DX[d]));
      acts.set(r.id, { kind: 'M', dir: d });
    }

    return { acts, spawn, upgrade: null };
  }
}
