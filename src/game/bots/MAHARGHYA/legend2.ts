import { BotController, BotPerception, getClassStats, getUpgradeCost, inRadius, manhattan } from '../../engine';
import { DX, DY, getOrbit } from '../../mapGen';
import { BotProfileId, Rover, RoverAction, RoverClass, TurnDecisions, UpgradeType } from '../../types';
import {
  BaseBotMemory,
  COMBAT_UP_MAX_LV,
  COMBAT_UP_MAX_LV_RICH,
  COMBAT_UP_RESERVE,
  ENABLE_SENSOR_UPGRADE,
  INF,
  LOW_HP_FRAC,
} from '../base';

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

export class Legend2Bot extends BaseBotMemory implements BotController {
  id: BotProfileId = 'legend_2';
  name = 'Legend 2.0';
  readonly nature = 'ELIMINATOR';

  private lastScanTurn = -99;
  private scannedAt: Array<[number, number]> = [];
  private combatPressure = 0;
  private enemyTurns = 0;
  private losses = 0;
  private prevIds = new Set<number>();
  private directSeen = new Uint8Array(0);
  private mirroredOre = new Int32Array(0);
  private enemySightings = new Map<number, EnemySighting>();

  private atkDmg(view: BotPerception, cls: RoverClass, owner: number): number {
    const lv = view.players[owner]?.levels.WEAPON ?? 0;
    return Math.trunc(((view.config.base_attack + view.config.up_attack * lv) * getClassStats(view.config, cls).attack) / 100);
  }

  private cargoCap(view: BotPerception, cls: RoverClass): number {
    const lv = view.players[view.me].levels.CARGO;
    return Math.trunc(((view.config.base_cargo + view.config.up_cargo * lv) * getClassStats(view.config, cls).cargo) / 100);
  }

  private mineRate(view: BotPerception, cls: RoverClass): number {
    const lv = view.players[view.me].levels.DRILL;
    return Math.trunc(((view.config.base_mine + view.config.up_mine * lv) * getClassStats(view.config, cls).mine) / 100);
  }

  /**
   * Compare our rover `r` directly against enemy `e` (using current HP and weapon damage).
   * Returns whether `e` is weaker than `r`, plus a relative combat edge score.
   */
  private compareStrength(
    view: BotPerception,
    r: Rover,
    e: { hp: number; cls: RoverClass; owner: number; cargo: number }
  ): { isWeaker: boolean; edge: number; turnsToKill: number; turnsToDie: number } {
    const myDmg = Math.max(1, this.atkDmg(view, r.cls, view.me));
    const eDmg = this.atkDmg(view, e.cls, e.owner);
    const turnsToKill = Math.ceil(Math.max(1, e.hp) / myDmg);
    const turnsToDie = eDmg > 0 ? Math.ceil(Math.max(1, r.hp) / eDmg) : INF;
    const isWeaker =
      eDmg === 0 ||
      turnsToKill < turnsToDie ||
      (turnsToKill === turnsToDie && ((myDmg >= eDmg && r.hp > e.hp) || r.hp - e.hp >= eDmg)) ||
      (e.cls !== 'STANDARD' && r.cls === 'STANDARD' && r.hp > eDmg);
    const salvageEst = Math.trunc((getClassStats(view.config, e.cls).cost * view.config.salvage_pct) / 100);
    const bountyEst = Math.trunc((getClassStats(view.config, e.cls).cost * view.config.bounty_pct) / 100);
    const edge =
      (Math.min(12, turnsToDie) - turnsToKill) * 65 +
      (r.hp - e.hp) * 1.2 +
      (myDmg - eDmg) * 4 +
      (e.cargo + salvageEst) * 2.5 +
      bountyEst * 1.2;
    return { isWeaker, edge, turnsToKill, turnsToDie };
  }

  private turretMask(view: BotPerception, excludePlayer = -1): Uint8Array {
    const mask = new Uint8Array(this.N);
    const tr = view.config.turret_range;
    for (let q = 0; q < view.playersCount; q++) {
      if (q === view.me || q === excludePlayer || !view.players[q].alive) continue;
      const [vx, vy] = view.vaults[q];
      for (let dy = -tr; dy <= tr; dy++) {
        const ny = vy + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -tr; dx <= tr; dx++) {
          const nx = vx + dx;
          if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= tr) {
            mask[ny * this.W + nx] = 1;
          }
        }
      }
    }
    return mask;
  }

  /**
   * Mirror directly observed terrain, safe flags, and ore clusters across 2P/4P map symmetry
   * into unseen enemy-side cells so shortest-path corridor prediction avoids hidden walls & mines from Turn 1.
   */
  private mirrorSymmetry(view: BotPerception): void {
    if (this.directSeen.length !== this.N) {
      this.directSeen = new Uint8Array(this.N);
      this.mirroredOre = new Int32Array(this.N);
    }
    for (let i = 0; i < this.N; i++) {
      if (view.visibleMask[i]) {
        this.directSeen[i] = 1;
        this.mirroredOre[i] = this.ore[i];
      }
    }
    for (let i = 0; i < this.N; i++) {
      if (!this.directSeen[i] || this.tile[i] === '?') continue;
      const x = i % this.W;
      const y = Math.trunc(i / this.W);
      for (const [mx, my] of getOrbit(x, y, this.W, this.H, view.playersCount)) {
        if (mx < 0 || my < 0 || mx >= this.W || my >= this.H) continue;
        const mi = my * this.W + mx;
        if (this.directSeen[mi]) continue;
        this.tile[mi] = this.tile[i];
        if (this.safe[i]) this.safe[mi] = 1;
        this.mirroredOre[mi] = this.ore[i];
      }
    }
  }

  /**
   * Project an observed enemy's movement vector up to `steps` tiles along walkable terrain.
   */
  private projectEnemyCell(s: EnemySighting, inTurret: Uint8Array, steps = 2): number {
    let px = s.x;
    let py = s.y;
    for (let k = 0; k < steps; k++) {
      const nx = px + s.dx;
      const ny = py + s.dy;
      if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) break;
      const ni = ny * this.W + nx;
      if (this.tile[ni] === '#' || this.tile[ni] === 'H' || inTurret[ni]) break;
      px = nx;
      py = ny;
    }
    return py * this.W + px;
  }

  private computeDistField(seeds: number[], blockedTurret: Uint8Array): Int32Array {
    const distArr = new Int32Array(this.N).fill(INF);
    const buckets: number[][] = [[]];
    for (const ci of seeds) {
      if (ci >= 0 && ci < this.N && this.tile[ci] !== '#' && this.tile[ci] !== 'H') {
        if (distArr[ci] > 0) {
          distArr[ci] = 0;
          buckets[0].push(ci);
        }
      }
    }

    for (let d = 0; d < buckets.length; d++) {
      const q = buckets[d];
      if (!q) continue;
      for (let k = 0; k < q.length; k++) {
        const cur = q[k];
        if (d !== distArr[cur]) continue;
        const cx = cur % this.W;
        const cy = Math.trunc(cur / this.W);
        const stepCost = this.tile[cur] === '~' ? 2 : 1;
        for (let dir = 0; dir < 4; dir++) {
          const nx = cx + DX[dir];
          const ny = cy + DY[dir];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          if (this.tile[ni] === '#' || this.tile[ni] === 'H' || blockedTurret[ni]) continue;
          const nd = d + stepCost;
          if (nd < distArr[ni]) {
            distArr[ni] = nd;
            while (buckets.length <= nd) buckets.push([]);
            buckets[nd].push(ni);
          }
        }
        const pe = this.portalExit[cur];
        if (pe >= 0 && !blockedTurret[pe] && this.tile[pe] !== '#' && this.tile[pe] !== 'H') {
          const px = pe % this.W;
          const py = Math.trunc(pe / this.W);
          for (let dir = 0; dir < 4; dir++) {
            const sx = px + DX[dir];
            const sy = py + DY[dir];
            if (sx < 0 || sy < 0 || sx >= this.W || sy >= this.H) continue;
            const si = sy * this.W + sx;
            if (this.tile[si] === '#' || this.tile[si] === 'H' || blockedTurret[si]) continue;
            const nd = d + 1;
            if (nd < distArr[si]) {
              distArr[si] = nd;
              while (buckets.length <= nd) buckets.push([]);
              buckets[nd].push(si);
            }
          }
        }
      }
    }
    return distArr;
  }

  private computeHomeDist(view: BotPerception, inTurret: Uint8Array): Int32Array {
    const [hx, hy] = view.vaults[view.me];
    const dr = view.config.deposit_range;
    const seeds: number[] = [];
    for (let dy = -dr; dy <= dr; dy++) {
      const ny = hy + dy;
      if (ny < 0 || ny >= this.H) continue;
      for (let dx = -dr; dx <= dr; dx++) {
        const nx = hx + dx;
        if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= dr) {
          seeds.push(ny * this.W + nx);
        }
      }
    }
    return this.computeDistField(seeds, inTurret);
  }

  private pathField(
    startIdx: number,
    blockedMask: Uint8Array,
    inTurret: Uint8Array,
    avoidDanger: Uint8Array | null = null,
    softMask: Uint8Array | null = null
  ): { distArr: Int32Array; firstDir: Int8Array } {
    const distArr = new Int32Array(this.N).fill(INF);
    const firstDir = new Int8Array(this.N).fill(-1);
    distArr[startIdx] = 0;
    const buckets: number[][] = [[startIdx]];

    for (let d = 0; d < buckets.length; d++) {
      const q = buckets[d];
      if (!q) continue;
      for (let k = 0; k < q.length; k++) {
        const cur = q[k];
        if (d !== distArr[cur]) continue;
        const cx = cur % this.W;
        const cy = Math.trunc(cur / this.W);
        for (let dir = 0; dir < 4; dir++) {
          const nx = cx + DX[dir];
          const ny = cy + DY[dir];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          const t = this.tile[ni];
          if (t === '#' || t === 'H' || blockedMask[ni] || inTurret[ni]) continue;

          const pe = this.portalExit[ni];
          if (pe >= 0 && (blockedMask[pe] || inTurret[pe])) continue;
          const land = pe >= 0 ? pe : ni;
          if (avoidDanger && avoidDanger[land]) continue;

          const lt = this.tile[land];
          let stepCost = lt === '~' ? 2 : 1;
          if (lt === '?') stepCost += 1;
          if (!this.safe[land] && lt !== '~' && lt !== 'P') stepCost += 1;
          if (softMask && softMask[ni]) stepCost += 3;

          const nd = d + stepCost;
          const fd = cur === startIdx ? dir : firstDir[cur];
          if (nd < distArr[land]) {
            distArr[land] = nd;
            firstDir[land] = fd;
            while (buckets.length <= nd) buckets.push([]);
            buckets[nd].push(land);
          }
        }
      }
    }
    return { distArr, firstDir };
  }

  decide(view: BotPerception): TurnDecisions {
    const turnStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const softBudgetMs = 175;
    const pastBudget = () =>
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartMs > softBudgetMs;
    this.syncPerception(view);
    this.mirrorSymmetry(view);
    const acts = new Map<number, RoverAction>();
    const cfg = view.config;
    const rem = view.maxTurns - view.turn;
    let bank = view.players[view.me].bank;
    const dr = cfg.deposit_range;
    const atkRange = cfg.attack_range;
    const xferRange = cfg.transfer_range;
    const minSpawn = Math.min(cfg.spawn_cost, cfg.miner_cost, cfg.carrier_cost, cfg.scout_cost);
    const [hx, hy] = view.vaults[view.me];
    const homeIdx = hy * this.W + hx;

    if (view.enemies.length > 0) this.enemyTurns++;
    const nowIds = new Set<number>(view.myRovers.map((r: Rover) => r.id));
    let newLosses = 0;
    for (const id of this.prevIds) if (!nowIds.has(id)) newLosses++;
    this.prevIds = nowIds;
    this.losses += newLosses;

    // Maintain sighting memory + movement vectors (dx, dy) for enemy rovers
    const visibleEnemyIds = new Set<number>(view.enemies.map((e) => e.id));
    for (const [eid, s] of this.enemySightings) {
      const si = s.y * this.W + s.x;
      if (
        !view.players[s.owner]?.alive ||
        view.turn - s.turnSeen > 12 ||
        (view.visibleMask[si] && !visibleEnemyIds.has(eid))
      ) {
        this.enemySightings.delete(eid);
      }
    }
    for (const e of view.enemies) {
      const prev = this.enemySightings.get(e.id);
      let dx = 0;
      let dy = 0;
      if (prev && view.turn > prev.turnSeen) {
        const rawDx = e.x - prev.x;
        const rawDy = e.y - prev.y;
        if (rawDx !== 0 || rawDy !== 0) {
          dx = Math.sign(rawDx);
          dy = Math.sign(rawDy);
        } else if (view.turn - prev.turnSeen <= 2) {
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
        turnSeen: view.turn,
      });
    }

    // Select primary opponent to target
    let preyIdx = -1;
    let preyScore = INF;
    for (let q = 0; q < view.playersCount; q++) {
      if (q === view.me || !view.players[q].alive) continue;
      const pl = view.players[q];
      const [vx, vy] = view.vaults[q];
      const sc = pl.bank + pl.levels.ARMOR * 160 + pl.levels.WEAPON * 180 + manhattan(hx, hy, vx, vy) * 2;
      if (sc < preyScore) {
        preyScore = sc;
        preyIdx = q;
      }
    }
    const preyBank = preyIdx >= 0 ? view.players[preyIdx].bank : INF;
    const [evx, evy] = preyIdx >= 0 ? view.vaults[preyIdx] : [-1, -1];
    const evIdx = preyIdx >= 0 ? evy * this.W + evx : -1;

    const inTurret = this.turretMask(view);
    const inOtherTurret = preyIdx >= 0 ? this.turretMask(view, preyIdx) : inTurret;
    const preyTurretZone = new Uint8Array(this.N);
    if (preyIdx >= 0) {
      const tr = cfg.turret_range;
      for (let dy = -tr; dy <= tr; dy++) {
        const ny = evy + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -tr; dx <= tr; dx++) {
          const nx = evx + dx;
          if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= tr) {
            preyTurretZone[ny * this.W + nx] = 1;
          }
        }
      }
    }
    const homeDist = this.computeHomeDist(view, inTurret);
    const preyDist = preyIdx >= 0 ? this.computeDistField([evIdx], inOtherTurret) : null;
    const shortestRouteLen =
      preyDist && preyDist[homeIdx] < INF
        ? preyDist[homeIdx]
        : preyIdx >= 0
          ? manhattan(hx, hy, evx, evy)
          : INF;

    const blockedMask = new Uint8Array(this.N);
    const softFriend = new Uint8Array(this.N);
    for (const r of view.myRovers) {
      const ri = r.y * this.W + r.x;
      blockedMask[ri] = 1;
      softFriend[ri] = 1;
    }
    for (const e of view.enemies) {
      blockedMask[e.y * this.W + e.x] = 1;
    }

    const dangerMask = new Uint8Array(this.N);
    const threatAt = new Int32Array(this.N);
    for (const e of view.enemies) {
      const edmg = this.atkDmg(view, e.cls, e.owner);
      for (let dy = -atkRange; dy <= atkRange; dy++) {
        const ny = e.y + dy;
        if (ny < 0 || ny >= this.H) continue;
        const remDx = atkRange - Math.abs(dy);
        for (let dx = -remDx; dx <= remDx; dx++) {
          const nx = e.x + dx;
          if (nx < 0 || nx >= this.W) continue;
          const ni = ny * this.W + nx;
          threatAt[ni] += edmg;
          if (e.cls === 'STANDARD') dangerMask[ni] = 1;
        }
      }
    }

    const coinCells: number[] = [];
    const oreCells: number[] = [];
    const frontierCells: Array<{ idx: number; unk: number; cd: number }> = [];
    const cx = Math.trunc(this.W / 2);
    const cy = Math.trunc(this.H / 2);

    for (let i = 0; i < this.N; i++) {
      if (this.coins[i] > 0) coinCells.push(i);
      const t = this.tile[i];
      if (t !== '#' && t !== 'H' && !inTurret[i]) {
        if (this.ore[i] > 0) oreCells.push(i);
        if (this.directSeen[i]) {
          const x = i % this.W;
          const y = Math.trunc(i / this.W);
          let unk = 0;
          for (let d = 0; d < 4; d++) {
            const nx = x + DX[d];
            const ny = y + DY[d];
            if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H && !this.directSeen[ny * this.W + nx]) unk++;
          }
          if (unk > 0) frontierCells.push({ idx: i, unk, cd: Math.abs(x - cx) + Math.abs(y - cy) });
        }
      }
    }

    const nearThreat = view.enemies.filter((e) => manhattan(e.x, e.y, hx, hy) <= 10 || e.cls === 'STANDARD').length;
    this.combatPressure = this.combatPressure * 0.8 + nearThreat * 2.0 + newLosses * 3.0;

    let totalOre = 0;
    let farOre = 0;
    const oreDists: number[] = [];
    for (const oi of oreCells) {
      const hd = homeDist[oi];
      if (hd < INF) {
        totalOre += this.ore[oi];
        oreDists.push(hd);
        if (hd >= 10) farOre += this.ore[oi];
      }
    }
    oreDists.sort((a, b) => a - b);
    const nearestOreD = oreDists.length ? oreDists[0] : 7;
    const medianOreD = oreDists.length ? oreDists[Math.trunc(oreDists.length / 2)] : 10;

    let nearbyCoins = 0;
    let totalKnownCoins = 0;
    for (const ci of coinCells) {
      totalKnownCoins += this.coins[ci];
      if (homeDist[ci] <= 24) nearbyCoins += this.coins[ci];
    }

    const counts: Record<RoverClass, number> = { STANDARD: 0, MINER: 0, CARRIER: 0, SCOUT: 0 };
    for (const r of view.myRovers) counts[r.cls]++;
    const nRovers = view.myRovers.length;

    const armorLv = view.players[view.me].levels.ARMOR;
    const weaponLv = view.players[view.me].levels.WEAPON;
    const preyArmorLv = preyIdx >= 0 ? view.players[preyIdx].levels.ARMOR : 0;
    const preyWeaponLv = preyIdx >= 0 ? view.players[preyIdx].levels.WEAPON : 0;

    const preyThreatening = view.enemies.some((e) => manhattan(e.x, e.y, hx, hy) <= 10);
    const coreEcoReady = counts.MINER >= 3 || (view.turn >= 45 && nRovers >= 5);
    // Deploy all STANDARD combat rovers immediately from Turn 1 along predicted enemy routes
    const huntReady = preyIdx >= 0;
    const healthyStdCount = view.myRovers.filter(
      (r) => r.cls === 'STANDARD' && r.hp > cfg.turret_damage * 3 + 12
    ).length;
    const drainable = preyBank <= Math.max(700, rem * cfg.raid_rate * 1.4);
    const siegeReady =
      preyIdx >= 0 &&
      coreEcoReady &&
      ((healthyStdCount >= 4 && (weaponLv >= 1 || counts.STANDARD >= 5)) ||
        (preyBank < 200 && healthyStdCount >= 2 && view.turn >= 30) ||
        (healthyStdCount >= 3 && (weaponLv > preyWeaponLv || armorLv > preyArmorLv) && view.turn >= 35));

    // Economy: Upgrade decision — DRILL 1 early, then use coins/bounties to build WEAPON/ARMOR edge while scaling DRILL/CARGO
    let chosenUpgrade: UpgradeType | null = null;
    const drillLv = view.players[view.me].levels.DRILL;
    const cargoLv = view.players[view.me].levels.CARGO;

    const combatUpStage =
      preyIdx >= 0 &&
      counts.MINER >= 2 &&
      (drillLv >= 1 || preyArmorLv > armorLv || preyWeaponLv > weaponLv) &&
      rem >= 55 &&
      (weaponLv < 2 || armorLv < 2) &&
      (counts.STANDARD >= 1 || this.enemyTurns >= 2 || totalKnownCoins >= 60);

    // Get DRILL Lv1 early once bootstrap miner exists so economy scales immediately
    if (
      drillLv === 0 &&
      cfg.max_level >= 1 &&
      rem >= 50 &&
      preyArmorLv <= armorLv &&
      preyWeaponLv <= weaponLv &&
      (counts.MINER >= 1 || counts.MINER + counts.STANDARD >= 4)
    ) {
      const upCost = getUpgradeCost(cfg, 1);
      if (bank >= upCost) {
        chosenUpgrade = 'DRILL';
      }
    }

    const underPressure = this.enemyTurns >= 3 && (this.combatPressure >= 4.0 || this.losses >= 2);
    if (
      !chosenUpgrade &&
      (underPressure || combatUpStage) &&
      (counts.STANDARD >= 1 || counts.MINER >= 2) &&
      nRovers >= 3 &&
      rem >= 45
    ) {
      // WEAPON first so each rover hits harder than enemy rovers, then ARMOR so it outlasts them in 1v1s
      const wantArmor = this.losses >= 2 ? armorLv <= weaponLv : armorLv < weaponLv;
      const order: UpgradeType[] = wantArmor ? ['ARMOR', 'WEAPON'] : ['WEAPON', 'ARMOR'];
      const enemyHasHighCombatTech = view.players.some(
        (p, idx) => idx !== view.me && p.alive && (p.levels.ARMOR >= 3 || p.levels.WEAPON >= 3)
      );
      const enemyHasCombatTech =
        enemyHasHighCombatTech ||
        preyArmorLv >= 2 ||
        preyWeaponLv >= 2 ||
        (this.losses >= 3 && (preyArmorLv >= 1 || preyWeaponLv >= 1));
      const cap = Math.min(
        enemyHasHighCombatTech || (enemyHasCombatTech && bank >= 650) ? COMBAT_UP_MAX_LV_RICH : COMBAT_UP_MAX_LV,
        cfg.max_level
      );
      for (const up of order) {
        const lv = view.players[view.me].levels[up];
        if (lv >= cap) continue;
        const cost = getUpgradeCost(cfg, lv + 1);
        const behindTech = preyArmorLv > armorLv || preyWeaponLv > weaponLv;
        const reserve =
          behindTech && counts.MINER >= 2
            ? 25
            : enemyHasCombatTech && counts.MINER >= 3
              ? 40
              : totalKnownCoins >= 60 && counts.MINER >= 3
                ? 80
                : combatUpStage
                  ? 100
                  : COMBAT_UP_RESERVE;
        if (bank >= cost + reserve) {
          chosenUpgrade = up;
          break;
        }
      }
    }

    if (!chosenUpgrade && cargoLv < cfg.max_level && rem >= 60 && drillLv >= 1) {
      const upCost = getUpgradeCost(cfg, cargoLv + 1);
      if (bank >= upCost && nRovers >= 5 && medianOreD >= 6) {
        const estCargo =
          (counts.MINER * 44 + counts.STANDARD * 32 + counts.CARRIER * 95) * Math.max(1, (rem / 28) * 0.36);
        if (estCargo > upCost * 1.45 && totalOre > upCost * 1.9) {
          chosenUpgrade = 'CARGO';
        }
      }
    }

    if (!chosenUpgrade && drillLv < cfg.max_level && rem >= 50) {
      const upCost = getUpgradeCost(cfg, drillLv + 1);
      const mineBonus =
        counts.MINER * ((cfg.up_mine * getClassStats(cfg, 'MINER').mine) / 100) +
        counts.STANDARD * ((cfg.up_mine * getClassStats(cfg, 'STANDARD').mine) / 100) +
        counts.SCOUT * ((cfg.up_mine * getClassStats(cfg, 'SCOUT').mine) / 100);
      const estGain = rem * 0.38 * mineBonus;
      if ((counts.MINER >= 2 || drillLv >= 1) && bank >= upCost) {
        if (estGain > upCost * 1.4 && (totalOre > upCost * 1.6 || rem > 100)) {
          chosenUpgrade = 'DRILL';
        }
      }
    }

    const sensorLv = (view.players[view.me].levels as unknown as Record<string, number>)['SENSOR'] ?? 0;
    if (
      ENABLE_SENSOR_UPGRADE &&
      !chosenUpgrade &&
      sensorLv < 1 &&
      cfg.max_level >= 1 &&
      frontierCells.length > 60 &&
      rem >= 120 &&
      drillLv >= 1
    ) {
      const cost = getUpgradeCost(cfg, sensorLv + 1);
      if (bank >= cost + 300) chosenUpgrade = 'SENSOR' as UpgradeType;
    }

    // Economy: Spawn decision (2-4 MINER core, early & sustained STANDARD hunter-collectors)
    let chosenSpawn: RoverClass | null = null;
    const spawnBlocked =
      view.myRovers.some((r) => r.x === hx && r.y === hy) || view.enemies.some((e) => e.x === hx && e.y === hy);
    const queuedNearHome = view.myRovers.filter((r) => {
      const hd = homeDist[r.y * this.W + r.x];
      return r.cargo > 0 && manhattan(r.x, r.y, hx, hy) > dr && hd <= 7;
    }).length;

    if (!spawnBlocked && nRovers < cfg.max_rovers && queuedNearHome < 6) {
      const maxUseful = Math.max(
        4,
        Math.min(
          cfg.max_rovers,
          Math.trunc((totalOre + frontierCells.length * 28) / 140) + 2 + (preyIdx >= 0 ? 6 : 0)
        )
      );
      const estPayback = (cls: RoverClass): number => {
        const cost = getClassStats(cfg, cls).cost;
        if (cls === 'CARRIER') {
          const farMiners = view.myRovers.filter(
            (r) => r.cls === 'MINER' && homeDist[r.y * this.W + r.x] >= 7 && homeDist[r.y * this.W + r.x] < INF
          ).length;
          if (farMiners < 3 || counts.CARRIER * 3 >= counts.MINER || counts.CARRIER >= 6 || farOre < 420) return -1;
          const cap = this.cargoCap(view, 'CARRIER');
          const cycle = Math.max(15, medianOreD * 2 + 4);
          return Math.max(0, (rem - 10) / cycle) * cap * 0.7 - cost;
        }
        const rate = Math.max(1, this.mineRate(view, cls));
        const cap = this.cargoCap(view, cls);
        const mineTurns = Math.ceil(cap / rate);
        const travel = Math.max(3, nearestOreD + Math.trunc(nRovers / 7));
        const usable = rem - 3;
        const stdAllowedOnDepleted = cls === 'STANDARD' && preyIdx >= 0 && rem >= 55 && bank >= 200;
        if (usable <= travel + 4 || (totalOre < 110 && frontierCells.length === 0 && !stdAllowedOnDepleted)) return -1;
        let exp = (usable / (2 * travel + mineTurns)) * cap * 0.85;
        if (cls === 'SCOUT') exp += (counts.SCOUT === 0 && rem >= 80 ? 130 : 0) + nearbyCoins * 0.65;
        if (cls === 'STANDARD' && preyIdx >= 0 && rem >= 40 && counts.MINER >= 2 && (totalOre >= 120 || bank >= 200 || nearbyCoins >= 60)) {
          exp += 75 + (drainable ? 65 : 0) + Math.min(80, nearbyCoins * 0.4);
        }
        return exp - cost;
      };

      const candidates: Array<{ cls: RoverClass; score: number }> = [];
      if (counts.SCOUT === 0 && rem >= 85 && nRovers < maxUseful) {
        candidates.push({ cls: 'SCOUT', score: estPayback('SCOUT') + 150 });
      } else if (counts.SCOUT < 2 && this.N >= 1100 && rem >= 130 && nRovers >= 6 && nRovers < maxUseful) {
        candidates.push({ cls: 'SCOUT', score: estPayback('SCOUT') + 20 });
      }
      if (nRovers < maxUseful) {
        let minerScore = estPayback('MINER');
        let stdScore = estPayback('STANDARD');
        const carrierScore = estPayback('CARRIER');
        if (counts.MINER < 3) {
          minerScore += 135;
        } else {
          const ecoSurge = drillLv >= 2 && (weaponLv >= 1 || bank >= 600);
          const targetArmy =
            preyIdx >= 0 && rem >= 45
              ? ecoSurge
                ? Math.min(16, 8 + weaponLv * 3 + armorLv * 2)
                : Math.min(11, 6 + armorLv * 2)
              : 2;
          const keepLateFloor = rem < 65 && counts.STANDARD >= 6 && bank < 240;
          if (counts.MINER < 5 && totalOre >= 700 && counts.STANDARD >= 3) {
            minerScore += 65;
          }
          if (counts.STANDARD < targetArmy && !keepLateFloor && (totalOre >= 120 || bank >= 220)) {
            stdScore += (preyBank < 400 ? 175 : ecoSurge ? 145 : 115) + (this.combatPressure >= 4 ? 30 : 0);
          }
          if (counts.MINER >= (ecoSurge ? 6 : 5) && preyIdx >= 0) minerScore -= 45;
        }
        candidates.push({ cls: 'MINER', score: minerScore });
        candidates.push({ cls: 'STANDARD', score: stdScore });
        candidates.push({ cls: 'CARRIER', score: carrierScore });
      }
      if (counts.SCOUT < 2 && rem >= 8 && rem < 45 && nearbyCoins >= 95) {
        candidates.push({ cls: 'SCOUT', score: nearbyCoins - getClassStats(cfg, 'SCOUT').cost });
      }
      candidates.sort((a, b) => b.score - a.score);
      if (candidates.length > 0) {
        const best = candidates[0];
        const minMargin = rem >= 70 ? 20 : 45;
        if (best.score >= minMargin && bank >= getClassStats(cfg, best.cls).cost) {
          chosenSpawn = best.cls;
        } else if (
          counts.MINER === 0 &&
          counts.SCOUT === 0 &&
          bank < cfg.miner_cost &&
          bank >= cfg.scout_cost &&
          rem >= 85
        ) {
          chosenSpawn = 'SCOUT';
        }
      }
    }

    if (chosenUpgrade) {
      const upCost = getUpgradeCost(cfg, view.players[view.me].levels[chosenUpgrade] + 1);
      if (chosenSpawn && bank < upCost + getClassStats(cfg, chosenSpawn).cost) {
        if ((chosenUpgrade === 'DRILL' && counts.MINER + counts.STANDARD >= 4) || (combatUpStage && (chosenUpgrade === 'WEAPON' || chosenUpgrade === 'ARMOR'))) {
          chosenSpawn = null;
        } else {
          chosenUpgrade = null;
        }
      }
      if (chosenUpgrade) bank -= upCost;
    }
    if (
      !chosenUpgrade &&
      chosenSpawn &&
      counts.MINER >= 3 &&
      counts.STANDARD >= 2 &&
      (preyArmorLv > armorLv || preyWeaponLv > weaponLv) &&
      rem >= 60
    ) {
      const nextLv = Math.min(armorLv, weaponLv) + 1;
      const neededCost = getUpgradeCost(cfg, nextLv);
      if (bank >= 100 && bank < neededCost + 30) {
        chosenSpawn = null;
      }
    }
    if (chosenSpawn && bank < getClassStats(cfg, chosenSpawn).cost) {
      chosenSpawn = null;
    }
    if (chosenSpawn) {
      bank -= getClassStats(cfg, chosenSpawn).cost;
    }

    const acted = new Set<number>();
    const moved = new Set<number>();
    const oreReserved = new Int32Array(this.N);
    const coinReserved = new Uint8Array(this.N);

    const moveByDir = (r: Rover, d: number): boolean => {
      if (r.stuck || d < 0 || d > 3) return false;
      const nx = r.x + DX[d];
      const ny = r.y + DY[d];
      if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) return false;
      const ri = r.y * this.W + r.x;
      const ni = ny * this.W + nx;
      if (this.tile[ni] === '#' || this.tile[ni] === 'H' || blockedMask[ni]) return false;
      const pe = this.portalExit[ni];
      if (pe >= 0 && blockedMask[pe]) return false;
      blockedMask[ri] = 0;
      blockedMask[ni] = 1;
      if (pe >= 0) blockedMask[pe] = 1;
      acts.set(r.id, { kind: 'M', dir: d });
      acted.add(r.id);
      moved.add(r.id);
      return true;
    };

    const goHome = (r: Rover, field?: { distArr: Int32Array; firstDir: Int8Array }): boolean => {
      if (r.stuck) return false;
      const ri = r.y * this.W + r.x;
      if (manhattan(r.x, r.y, hx, hy) <= dr) return false;
      let bestDir = -1;
      let bestScore = INF;
      for (let d = 0; d < 4; d++) {
        const nx = r.x + DX[d];
        const ny = r.y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const ni = ny * this.W + nx;
        if (blockedMask[ni] || inTurret[ni] || this.tile[ni] === '#' || this.tile[ni] === 'H') continue;
        const pe = this.portalExit[ni];
        if (pe >= 0 && (blockedMask[pe] || inTurret[pe])) continue;
        const land = pe >= 0 ? pe : ni;
        const hd = homeDist[land];
        if (hd < homeDist[ri] && hd < bestScore) {
          bestScore = hd;
          bestDir = d;
        }
      }
      if (bestDir >= 0) return moveByDir(r, bestDir);
      if (pastBudget()) return false;

      const pf = field ?? this.pathField(ri, blockedMask, inTurret, null, null);
      let bestTarget = -1;
      let bestD = INF;
      for (let dy = -dr; dy <= dr; dy++) {
        const ny = hy + dy;
        if (ny < 0 || ny >= this.H) continue;
        for (let dx = -dr; dx <= dr; dx++) {
          const nx = hx + dx;
          if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= dr) {
            const ci = ny * this.W + nx;
            if (pf.distArr[ci] < bestD && pf.firstDir[ci] >= 0) {
              bestD = pf.distArr[ci];
              bestTarget = ci;
            }
          }
        }
      }
      if (bestTarget >= 0) return moveByDir(r, pf.firstDir[bestTarget]);
      return false;
    };

    const pickFromScores = (
      r: Rover,
      targets: Array<{ idx: number; score: number }>,
      pf: { distArr: Int32Array; firstDir: Int8Array },
      reserveOreAmount = 0,
      markCoin = false
    ): boolean => {
      let bestTarget = -1;
      let bestVal = -INF;
      for (const item of targets) {
        const d = pf.distArr[item.idx];
        if (d >= INF || pf.firstDir[item.idx] < 0) continue;
        const val = item.score / (d + 2);
        if (val > bestVal) {
          bestVal = val;
          bestTarget = item.idx;
        }
      }
      if (bestTarget < 0) return false;
      if (reserveOreAmount > 0) oreReserved[bestTarget] += reserveOreAmount;
      if (markCoin) coinReserved[bestTarget] = 1;
      return moveByDir(r, pf.firstDir[bestTarget]);
    };

    // Phase 1: Relative-Strength Combat (Focus-fire weaker targets first, avoid losing trades)
    const enemyHpLeft = new Map<number, number>();
    for (const e of view.enemies) enemyHpLeft.set(e.id, e.hp);

    const reach = (e: Rover) =>
      view.myRovers.filter((r) => !acted.has(r.id) && manhattan(r.x, r.y, e.x, e.y) <= atkRange);

    const fireAt = (r: Rover, e: Rover) => {
      const dmg = this.atkDmg(view, r.cls, view.me);
      acts.set(r.id, { kind: 'A', target: e.id });
      acted.add(r.id);
      enemyHpLeft.set(e.id, (enemyHpLeft.get(e.id) ?? e.hp) - dmg);
    };

    // Pass 1A: Guaranteed kills prioritized by coin drop value (cargo + salvage), weaker/lower HP, and vault safety
    const sortedEnemies = [...view.enemies].sort((a, b) => {
      const salvageA = Math.trunc((getClassStats(cfg, a.cls).cost * cfg.salvage_pct) / 100);
      const salvageB = Math.trunc((getClassStats(cfg, b.cls).cost * cfg.salvage_pct) / 100);
      const scoreA =
        (a.cargo + salvageA) * 2.5 -
        a.hp * 0.4 +
        (a.owner === preyIdx ? 40 : 0) +
        (manhattan(a.x, a.y, hx, hy) <= 6 ? 120 : 0);
      const scoreB =
        (b.cargo + salvageB) * 2.5 -
        b.hp * 0.4 +
        (b.owner === preyIdx ? 40 : 0) +
        (manhattan(b.x, b.y, hx, hy) <= 6 ? 120 : 0);
      return scoreB - scoreA;
    });
    for (const e of sortedEnemies) {
      const attackers = reach(e).sort((a, b) => {
        // Prefer strongest attackers relative to target so fewer hits are needed
        const cmpA = this.compareStrength(view, a, e).edge;
        const cmpB = this.compareStrength(view, b, e).edge;
        return cmpB - cmpA;
      });
      const ehp = enemyHpLeft.get(e.id) ?? e.hp;
      const total = attackers.reduce((s, r) => s + this.atkDmg(view, r.cls, view.me), 0);
      if (total < ehp) continue;
      for (const r of attackers) {
        if ((enemyHpLeft.get(e.id) ?? 0) <= 0) break;
        fireAt(r, e);
      }
    }

    // Pass 1B: Self-vs-Target comparison — prioritize weaker targets first, support gang-up focus fire & equal duels
    const candidates1B: Array<{ r: Rover; e: Rover; priority: number }> = [];
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.cls !== 'STANDARD') continue;
      const myDmg = this.atkDmg(view, r.cls, view.me);
      let bestE: Rover | null = null;
      let bestPrio = -INF;
      for (const e of view.enemies) {
        if (manhattan(r.x, r.y, e.x, e.y) > atkRange) continue;
        const ehp = enemyHpLeft.get(e.id) ?? 0;
        if (ehp <= 0) continue;
        const eDmg = this.atkDmg(view, e.cls, e.owner);
        const cmp = this.compareStrength(view, r, { ...e, hp: ehp });
        const finishes = ehp <= myDmg;
        const nearHomeOrPrey =
          manhattan(e.x, e.y, hx, hy) <= 6 || (evx >= 0 && manhattan(e.x, e.y, evx, evy) <= 3);
        const gangDmg = reach(e).reduce((sum, ally) => sum + this.atkDmg(view, ally.cls, view.me), 0);
        const gangOrEqualWin =
          r.hp > eDmg &&
          (cmp.turnsToKill <= cmp.turnsToDie ||
            gangDmg > eDmg * 1.4 ||
            reach(e).filter((a) => a.cls === 'STANDARD').length >= 2);
        let hasEscape = !r.stuck;
        if (hasEscape) {
          hasEscape = false;
          for (let d = 0; d < 4; d++) {
            const nx = r.x + DX[d];
            const ny = r.y + DY[d];
            if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
            const ni = ny * this.W + nx;
            if (
              this.tile[ni] !== '#' &&
              this.tile[ni] !== 'H' &&
              !blockedMask[ni] &&
              !inTurret[ni] &&
              threatAt[ni] < threatAt[r.y * this.W + r.x]
            ) {
              hasEscape = true;
              break;
            }
          }
        }
        if (!(finishes || (cmp.isWeaker && r.hp > eDmg) || nearHomeOrPrey || gangOrEqualWin || !hasEscape)) {
          continue;
        }
        if (r.cargo > 48 && !finishes && !nearHomeOrPrey) continue;
        const salvage = Math.trunc((getClassStats(cfg, e.cls).cost * cfg.salvage_pct) / 100);
        const tier = finishes ? 5000 : cmp.isWeaker ? 2500 : gangOrEqualWin ? 1200 : 400;
        const prio =
          tier +
          cmp.edge +
          (e.cargo + salvage) * 2 -
          ehp * 0.5 +
          (nearHomeOrPrey ? 250 : 0);
        if (prio > bestPrio) {
          bestPrio = prio;
          bestE = e;
        }
      }
      if (bestE) candidates1B.push({ r, e: bestE, priority: bestPrio });
    }
    candidates1B.sort((a, b) => b.priority - a.priority);
    for (const c of candidates1B) {
      if (acted.has(c.r.id)) continue;
      const ehp = enemyHpLeft.get(c.e.id) ?? 0;
      if (ehp <= 0) continue;
      fireAt(c.r, c.e);
    }

    // Phase 2: Endgame forced return
    const endgameRovers = [...view.myRovers].sort(
      (a, b) => homeDist[a.y * this.W + a.x] - homeDist[b.y * this.W + b.x]
    );
    for (const r of endgameRovers) {
      if (acted.has(r.id) || r.cargo <= 0) continue;
      const hd = homeDist[r.y * this.W + r.x];
      if (hd < INF && Math.trunc((hd * 5) / 4) + 3 >= rem) {
        goHome(r);
      }
    }

    // Phase 3: Scouts (Bootstrap mining to unlock first MINER when needed, otherwise coins/scan/explore/mine)
    const needBootstrapEco = counts.MINER === 0 && bank < cfg.miner_cost;
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.cls !== 'SCOUT') continue;
      const cap = this.cargoCap(view, 'SCOUT');
      const room = cap - r.cargo;
      if (
        (r.cargo >= cap - 4 || (needBootstrapEco && r.cargo > 0 && bank + r.cargo >= cfg.miner_cost)) &&
        rem > 2 &&
        goHome(r)
      ) {
        continue;
      }

      const sr = cfg.scan_radius;
      if (
        !needBootstrapEco &&
        counts.MINER >= 1 &&
        view.turn - this.lastScanTurn >= 10 &&
        bank >= cfg.scan_cost + 95 &&
        rem >= 35 &&
        this.scannedAt.every(([sx, sy]) => manhattan(r.x, r.y, sx, sy) > sr)
      ) {
        let unverified = 0;
        for (let dy = -sr; dy <= sr; dy++) {
          const ny = r.y + dy;
          if (ny < 0 || ny >= this.H) continue;
          for (let dx = -sr; dx <= sr; dx++) {
            const nx = r.x + dx;
            if (nx >= 0 && nx < this.W && inRadius(dx, dy, sr)) {
              const pi = ny * this.W + nx;
              if (!this.safe[pi] && this.tile[pi] !== '#' && this.tile[pi] !== '~' && this.tile[pi] !== 'P') unverified++;
            }
          }
        }
        if (unverified >= 16) {
          acts.set(r.id, { kind: 'R' });
          bank -= cfg.scan_cost;
          this.lastScanTurn = view.turn;
          this.scannedAt.push([r.x, r.y]);
          for (let dy = -sr; dy <= sr; dy++) {
            const ny = r.y + dy;
            if (ny < 0 || ny >= this.H) continue;
            for (let dx = -sr; dx <= sr; dx++) {
              const nx = r.x + dx;
              if (nx >= 0 && nx < this.W && inRadius(dx, dy, sr)) {
                const pi = ny * this.W + nx;
                if (this.tile[pi] !== 'H') this.safe[pi] = 1;
              }
            }
          }
          acted.add(r.id);
          continue;
        }
      }

      if (r.stuck) continue;
      if (pastBudget()) {
        if (r.cargo > 0 && goHome(r)) continue;
        if (room > 0 && this.ore[r.y * this.W + r.x] > 0) {
          acts.set(r.id, { kind: 'X' });
          acted.add(r.id);
        }
        continue;
      }
      const ri = r.y * this.W + r.x;
      const pf = this.pathField(ri, blockedMask, inTurret, dangerMask, null);
      if (room > 0 && coinCells.length > 0) {
        const coinScores = coinCells
          .filter((ci) => !blockedMask[ci] && !coinReserved[ci] && !dangerMask[ci] && manhattan(r.x, r.y, ci % this.W, Math.trunc(ci / this.W)) <= 14)
          .map((ci) => ({ idx: ci, score: Math.min(this.coins[ci], room) * 6.0 }));
        if (pickFromScores(r, coinScores, pf, 0, true)) continue;
      }
      if (needBootstrapEco) {
        if (room > 0 && this.ore[ri] > 0 && (this.tile[ri] !== '~' || this.ore[ri] >= this.mineRate(view, 'SCOUT'))) {
          acts.set(r.id, { kind: 'X' });
          acted.add(r.id);
          continue;
        }
        if (room > 0 && oreCells.length > 0) {
          const oreScores = oreCells
            .filter((oi) => !blockedMask[oi] && this.ore[oi] - oreReserved[oi] > 0 && !dangerMask[oi])
            .map((oi) => {
              const hd = homeDist[oi] < INF ? homeDist[oi] : 25;
              const oilPen = this.tile[oi] === '~' ? 0.45 : 1.0;
              return { idx: oi, score: ((Math.min(this.ore[oi] - oreReserved[oi], room) * 3 + 40) * oilPen) / (1 + 0.1 * hd) };
            });
          if (pickFromScores(r, oreScores, pf, Math.min(room, this.mineRate(view, 'SCOUT') * 2))) continue;
        }
      }
      if (frontierCells.length > 0) {
        const expScores = frontierCells
          .filter((f) => !blockedMask[f.idx] && !dangerMask[f.idx])
          .map((f) => ({ idx: f.idx, score: 45 + f.unk * 16 - f.cd * 0.55 }));
        if (pickFromScores(r, expScores, pf)) continue;
      }
      if (room > 0 && this.ore[ri] > 0) {
        acts.set(r.id, { kind: 'X' });
        acted.add(r.id);
      } else if (room > 0 && oreCells.length > 0) {
        const oreScores = oreCells
          .filter((oi) => !blockedMask[oi] && this.ore[oi] - oreReserved[oi] > 0 && !dangerMask[oi])
          .map((oi) => ({ idx: oi, score: this.ore[oi] - oreReserved[oi] }));
        pickFromScores(r, oreScores, pf, Math.min(room, this.mineRate(view, 'SCOUT') * 2));
      }
    }

    // Phase 4: Carriers
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.cls !== 'CARRIER') continue;
      const cap = this.cargoCap(view, 'CARRIER');
      const room = cap - r.cargo;
      if ((r.cargo >= Math.trunc((cap * 7) / 10) || (r.cargo > 0 && rem <= 20)) && goHome(r)) continue;

      const adjLoadedMiner = view.myRovers.some(
        (m) => m.cls === 'MINER' && m.cargo >= 18 && manhattan(r.x, r.y, m.x, m.y) <= xferRange
      );
      if (adjLoadedMiner && room >= 18) {
        acted.add(r.id);
        continue;
      }
      if (r.stuck) continue;
      if (pastBudget()) {
        if (r.cargo > 0) goHome(r);
        continue;
      }
      const ri = r.y * this.W + r.x;
      const pf = this.pathField(ri, blockedMask, inTurret, dangerMask, null);

      if (room > 0 && coinCells.length > 0) {
        const coinScores = coinCells
          .filter(
            (ci) =>
              this.coins[ci] >= 8 &&
              !blockedMask[ci] &&
              !coinReserved[ci] &&
              !dangerMask[ci] &&
              manhattan(r.x, r.y, ci % this.W, Math.trunc(ci / this.W)) <= 13
          )
          .map((ci) => ({ idx: ci, score: Math.min(this.coins[ci], room) * 5.5 }));
        if (pickFromScores(r, coinScores, pf, 0, true)) continue;
      }

      const minerTargets = new Map<number, number>();
      for (const m of view.myRovers) {
        if (m.cls === 'MINER' && m.cargo > 0) {
          for (let d = 0; d < 4; d++) {
            const nx = m.x + DX[d];
            const ny = m.y + DY[d];
            if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
            const ni = ny * this.W + nx;
            if (this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !blockedMask[ni] && !inTurret[ni] && !dangerMask[ni]) {
              const val = m.cargo + 25;
              if (val > (minerTargets.get(ni) ?? 0)) minerTargets.set(ni, val);
            }
          }
        }
      }
      if (minerTargets.size > 0) {
        const items = Array.from(minerTargets.entries()).map(([idx, score]) => ({ idx, score }));
        if (pickFromScores(r, items, pf)) continue;
      }
      if (r.cargo > 0) goHome(r, pf);
    }

    // Phase 5: Miners & Weak-Prey Coin-Collector Hunters (STANDARD)
    const stationaryCarriers = view.myRovers.filter(
      (c) => c.cls === 'CARRIER' && !moved.has(c.id) && c.cargo < this.cargoCap(view, 'CARRIER')
    );
    const carrierRoom = new Map<number, number>();
    for (const c of stationaryCarriers) {
      carrierRoom.set(c.id, this.cargoCap(view, 'CARRIER') - c.cargo);
    }
    const workers = view.myRovers
      .filter((r) => !acted.has(r.id))
      .sort((a, b) => {
        const fullA = a.cargo >= this.cargoCap(view, a.cls) ? 0 : 1;
        const fullB = b.cargo >= this.cargoCap(view, b.cls) ? 0 : 1;
        if (fullA !== fullB) return fullA - fullB;
        const hdA = homeDist[a.y * this.W + a.x];
        const hdB = homeDist[b.y * this.W + b.x];
        if (hdA !== hdB) return hdA - hdB;
        return b.cargo - a.cargo;
      });

    const designatedRaiderIds = new Set<number>();
    const patrolReserved = new Uint8Array(this.N);
    let raiderAssigned =
      evIdx >= 0 && view.myRovers.some((mr) => mr.cls === 'STANDARD' && mr.y * this.W + mr.x === evIdx);
    if (siegeReady && evIdx >= 0) {
      const raiderCands: Array<{ id: number; d: number }> = [];
      for (const mr of view.myRovers) {
        if (acted.has(mr.id) || mr.stuck || mr.cls !== 'STANDARD') continue;
        const mCap = this.cargoCap(view, 'STANDARD');
        if (mr.hp <= cfg.turret_damage * 3 + 12 || mr.cargo >= mCap) continue;
        if (preyBank >= minSpawn && mCap - mr.cargo < Math.min(20, cfg.raid_rate)) continue;
        raiderCands.push({ id: mr.id, d: manhattan(mr.x, mr.y, evx, evy) });
      }
      raiderCands.sort((a, b) => a.d - b.d);
      const slots = raiderAssigned ? 1 : 2;
      for (let i = 0; i < Math.min(slots, raiderCands.length); i++) {
        designatedRaiderIds.add(raiderCands[i].id);
      }
    }

    // Pre-assign dropped coin tiles to the nearest eligible worker (so home miners don't steal coins from nearby hunters)
    const assignedCoinCell = new Map<number, number>();
    if (coinCells.length > 0) {
      const coinPairs: Array<{ rId: number; ci: number; dist: number; coins: number }> = [];
      for (const r of workers) {
        if (acted.has(r.id) || r.stuck || designatedRaiderIds.has(r.id)) continue;
        const cap = this.cargoCap(view, r.cls);
        const room = cap - r.cargo;
        const returnThresh = r.cls === 'STANDARD' ? Math.trunc(cap * 0.65) : cap;
        if (room <= 0 || r.cargo >= returnThresh) continue;
        const ri = r.y * this.W + r.x;
        const localThreat = threatAt[ri] + (preyTurretZone[ri] ? cfg.turret_damage : 0);
        if (localThreat > 0 && r.hp < r.maxHp * LOW_HP_FRAC) continue;
        const coinRad = r.cls === 'STANDARD' ? 14 : 13;
        for (const ci of coinCells) {
          if (blockedMask[ci] || coinReserved[ci]) continue;
          if (r.cls !== 'STANDARD' && dangerMask[ci]) continue;
          const cxTile = ci % this.W;
          const cyTile = Math.trunc(ci / this.W);
          const dist = manhattan(r.x, r.y, cxTile, cyTile);
          if (dist <= coinRad) {
            coinPairs.push({
              rId: r.id,
              ci,
              dist: dist + (r.cls === 'STANDARD' ? 0 : 0.5),
              coins: Math.min(this.coins[ci], room),
            });
          }
        }
      }
      coinPairs.sort((a, b) => (a.dist !== b.dist ? a.dist - b.dist : b.coins - a.coins));
      for (const p of coinPairs) {
        if (assignedCoinCell.has(p.rId) || coinReserved[p.ci]) continue;
        assignedCoinCell.set(p.rId, p.ci);
        coinReserved[p.ci] = 1;
      }
    }

    for (const r of workers) {
      if (acted.has(r.id)) continue;
      const ri = r.y * this.W + r.x;
      const cap = this.cargoCap(view, r.cls);
      const rate = this.mineRate(view, r.cls);
      const room = cap - r.cargo;

      // Survival retreat / kiting when facing a strictly stronger enemy, outnumbered pack, or fatal local threat
      const localThreat = threatAt[ri] + (preyTurretZone[ri] ? cfg.turret_damage : 0);
      const localEnemyStd =
        r.cls === 'STANDARD'
          ? view.enemies.filter((e) => e.cls === 'STANDARD' && manhattan(e.x, e.y, r.x, r.y) <= 3).length
          : 0;
      const localFriendlyStd =
        r.cls === 'STANDARD'
          ? view.myRovers.filter((a) => a.cls === 'STANDARD' && manhattan(a.x, a.y, r.x, r.y) <= 3).length
          : 0;
      const adjStrongerEnemy =
        r.cls === 'STANDARD' &&
        localFriendlyStd <= localEnemyStd &&
        view.enemies.some((e) => {
          if (e.cls !== 'STANDARD' || manhattan(e.x, e.y, r.x, r.y) > atkRange + 1) return false;
          const cmp = this.compareStrength(view, r, e);
          return cmp.turnsToDie < cmp.turnsToKill;
        });
      const outnumbered =
        r.cls === 'STANDARD' &&
        localThreat > 0 &&
        localEnemyStd > localFriendlyStd &&
        !siegeReady &&
        manhattan(r.x, r.y, hx, hy) > 8;
      const nearStrongerInRange =
        r.cls === 'STANDARD' &&
        localThreat > 0 &&
        adjStrongerEnemy &&
        manhattan(r.x, r.y, hx, hy) > 6;
      const lowHpStd =
        r.cls === 'STANDARD' &&
        (localThreat >= r.hp ||
          (r.hp < r.maxHp * LOW_HP_FRAC && r.hp <= localThreat * 2) ||
          (preyTurretZone[ri] && r.hp <= cfg.turret_damage * 2 + 10) ||
          nearStrongerInRange ||
          outnumbered);
      if (
        localThreat > 0 &&
        (lowHpStd ||
          (r.cls !== 'STANDARD' && (r.hp <= localThreat * 2 || r.cargo >= 18 || localThreat >= 20)))
      ) {
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DX[d];
          const ny = r.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          if (
            this.tile[ni] !== '#' &&
            this.tile[ni] !== 'H' &&
            !blockedMask[ni] &&
            !inTurret[ni] &&
            threatAt[ni] < threatAt[ri]
          ) {
            moveByDir(r, d);
            break;
          }
        }
        if (acted.has(r.id)) continue;
        if (goHome(r)) continue;
      }

      // Park on prey's vault to steal raid_rate and block opponent spawns
      if (
        r.cls === 'STANDARD' &&
        ri === evIdx &&
        preyIdx >= 0 &&
        r.hp > cfg.turret_damage * 2 + 10 &&
        ((preyBank > 0 && room > 0) || preyBank < minSpawn || threatAt[ri] === 0)
      ) {
        if (!(room <= 0 && preyBank >= minSpawn)) {
          acted.add(r.id);
          raiderAssigned = true;
          continue;
        }
      }

      // Hand off to stationary carrier
      if (r.cls === 'MINER' && r.cargo >= Math.min(cap, Math.max(20, rate * 2))) {
        const buddy = stationaryCarriers.find(
          (c) =>
            manhattan(r.x, r.y, c.x, c.y) <= xferRange &&
            (carrierRoom.get(c.id) ?? 0) >= Math.min(20, r.cargo)
        );
        if (buddy) {
          acts.set(r.id, { kind: 'T', target: buddy.id });
          carrierRoom.set(buddy.id, Math.max(0, (carrierRoom.get(buddy.id) ?? 0) - r.cargo));
          acted.add(r.id);
          continue;
        }
      }

      const isDesignatedRaider = designatedRaiderIds.has(r.id);
      // Early game deposit coins quickly to fund MINER/DRILL; late game hold front line longer to raid/push
      const returnThreshold =
        r.cls === 'STANDARD' ? Math.trunc(cap * (counts.MINER >= 3 ? 0.85 : 0.65)) : cap;
      if (
        r.cargo >= cap ||
        (!isDesignatedRaider &&
          (r.cargo >= returnThreshold || (r.cargo > 0 && room < Math.max(3, Math.trunc(rate * 0.55)))))
      ) {
        if (goHome(r)) continue;
      }

      let avoidD: Uint8Array | null = r.cls !== 'STANDARD' ? dangerMask : null;
      if (r.cls === 'STANDARD' && !siegeReady && view.enemies.length > 0) {
        let hasStrongThreat = false;
        const stdAvoid = new Uint8Array(this.N);
        for (const e of view.enemies) {
          if (e.cls !== 'STANDARD') continue;
          const cmp = this.compareStrength(view, r, e);
          if (cmp.turnsToDie < cmp.turnsToKill) {
            const alliesNearE = view.myRovers.filter(
              (a) => a.id !== r.id && a.cls === 'STANDARD' && manhattan(a.x, a.y, e.x, e.y) <= 3
            ).length;
            if (alliesNearE === 0) {
              hasStrongThreat = true;
              for (let dy = -atkRange; dy <= atkRange; dy++) {
                const ny = e.y + dy;
                if (ny < 0 || ny >= this.H) continue;
                const remDx = atkRange - Math.abs(dy);
                for (let dx = -remDx; dx <= remDx; dx++) {
                  const nx = e.x + dx;
                  if (nx >= 0 && nx < this.W) stdAvoid[ny * this.W + nx] = 1;
                }
              }
            }
          }
        }
        if (hasStrongThreat && !stdAvoid[ri]) avoidD = stdAvoid;
      }
      const canEnterPreyTurret =
        r.cls === 'STANDARD' &&
        siegeReady &&
        r.hp > cfg.turret_damage * 3 + 12 &&
        (isDesignatedRaider ? room > 0 || preyBank < minSpawn : r.cargo < Math.trunc(cap * 0.85));
      const unitTurretMask = canEnterPreyTurret ? inOtherTurret : inTurret;
      const softTurret = canEnterPreyTurret ? preyTurretZone : null;

      if (pastBudget()) {
        if (!r.stuck && r.cargo > 0 && goHome(r)) continue;
        if (rate > 0 && room > 0 && this.ore[ri] > 0) {
          acts.set(r.id, { kind: 'X' });
          acted.add(r.id);
        }
        continue;
      }
      const pf = this.pathField(ri, blockedMask, unitTurretMask, avoidD, softTurret);

      // Vanguard Raiders drive onto prey's vault
      if (!r.stuck && isDesignatedRaider && evIdx >= 0 && canEnterPreyTurret) {
        if (!raiderAssigned && !blockedMask[evIdx] && this.tile[evIdx] !== '#' && this.tile[evIdx] !== 'H') {
          if (pickFromScores(r, [{ idx: evIdx, score: 340 }], pf)) {
            raiderAssigned = true;
            continue;
          }
        } else if (blockedMask[evIdx]) {
          const adjVault: Array<{ idx: number; score: number }> = [];
          for (let d = 0; d < 4; d++) {
            const nx = evx + DX[d];
            const ny = evy + DY[d];
            if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H) {
              const ni = ny * this.W + nx;
              if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !unitTurretMask[ni]) {
                adjVault.push({ idx: ni, score: 310 });
              }
            }
          }
          if (adjVault.length > 0 && pickFromScores(r, adjVault, pf)) {
            continue;
          }
        }
      }

      // Priority Coin Pickup: collect coins dropped by defeated rovers to fund upgrades
      if (!r.stuck && room > 0 && coinCells.length > 0) {
        const preAssignedCi = assignedCoinCell.get(r.id);
        if (preAssignedCi !== undefined && !blockedMask[preAssignedCi]) {
          if (pickFromScores(r, [{ idx: preAssignedCi, score: Math.min(this.coins[preAssignedCi], room) * 6.5 + 100 }], pf, 0, true)) {
            continue;
          }
        }
        const coinRad = r.cls === 'STANDARD' ? 14 : 13;
        const coinScores = coinCells
          .filter(
            (ci) =>
              !blockedMask[ci] &&
              !coinReserved[ci] &&
              (!avoidD || !avoidD[ci]) &&
              manhattan(r.x, r.y, ci % this.W, Math.trunc(ci / this.W)) <= coinRad
          )
          .map((ci) => ({ idx: ci, score: Math.min(this.coins[ci], room) * 6.5 + 30 }));
        if (pickFromScores(r, coinScores, pf, 0, true)) continue;
      }

      // Local base defense against threats near home
      if (!r.stuck && r.cls === 'STANDARD' && preyThreatening && r.cargo < Math.trunc(cap * 0.75) && r.hp >= r.maxHp * LOW_HP_FRAC) {
        const defScores: Array<{ idx: number; score: number }> = [];
        for (const e of view.enemies) {
          if (manhattan(e.x, e.y, hx, hy) > 10) continue;
          const cmp = this.compareStrength(view, r, e);
          for (let d = 0; d < 4; d++) {
            const nx = e.x + DX[d];
            const ny = e.y + DY[d];
            if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H) {
              const ni = ny * this.W + nx;
              if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !inTurret[ni]) {
                defScores.push({ idx: ni, score: (cmp.isWeaker ? 240 : 160) + e.cargo * 2.5 });
              }
            }
          }
        }
        if (defScores.length > 0 && pickFromScores(r, defScores, pf)) continue;
      }

      // Weak-Prey Hunter-Killer: compare each enemy to `r` itself, intercept moving attackers, and deploy Turn 1 along shortest route
      if (!r.stuck && r.cls === 'STANDARD' && huntReady && r.cargo < Math.trunc(cap * 0.8) && r.hp >= r.maxHp * LOW_HP_FRAC) {
        const weakHuntScores: Array<{ idx: number; score: number }> = [];
        const fallbackHuntScores: Array<{ idx: number; score: number }> = [];
        for (const e of view.enemies) {
          const ei = e.y * this.W + e.x;
          if (unitTurretMask[ei]) continue;
          const cmp = this.compareStrength(view, r, e);
          const isPrey = e.owner === preyIdx;
          const sighting = this.enemySightings.get(e.id);
          const movingTowardHome =
            sighting &&
            (sighting.dx * (hx - e.x) + sighting.dy * (hy - e.y) > 0 ||
              (preyDist && preyDist[ei] < INF && homeDist[ei] + preyDist[ei] <= shortestRouteLen + 4));
          const clsBonus = e.cls === 'MINER' ? 110 : e.cls === 'CARRIER' ? 85 : e.cls === 'SCOUT' ? 65 : 30;
          const baseHunt =
            180 +
            (isPrey ? 60 : 0) +
            (movingTowardHome ? 55 : 0) +
            clsBonus +
            Math.max(0, cmp.edge) * 0.8 +
            e.cargo * 3 +
            Math.max(0, e.maxHp - e.hp);
          for (let d = 0; d < 4; d++) {
            const nx = e.x + DX[d];
            const ny = e.y + DY[d];
            if (nx >= 0 && ny >= 0 && nx < this.W && ny < this.H) {
              const ni = ny * this.W + nx;
              if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !unitTurretMask[ni]) {
                if (cmp.isWeaker) {
                  weakHuntScores.push({ idx: ni, score: baseHunt });
                } else {
                  // Only gang up on stronger enemies when multiple friendly STANDARDs are nearby
                  const nearbyAllies = view.myRovers.filter(
                    (a) => a.id !== r.id && a.cls === 'STANDARD' && manhattan(a.x, a.y, e.x, e.y) <= 4
                  ).length;
                  if (nearbyAllies >= 1) {
                    fallbackHuntScores.push({ idx: ni, score: baseHunt * 0.65 });
                  }
                }
              }
            }
          }
        }
        if (weakHuntScores.length > 0 && pickFromScores(r, weakHuntScores, pf)) continue;
        if (fallbackHuntScores.length > 0 && pickFromScores(r, fallbackHuntScores, pf)) continue;

        // Intercept moving enemies using vector extrapolation (prevPos -> curPos)
        if (this.enemySightings.size > 0) {
          const sightScores: Array<{ idx: number; score: number }> = [];
          for (const s of this.enemySightings.values()) {
            const projIdx = this.projectEnemyCell(s, unitTurretMask, 2);
            const fallbackIdx = s.y * this.W + s.x;
            const targetIdx = !blockedMask[projIdx] && !unitTurretMask[projIdx] ? projIdx : fallbackIdx;
            if (!blockedMask[targetIdx] && this.tile[targetIdx] !== '#' && this.tile[targetIdx] !== 'H' && !unitTurretMask[targetIdx]) {
              const cmp = this.compareStrength(view, r, s);
              const weakBonus = cmp.isWeaker ? 90 : 0;
              const incomingBonus = s.dx * (hx - s.x) + s.dy * (hy - s.y) > 0 ? 60 : 0;
              sightScores.push({
                idx: targetIdx,
                score: 145 + weakBonus + incomingBonus + s.cargo * 2.5 - (view.turn - s.turnSeen) * 6,
              });
            }
          }
          if (sightScores.length > 0 && pickFromScores(r, sightScores, pf)) continue;
        }

        // Fallback vault rush if primary Raider wasn't able to move onto evIdx
        if (
          canEnterPreyTurret &&
          !raiderAssigned &&
          evIdx >= 0 &&
          !blockedMask[evIdx] &&
          this.tile[evIdx] !== '#' &&
          this.tile[evIdx] !== 'H' &&
          (preyBank > 0 || view.enemies.length === 0)
        ) {
          if (pickFromScores(r, [{ idx: evIdx, score: 260 }], pf)) {
            raiderAssigned = true;
            continue;
          }
        }

        // Predictive Turn-1+ Shortest-Route Corridor Ambush & Push:
        // Send STANDARD rovers immediately along the symmetry-inferred shortest route to intercept opponents,
        // staging near mid-corridor when small squad and pushing onto enemy vault once reinforced / siegeReady.
        if (preyDist && evIdx >= 0 && shortestRouteLen < INF) {
          const corridorTargets: Array<{ idx: number; score: number }> = [];
          const minSafePreyDist = canEnterPreyTurret ? 1 : cfg.turret_range + 2;
          const ambushPreyDist = Math.max(cfg.turret_range + 4, Math.trunc(shortestRouteLen * 0.42));
          const stagePreyDist = canEnterPreyTurret
            ? 1
            : counts.STANDARD >= 4 || weaponLv > preyWeaponLv
              ? cfg.turret_range + 2
              : ambushPreyDist;
          const myPreyD = preyDist[ri];
          for (let ci = 0; ci < this.N; ci++) {
            if (blockedMask[ci] || patrolReserved[ci] || unitTurretMask[ci]) continue;
            const t = this.tile[ci];
            if (t === '#' || t === 'H') continue;
            const hd = homeDist[ci];
            const pd = preyDist[ci];
            if (hd <= dr || hd >= INF || pd >= INF) continue;
            if (pd < minSafePreyDist) continue;
            if (pf.distArr[ci] >= INF || pf.firstDir[ci] < 0) continue;
            const detour = hd + pd - shortestRouteLen;
            if (detour <= 3) {
              const stageDistErr = Math.abs(pd - stagePreyDist);
              const advanceBonus = myPreyD < INF && myPreyD > stagePreyDist && pd < myPreyD ? 45 : 0;
              const mirrorOreBonus = !this.directSeen[ci] && this.mirroredOre[ci] > 0 ? 15 : 0;
              const fogBonus = !this.directSeen[ci] ? 20 : 0;
              const sc =
                1000 -
                stageDistErr * 18 -
                detour * 22 -
                pf.distArr[ci] * 1.4 +
                advanceBonus +
                mirrorOreBonus +
                fogBonus;
              corridorTargets.push({ idx: ci, score: sc });
            }
          }
          if (corridorTargets.length > 0) {
            let bestC = corridorTargets[0];
            for (const item of corridorTargets) {
              if (item.score > bestC.score) bestC = item;
            }
            patrolReserved[bestC.idx] = 1;
            if (moveByDir(r, pf.firstDir[bestC.idx])) continue;
          }
        }

        // Sweep fog frontiers and stale tiles to locate weaker enemy rovers & dropped coins
        if (raiderAssigned || preyBank < minSpawn || siegeReady) {
          if (frontierCells.length > 0) {
            const sweepFrontiers = frontierCells
              .filter((f) => !blockedMask[f.idx] && !unitTurretMask[f.idx] && !patrolReserved[f.idx])
              .map((f) => {
                const fx = f.idx % this.W;
                const fy = Math.trunc(f.idx / this.W);
                const nearEnemySide = evx >= 0 ? Math.max(0, 40 - manhattan(fx, fy, evx, evy)) : 0;
                return { idx: f.idx, score: 65 + f.unk * 10 + nearEnemySide };
              });
            if (sweepFrontiers.length > 0) {
              const bestF = sweepFrontiers.reduce((a, b) =>
                b.score / (pf.distArr[b.idx] + 2) > a.score / (pf.distArr[a.idx] + 2) ? b : a
              );
              if (pf.distArr[bestF.idx] < INF && pf.firstDir[bestF.idx] >= 0) {
                patrolReserved[bestF.idx] = 1;
                if (moveByDir(r, pf.firstDir[bestF.idx])) continue;
              }
            }
          }
          const staleCells: Array<{ idx: number; score: number }> = [];
          for (let ci = 0; ci < this.N; ci++) {
            if (blockedMask[ci] || patrolReserved[ci] || unitTurretMask[ci]) continue;
            if (!this.directSeen[ci] || this.lastSeenTurn[ci] < 0) continue;
            const t = this.tile[ci];
            if (t === '#' || t === 'H' || t === '?') continue;
            if (pf.distArr[ci] >= INF || pf.firstDir[ci] < 0) continue;
            const age = view.turn - this.lastSeenTurn[ci];
            if (age < 6) continue;
            const x = ci % this.W;
            const y = Math.trunc(ci / this.W);
            const nearEnemySide = evx >= 0 ? Math.max(0, 30 - manhattan(x, y, evx, evy)) : 0;
            staleCells.push({ idx: ci, score: age * 3.5 + nearEnemySide + (this.ore[ci] > 0 ? 15 : 0) });
          }
          if (staleCells.length > 0) {
            let bestS = staleCells[0];
            let bestV = -INF;
            for (const s of staleCells) {
              const v = s.score / (pf.distArr[s.idx] + 2);
              if (v > bestV) {
                bestV = v;
                bestS = s;
              }
            }
            if (bestV > 0) {
              patrolReserved[bestS.idx] = 1;
              if (moveByDir(r, pf.firstDir[bestS.idx])) continue;
            }
          }
        }

        if (evIdx >= 0) {
          const siegeRing: Array<{ idx: number; score: number }> = [];
          for (let dy = -4; dy <= 4; dy++) {
            const ny = evy + dy;
            if (ny < 0 || ny >= this.H) continue;
            for (let dx = -4; dx <= 4; dx++) {
              const nx = evx + dx;
              const md = Math.abs(dx) + Math.abs(dy);
              if (nx < 0 || nx >= this.W || md === 0 || md > 4) continue;
              const ci = ny * this.W + nx;
              if (!blockedMask[ci] && this.tile[ci] !== '#' && this.tile[ci] !== 'H' && !unitTurretMask[ci]) {
                siegeRing.push({ idx: ci, score: 140 - md * 12 });
              }
            }
          }
          if (siegeRing.length > 0 && pickFromScores(r, siegeRing, pf)) continue;
        }
      }

      const hereOre = this.ore[ri];
      if (rate > 0 && room > 0 && hereOre > 0 && (this.tile[ri] !== '~' || hereOre >= rate)) {
        acts.set(r.id, { kind: 'X' });
        acted.add(r.id);
        continue;
      }

      if (r.stuck) continue;

      if (rate > 0 && room > 0 && oreCells.length > 0) {
        const oreScores: Array<{ idx: number; score: number }> = [];
        for (const oi of oreCells) {
          if (blockedMask[oi] || (avoidD && avoidD[oi])) continue;
          const avail = this.ore[oi] - oreReserved[oi];
          if (avail <= 0) continue;
          const oilPen = this.tile[oi] === '~' ? 0.52 : 1.0;
          const hd = homeDist[oi] < INF ? homeDist[oi] : 25;
          const sc = (Math.min(avail, room + rate * 2) * 1.5 + avail * 0.25) * oilPen / (1 + 0.035 * hd);
          oreScores.push({ idx: oi, score: sc });
        }
        if (pickFromScores(r, oreScores, pf, Math.min(room, rate * 2))) continue;
      }

      if (r.cargo > 0 && goHome(r, pf)) continue;

      if (frontierCells.length > 0) {
        const expScores = frontierCells
          .filter((f) => !blockedMask[f.idx] && (!avoidD || !avoidD[f.idx]))
          .map((f) => ({ idx: f.idx, score: 28 + f.unk * 9 - f.cd * 0.45 }));
        if (pickFromScores(r, expScores, pf)) continue;
      }
    }

    // Phase 5.5: Vault deadlock & yield breaker
    const emptyRovers = view.myRovers.filter(
      (r) => !acted.has(r.id) && !r.stuck && r.cargo === 0 && manhattan(r.x, r.y, hx, hy) <= dr + 1
    );
    for (const r of emptyRovers) {
      const ri = r.y * this.W + r.x;
      if (ri === homeIdx || homeDist[ri] <= 1) {
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DX[d];
          const ny = r.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
          const ni = ny * this.W + nx;
          if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !inTurret[ni] && homeDist[ni] > homeDist[ri]) {
            moveByDir(r, d);
            break;
          }
        }
      }
    }

    const enemyOnlyMask = new Uint8Array(this.N);
    for (const e of view.enemies) enemyOnlyMask[e.y * this.W + e.x] = 1;
    const posToStationary = new Map<number, Rover>();
    for (const r of view.myRovers) {
      if (!moved.has(r.id)) posToStationary.set(r.y * this.W + r.x, r);
    }

    const desired = new Map<number, { r: Rover; dir: number; ni: number }>();
    for (const r of view.myRovers) {
      if (acted.has(r.id) || r.stuck || pastBudget()) continue;
      const ri = r.y * this.W + r.x;
      const cap = this.cargoCap(view, r.cls);
      const returnThresh = r.cls === 'STANDARD' ? Math.trunc(cap * 0.65) : Math.trunc(cap * 0.8);
      if (r.cargo >= returnThresh) {
        const pf = this.pathField(ri, enemyOnlyMask, inTurret, null, softFriend);
        let bestTarget = -1;
        let bestD = INF;
        for (let dy = -dr; dy <= dr; dy++) {
          const ny = hy + dy;
          if (ny < 0 || ny >= this.H) continue;
          for (let dx = -dr; dx <= dr; dx++) {
            const nx = hx + dx;
            if (nx >= 0 && nx < this.W && Math.abs(dx) + Math.abs(dy) <= dr) {
              const ci = ny * this.W + nx;
              if (pf.distArr[ci] < bestD && pf.firstDir[ci] >= 0) {
                bestD = pf.distArr[ci];
                bestTarget = ci;
              }
            }
          }
        }
        if (bestTarget >= 0) {
          const dir = pf.firstDir[bestTarget];
          const ni = (r.y + DY[dir]) * this.W + (r.x + DX[dir]);
          if (!blockedMask[ni]) {
            moveByDir(r, dir);
          } else {
            desired.set(r.id, { r, dir, ni });
          }
        }
      }
    }

    // Rotate 3+ rover cycles synchronously around congested corridors/vaults
    const visitedCyc = new Set<number>();
    for (const startId of desired.keys()) {
      if (visitedCyc.has(startId) || acted.has(startId)) continue;
      const chain: number[] = [];
      const inChain = new Map<number, number>();
      let curId: number | undefined = startId;
      while (curId !== undefined && desired.has(curId) && !acted.has(curId) && !visitedCyc.has(curId)) {
        const seenAt = inChain.get(curId);
        if (seenAt !== undefined) {
          const cyc = chain.slice(seenAt);
          if (cyc.length >= 3) {
            for (const cid of cyc) {
              const entry = desired.get(cid)!;
              blockedMask[entry.r.y * this.W + entry.r.x] = 0;
              acts.set(entry.r.id, { kind: 'M', dir: entry.dir });
              acted.add(entry.r.id);
              moved.add(entry.r.id);
            }
            for (const cid of cyc) {
              const entry = desired.get(cid)!;
              blockedMask[entry.ni] = 1;
            }
          }
          break;
        }
        inChain.set(curId, chain.length);
        chain.push(curId);
        const nextRover = posToStationary.get(desired.get(curId)!.ni);
        curId = nextRover?.id;
      }
      for (const cid of chain) visitedCyc.add(cid);
    }

    // Keep own vault tile free for spawning when possible
    const vaultBlocker: Rover | undefined = view.myRovers.find((r: Rover) => r.y * this.W + r.x === homeIdx);
    if (vaultBlocker && !acted.has(vaultBlocker.id) && !vaultBlocker.stuck) {
      for (let d = 0; d < 4; d++) {
        const nx: number = vaultBlocker.x + DX[d];
        const ny: number = vaultBlocker.y + DY[d];
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const ni: number = ny * this.W + nx;
        if (!blockedMask[ni] && this.tile[ni] !== '#' && this.tile[ni] !== 'H' && !inTurret[ni]) {
          moveByDir(vaultBlocker, d);
          break;
        }
      }
    }

    return { acts, spawn: chosenSpawn, upgrade: chosenUpgrade };
  }
}
