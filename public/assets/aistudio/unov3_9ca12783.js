// UNO v3 — Zero-Bounce 2-Pass + Army-First Economy + Lethal Focus Fire
function createBot() {
  const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0], DIRC = 'NESW', INF = 1e9;
  const man = (a, b, c, d) => Math.abs(a - c) + Math.abs(b - d);

  let I, W, H, N, me, cfg, vault, ev, tile, ore, coins, lastSeen, portPartner;
  const idx = (x, y) => y * W + x;

  function clsPct(c) {
    if (c === 'MINER') return {cost: cfg.miner_cost, hp: cfg.miner_hp, cargo: cfg.miner_cargo, mine: cfg.miner_mine, atk: cfg.miner_attack};
    if (c === 'CARRIER') return {cost: cfg.carrier_cost, hp: cfg.carrier_hp, cargo: cfg.carrier_cargo, mine: cfg.carrier_mine, atk: cfg.carrier_attack};
    if (c === 'SCOUT') return {cost: cfg.scout_cost, hp: cfg.scout_hp, cargo: cfg.scout_cargo, mine: cfg.scout_mine, atk: cfg.scout_attack};
    return {cost: cfg.spawn_cost, hp: 100, cargo: 100, mine: 100, atk: 100};
  }

  function bfs(sx, sy, goalFn, blk, avoidT, occSet) {
    if (goalFn(sx, sy)) return -1;
    const start = idx(sx, sy), first = new Int8Array(N).fill(-2), q = [start];
    first[start] = -1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h], x = c % W, y = (c / W) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = idx(nx, ny);
        if (tile[ni] === '#' || tile[ni] === 'H') continue;
        if (blk && blk[ni]) continue;
        if (avoidT && man(nx, ny, ev[0], ev[1]) <= cfg.turret_range && !goalFn(nx, ny)) continue;
        const fd = first[c] === -1 ? d : first[c];
        let dest = ni;
        if (portPartner[ni] >= 0 && (!occSet || !occSet[portPartner[ni]])) {
          if (goalFn(nx, ny)) return fd;
          dest = portPartner[ni];
        }
        if (first[dest] !== -2) continue;
        first[dest] = fd;
        if (goalFn(dest % W, (dest / W) | 0)) return fd;
        q.push(dest);
      }
    }
    return -1;
  }

  function init(text) {
    I = CC.parseInit(text); W = I.W; H = I.H; N = W * H; me = I.me; cfg = I.cfg;
    vault = I.vaults[me]; ev = I.vaults[1 - me] || [0, 0];
    tile = new Array(N).fill('?'); ore = new Int32Array(N); coins = new Int32Array(N);
    lastSeen = new Int32Array(N).fill(-1); portPartner = new Int32Array(N).fill(-1);
    return 'READY';
  }

  function turn(text) {
    const F = CC.parseFrame(text), T = F.turn, rem = I.maxTurns - T, pl = F.players[me], lvl = pl.lvl;
    for (const c of F.cells) {
      const i = idx(c.x, c.y); tile[i] = c.t; ore[i] = c.ore; coins[i] = c.coins; lastSeen[i] = T;
      const mi = N - 1 - i; if (lastSeen[mi] < 0) tile[mi] = c.t;
    }
    for (const [ax, ay, bx, by] of F.portals) {
      const a = idx(ax, ay), b = idx(bx, by);
      portPartner[a] = b; portPartner[b] = a;
      if (portPartner[N - 1 - a] < 0) { portPartner[N - 1 - a] = N - 1 - b; portPartner[N - 1 - b] = N - 1 - a; }
    }

    const mine = F.rovers.filter(r => r.owner === me), enemies = F.rovers.filter(r => r.owner !== me);
    const maxHp = c => Math.max(1, Math.trunc((cfg.base_hp + cfg.up_hp * lvl[2]) * clsPct(c).hp / 100));
    const capOf = c => Math.trunc((cfg.base_cargo + cfg.up_cargo * lvl[0]) * clsPct(c).cargo / 100);
    const rateOf = c => Math.trunc((cfg.base_mine + cfg.up_mine * lvl[1]) * clsPct(c).mine / 100);
    const atkOf = (p, c) => Math.trunc((cfg.base_attack + cfg.up_attack * F.players[p].lvl[3]) * clsPct(c).atk / 100);

    const vx = vault[0], vy = vault[1], vIdx = idx(vx, vy);
    const distHome = new Int32Array(N).fill(999999), dq = [];
    for (let d = 0; d < 4; d++) {
      const nx = vx + DX[d], ny = vy + DY[d];
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && tile[idx(nx, ny)] !== '#') { distHome[idx(nx, ny)] = 0; dq.push(idx(nx, ny)); }
    }
    for (let h = 0; h < dq.length; h++) {
      const c = dq[h], x = c % W, y = (c / W) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = idx(nx, ny); if (tile[ni] === '#' || tile[ni] === 'H') continue;
        if (distHome[ni] > distHome[c] + 1) { distHome[ni] = distHome[c] + 1; dq.push(ni); }
      }
    }

    let bank = pl.bank, upgrade = -1, spawn = null, dmgD = 0;
    for (const r of mine) {
      const mhp = maxHp(r.cls);
      if ((enemies.some(e => man(r.x, r.y, e.x, e.y) <= 2) && r.hp < mhp) || r.hp <= mhp * 0.65) dmgD++;
    }
    if (rem > 15 && lvl[2] < cfg.max_level && bank >= CC.upCost(cfg, lvl[2] + 1) && dmgD >= 2 && mine.length >= 3) upgrade = 2;
    if (upgrade < 0 && rem > 22) {
      const plan = [[1,1,3],[3,1,5],[2,1,6],[0,1,7],[3,2,8],[2,2,9],[1,2,10],[4,1,10],[0,2,12],[3,3,13],[2,3,14],[1,3,14]];
      for (const [u, lv, mr] of plan) if (lvl[u] < lv) {
        const cost = CC.upCost(cfg, lvl[u] + 1);
        if (mine.length >= mr && bank >= cost) upgrade = u;
        break;
      }
    }
    const cmds = [];
    if (upgrade >= 0) { bank -= CC.upCost(cfg, lvl[upgrade] + 1); cmds.push('U ' + CC.UP[upgrade]); }

    const cntM = mine.filter(r => r.cls === 'MINER').length;
    let totOre = 0; for (let i = 0; i < N; i++) totOre += ore[i];
    const targetR = Math.min(cfg.max_rovers, Math.max(18, Math.min(34, Math.floor(totOre / 600) + 14)));
    if (!(rem <= 15 && mine.length > 0) && mine.length < targetR) {
      const underP = enemies.some(e => man(e.x, e.y, vx, vy) <= 8) || enemies.length > mine.length;
      let cand = 'STANDARD';
      if (!underP && mine.length >= 6 && cntM < Math.floor(mine.length / 3) && cntM < 10 && bank >= cfg.miner_cost) cand = 'MINER';
      if (bank >= clsPct(cand).cost) spawn = cand;
      else if (bank >= cfg.spawn_cost) spawn = 'STANDARD';
    }
    const planSpawn = spawn !== null && !enemies.some(e => e.x === vx && e.y === vy);

    const eHp = enemies.map(e => e.hp), acted = new Uint8Array(mine.length), moveDir = new Int8Array(mine.length).fill(-1);
    const allOcc = new Uint8Array(N), myAt = new Int32Array(N).fill(-1);
    mine.forEach((r, i) => { allOcc[idx(r.x, r.y)] = 1; myAt[idx(r.x, r.y)] = i; });
    enemies.forEach(e => { allOcc[idx(e.x, e.y)] = 1; });

    for (let i = 0; i < mine.length; i++) {
      const r = mine[i], atk = atkOf(me, r.cls); let bestE = -1, bestSc = -1e9;
      for (let j = 0; j < enemies.length; j++) {
        if (eHp[j] <= 0 || man(r.x, r.y, enemies[j].x, enemies[j].y) > cfg.attack_range) continue;
        const sc = 100 + (eHp[j] <= atk ? 1000 : 0) + enemies[j].cargo * 2.5 + clsPct(enemies[j].cls).cost * 0.6 - eHp[j] * 2;
        if (sc > bestSc) { bestSc = sc; bestE = j; }
      }
      if (bestE >= 0) { cmds.push('A ' + r.id + ' ' + enemies[bestE].id); eHp[bestE] -= atk; acted[i] = 1; }
    }
    for (let i = 0; i < mine.length; i++) {
      if (acted[i] || !mine[i].stuck) continue;
      const r = mine[i], pos = idx(r.x, r.y);
      if (rateOf(r.cls) > 0 && ore[pos] > 0 && r.cargo < capOf(r.cls)) cmds.push('X ' + r.id);
      acted[i] = 1;
    }

    const goals = new Array(mine.length).fill(null), stayPut = new Uint8Array(mine.length);
    const oreCl = new Int32Array(N), coinCl = new Int32Array(N);
    for (let i = 0; i < mine.length; i++) {
      if (acted[i]) { stayPut[i] = 1; continue; }
      const r = mine[i], pos = idx(r.x, r.y), cap = capOf(r.cls), mrate = rateOf(r.cls);
      if (r.x === vx && r.y === vy && planSpawn) { goals[i] = {fn: (x, y) => (x !== vx || y !== vy) && ore[idx(x, y)] > 0, avoidT: true, fb: true}; continue; }
      if (r.cargo >= cap || (rem <= distHome[pos] + 4 && r.cargo >= 15) || (r.cargo >= cap * 0.8 && distHome[pos] <= 3 && ore[pos] === 0)) {
        if (man(r.x, r.y, vx, vy) <= cfg.deposit_range) { stayPut[i] = 1; acted[i] = 1; continue; }
        goals[i] = {fn: (x, y) => man(x, y, vx, vy) <= cfg.deposit_range && !(planSpawn && x === vx && y === vy), avoidT: true}; continue;
      }
      if (mrate > 0 && ore[pos] > 0 && r.cargo < cap) { cmds.push('X ' + r.id); acted[i] = 1; stayPut[i] = 1; continue; }
      if (enemies.length > 0) {
        let nearE = enemies[0], minD = INF;
        for (const e of enemies) { const d = man(r.x, r.y, e.x, e.y); if (d < minD) { minD = d; nearE = e; } }
        const lA = mine.filter(a => man(a.x, a.y, r.x, r.y) <= 5).length;
        const lE = enemies.filter(e => man(e.x, e.y, nearE.x, nearE.y) <= 5).length;
        const nearH = man(nearE.x, nearE.y, vx, vy) <= 8;
        const edge = lvl[3] > F.players[1 - me].lvl[3] || lvl[2] > F.players[1 - me].lvl[2];
        if (minD <= 4 && lA < lE && !nearH && !edge) { goals[i] = {fn: (x, y) => man(x, y, vx, vy) <= 2 && !(planSpawn && x === vx && y === vy), avoidT: true}; continue; }
        if (nearH || (minD <= 9 && (lA >= lE || (edge && lA + 1 >= lE))) || (mine.length >= enemies.length + 3 && r.cargo < cap * 0.5)) {
          if (man(nearE.x, nearE.y, ev[0], ev[1]) > cfg.turret_range || mine.length >= enemies.length + 5) {
            goals[i] = {fn: (x, y) => man(x, y, nearE.x, nearE.y) <= cfg.attack_range, avoidT: true}; continue;
          }
        }
      }
      let bc = -1, bs = -1e9;
      for (let c = 0; c < N; c++) {
        if (ore[c] <= 0 && coins[c] <= 0) continue;
        const x = c % W, y = (c / W) | 0;
        if (tile[c] === '#' || tile[c] === 'H' || man(x, y, ev[0], ev[1]) <= cfg.turret_range || (allOcc[c] && c !== pos)) continue;
        const dist = man(r.x, r.y, x, y); let val = -1e9;
        if (coins[c] > 0 && r.cargo < cap) val = Math.min(coins[c], cap - r.cargo) * 3.5 / (dist + 2) - coinCl[c] * 15;
        else if (mrate > 0 && ore[c] > 0) val = Math.min(ore[c], 220) / (dist + distHome[c] * 0.25 + 2) - oreCl[c] * 8;
        if (val > bs) { bs = val; bc = c; }
      }
      if (bc >= 0) { if (coins[bc] > 0) coinCl[bc]++; else oreCl[bc]++; const gx = bc % W, gy = (bc / W) | 0; goals[i] = {fn: (x, y) => x === gx && y === gy, avoidT: true}; }
      else goals[i] = {fn: (x, y) => ore[idx(x, y)] > 0 || coins[idx(x, y)] > 0 || lastSeen[idx(x, y)] < 0, avoidT: true};
    }

    const reservedNext = new Uint8Array(N);
    if (planSpawn) reservedNext[vIdx] = 1;
    for (let i = 0; i < mine.length; i++) if (stayPut[i]) reservedNext[idx(mine[i].x, mine[i].y)] = 1;
    enemies.forEach(e => { reservedNext[idx(e.x, e.y)] = 1; });
    const movers = mine.map((_, i) => i).filter(i => !acted[i] && goals[i]).sort((a, b) => ((mine[a].x===vx&&mine[a].y===vy&&planSpawn)?0:1) - ((mine[b].x===vx&&mine[b].y===vy&&planSpawn)?0:1) || mine[a].id - mine[b].id);

    for (let pass = 0; pass < 2; pass++) {
      for (const i of movers) {
        if (acted[i]) continue;
        const r = mine[i], blk = Uint8Array.from(reservedNext);
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DX[d], ny = r.y + DY[d]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = idx(nx, ny), oi = myAt[ni]; if (oi >= 0 && moveDir[oi] < 0) blk[ni] = 1;
        }
        let d = bfs(r.x, r.y, goals[i].fn, blk, goals[i].avoidT, allOcc);
        if (d < 0 && goals[i].fb) {
          for (let dir = 0; dir < 4; dir++) {
            const nx = r.x + DX[dir], ny = r.y + DY[dir];
            if (nx >= 0 && ny >= 0 && nx < W && ny < H && tile[idx(nx, ny)] !== '#' && tile[idx(nx, ny)] !== 'H' && !blk[idx(nx, ny)]) { d = dir; break; }
          }
        }
        if (d >= 0) {
          const ni = idx(r.x + DX[d], r.y + DY[d]);
          let fc = ni; if (portPartner[ni] >= 0 && !allOcc[portPartner[ni]] && !reservedNext[portPartner[ni]]) fc = portPartner[ni];
          if (!reservedNext[ni] && !reservedNext[fc]) { moveDir[i] = d; reservedNext[ni] = 1; reservedNext[fc] = 1; cmds.push('M ' + r.id + ' ' + DIRC[d]); acted[i] = 1; }
        }
      }
    }
    const vaultOcc = enemies.some(e => e.x === vx && e.y === vy) || mine.some((r, idxR) => r.x === vx && r.y === vy && moveDir[idxR] < 0);
    if (planSpawn && !vaultOcc) cmds.push('S ' + spawn);
    return T + ';' + cmds.join(';');
  }

  return {init, turn};
}