import { BotPerception } from '../engine';
import { RoverClass } from '../types';

export type TileMem = '?' | '#' | '.' | 'H' | '~' | 'P';
export const INF = 1e9;

// ---- Combat-upgrade tuning (HP / armor / weapon / sensor) ----
export const COMBAT_UP_MAX_LV = 2;          // armor & weapon cap in normal games
export const COMBAT_UP_MAX_LV_RICH = 3;     // allowed when bank is large and pressure is high
export const COMBAT_UP_RESERVE = 220;       // coins kept after an upgrade (rebuild fund)
export const LOW_HP_FRAC = 0.4;             // STANDARD rovers below this HP fraction fall back
export const ENABLE_SENSOR_UPGRADE = false; // set true after cq/arena bench shows it helps

export const PY_CYCLE: RoverClass[] = ['MINER', 'CARRIER', 'STANDARD', 'MINER', 'SCOUT', 'STANDARD'];

export class BaseBotMemory {
  protected W = 0;
  protected H = 0;
  protected N = 0;
  protected tile: TileMem[] = [];
  protected ore: Int32Array = new Int32Array(0);
  protected coins: Int32Array = new Int32Array(0);
  protected portalExit: Int32Array = new Int32Array(0);
  protected safe: Uint8Array = new Uint8Array(0);
  protected lastSeenTurn: Int32Array = new Int32Array(0);

  protected ensureInit(view: BotPerception): void {
    if (this.N === view.width * view.height) return;
    this.W = view.width;
    this.H = view.height;
    this.N = this.W * this.H;
    this.tile = new Array<TileMem>(this.N).fill('?');
    this.ore = new Int32Array(this.N);
    this.coins = new Int32Array(this.N);
    this.portalExit = new Int32Array(this.N).fill(-1);
    this.safe = new Uint8Array(this.N);
    this.lastSeenTurn = new Int32Array(this.N).fill(-1);
    for (const [vx, vy] of view.vaults) {
      this.safe[vy * this.W + vx] = 1;
    }
  }

  protected syncPerception(view: BotPerception): void {
    this.ensureInit(view);
    for (let i = 0; i < this.N; i++) {
      if (!view.visibleMask[i]) continue;
      this.lastSeenTurn[i] = view.turn;
      if (view.rock[i]) this.tile[i] = '#';
      else if (view.portalAt[i] >= 0) this.tile[i] = 'P';
      else if (view.hazard[i] && (view.sensedMask[i] || view.revealedHazards[i])) {
        this.tile[i] = 'H';
        this.safe[i] = 0;
      } else if (view.oil[i]) this.tile[i] = '~';
      else this.tile[i] = '.';

      if (view.sensedMask[i] && this.tile[i] !== 'H') {
        this.safe[i] = 1;
      } else if (this.tile[i] === '#' || this.tile[i] === '~' || this.tile[i] === 'P') {
        this.safe[i] = 1;
      }

      this.ore[i] = view.ore[i];
      this.coins[i] = view.coins[i];
    }
    for (let k = 0; k < view.portals.length; k++) {
      if (view.portalKnown[k]) {
        const [a, b] = view.portals[k];
        this.portalExit[a] = b;
        this.portalExit[b] = a;
      }
    }
    for (const r of view.myRovers) {
      const idx = r.y * this.W + r.x;
      this.safe[idx] = 1;
      if (this.tile[idx] === 'H') this.tile[idx] = '.';
    }
    for (const e of view.enemies) {
      const idx = e.y * this.W + e.x;
      this.safe[idx] = 1;
      if (this.tile[idx] === 'H') this.tile[idx] = '.';
    }
  }
}
