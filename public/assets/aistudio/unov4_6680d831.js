// UNO v4 — Map-ID + Oil Dijkstra + Miner/Carrier Handoffs
function createBot() {
  const DXY = [[0, -1], [1, 0], [0, 1], [-1, 0]], DC = 'NESW', INF = 1e9;
  const man = (a, b, c, d) => Math.abs(a - c) + Math.abs(b - d);

  let I, W, H, N, me, cfg, vault, ev, cands = [], ident = null;
  let tile, ore, coins, rock, oil, haz, port, portPartner, seenEver;

  const idx = (x, y) => y * W + x;
  const mir = i => N - 1 - i;

  function clsStat(c) {
    if (c === 'MINER') return {cost: cfg.miner_cost, hp: cfg.miner_hp, cargo: cfg.miner_cargo, mine: cfg.miner_mine, atk: cfg.miner_attack};
    if (c === 'CARRIER') return {cost: cfg.carrier_cost, hp: cfg.carrier_hp, cargo: cfg.carrier_cargo, mine: cfg.carrier_mine, atk: cfg.carrier_attack};
    if (c === 'SCOUT') return {cost: cfg.scout_cost, hp: cfg.scout_hp, cargo: cfg.scout_cargo, mine: cfg.scout_mine, atk: cfg.scout_attack};
    return {cost: cfg.spawn_cost, hp: 100, cargo: 100, mine: 100, atk: 100};
  }

  function field(src, cost, block, wantFirst, maxD, allowPortal) {
    const dist = new Int32Array(N).fill(INF), first = wantFirst ? new Int8Array(N).fill(-1) : null, B = [[]];
    for (const s of src) { dist[s] = 0; B[0].push(s); }
    const lim = maxD || 400;
    for (let d = 0; d < B.length && d <= lim; d++) {
      const b = B[d]; if (!b) continue;
      for (let k = 0; k < b.length; k++) {
        const c = b[k]; if (dist[c] !== d) continue;
        const x = c % W, y = (c / W) | 0;
        for (let dir = 0; dir < 4; dir++) {
          const nx = x + DXY[dir][0], ny = y + DXY[dir][1];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny * W + nx, cc = cost[ni];
          if (cc === 0 || (block && block[ni])) continue;
          let dest = ni;
          if (allowPortal && portPartner[ni] >= 0) {
            if (block && block[portPartner[ni]]) continue;
            dest = portPartner[ni];
          }
          const nd = d + cc;
          if (nd < dist[dest]) {
            dist[dest] = nd;
            if (first) first[dest] = (d === 0) ? dir : first[c];
            (B[nd] || (B[nd] = [])).push(dest);
          }
        }
      }
    }
    return {dist, first};
  }

  function init(text) {
    I = CC.parseInit(text); W = I.W; H = I.H; N = W * H; me = I.me; cfg = I.cfg;
    vault = I.vaults[me]; ev = I.vaults[1 - me] || [0, 0];
    tile = new Array(N).fill('?'); ore = new Int32Array(N); coins = new Int32Array(N);
    rock = new Uint8Array(N); oil = new Uint8Array(N); haz = new Uint8Array(N);
    port = new Uint8Array(N); portPartner = new Int32Array(N).fill(-1); seenEver = new Uint8Array(N);
    if (I.P === 2 && CC.MAPS) {
      for (const m of CC.MAPS) if (m.width === W && m.height === H) {
        try {
          const g = new CC.Game(Object.assign({}, cfg), 2, m.seed);
          if (g.sites[me][0] === vault[0] && g.sites[me][1] === vault[1]) cands.push(g);
        } catch (e) {}
      }
    }
    return 'READY';
  }

  function verifyIdent(F) {
    for (const g of cands) {
      let ok = true;
      for (const c of F.cells) {
        const i = idx(c.x, c.y), t = g.rock[i] ? '#' : g.portal_at[i] >= 0 ? 'P' : g.oil[i] ? '~' : '.';
        if ((t !== c.t && c.t !== 'H') || g.ore[i] !== c.ore) { ok = false; break; }
      }
      if (ok) { ident = g; break; }
    }
    cands = [];
    if (ident) {
      for (let i = 0; i < N; i++) {
        rock[i] = ident.rock[i]; oil[i] = ident.oil[i]; haz[i] = ident.hazard[i];
        port[i] = ident.portal_at[i] >= 0 ? 1 : 0; ore[i] = ident.ore[i]; seenEver[i] = 1;
      }
      for (const [pa, pb] of ident.portals) { portPartner[pa] = pb; portPartner[pb] = pa; }
    }
  }

  function turn(text) {
    const F = CC.parseFrame(text), T = F.turn, rem = I.maxTurns - T, pl = F.players[me], lvl = pl.lvl;
    if (T <= 1 && cands.length) verifyIdent(F);

    for (const c of F.cells) {
      const i = idx(c.x, c.y); tile[i] = c.t; ore[i] = c.ore; coins[i] = c.coins; seenEver[i] = 1;
      if (c.t === '#') { rock[i] = 1; rock[mir(i)] = 1; }
      else if (c.t === '~') { oil[i] = 1; oil[mir(i)] = 1; }
      else if (c.t === 'P') { port[i] = 1; port[mir(i)] = 1; }
      else if (c.t === 'H') { haz[i] = 1; haz[mir(i)] = 1; }
      if (!ident && !seenEver[mir(i)]) ore[mir(i)] = ore[i];
    }
    for (const [ax, ay, bx, by] of F.portals) {
      const a = idx(ax, ay), b = idx(bx, by);
      portPartner[a] = b; portPartner[b] = a;
      if (portPartner[mir(a)] < 0) { portPartner[mir(a)] = mir(b); portPartner[mir(b)] = mir(a); }
    }

    const my = F.rovers.filter(r => r.owner === me), en = F.rovers.filter(r => r.owner !== me);
    const atkOf = (p, c) => Math.trunc((cfg.base_attack + cfg.up_attack * F.players[p].lvl[3]) * clsStat(c).atk / 100);
    const capOf = c => Math.trunc((cfg.base_cargo + cfg.up_cargo * lvl[0]) * clsStat(c).cargo / 100);
    const rateOf = c => Math.trunc((cfg.base_mine + cfg.up_mine * lvl[1]) * clsStat(c).mine / 100);
    const maxHpOf = c => Math.max(1, Math.trunc((cfg.base_hp + cfg.up_hp * lvl[2]) * clsStat(c).hp / 100));

    const vx = vault[0], vy = vault[1], vi = idx(vx, vy);
    const cost = new Uint8Array(N);
    for (let i = 0; i < N; i++) cost[i] = (rock[i] || haz[i] || (port[i] && portPartner[i] < 0)) ? 0 : (oil[i] ? 2 : 1);

    const dz = [];
    for (let d = 0; d < 4; d++) {
      const x = vx + DXY[d][0], y = vy + DXY[d][1];
      if (x >= 0 && y >= 0 && x < W && y < H && cost[idx(x, y)] > 0) dz.push(idx(x, y));
    }
    if (!dz.length) dz.push(vi);
    const home = field(dz, cost, null, false, 300, true).dist;

    const cmds = [], acted = new Set();
    const myAt = new Int32Array(N).fill(-1), allOcc = new Uint8Array(N);
    my.forEach((r, i) => { allOcc[idx(r.x, r.y)] = 1; myAt[idx(r.x, r.y)] = i; });
    en.forEach(e => { allOcc[idx(e.x, e.y)] = 1; });

    let bank = pl.bank, upgrade = -1, spawn = null, dmgDanger = 0;
    for (const r of my) {
      const mhp = maxHpOf(r.cls);
      if ((en.some(e => man(r.x, r.y, e.x, e.y) <= 2) && r.hp < mhp) || r.hp <= mhp * 0.65) dmgDanger++;
    }
    if (rem > 15 && lvl[2] < cfg.max_level && bank >= CC.upCost(cfg, lvl[2] + 1) && dmgDanger >= 2 && my.length >= 3) upgrade = 2;
    if (upgrade < 0 && rem > 22) {
      const plan = [[1,1,3],[3,1,5],[2,1,6],[0,1,7],[3,2,8],[2,2,9],[1,2,10],[4,1,10],[0,2,12],[3,3,13],[2,3,14],[1,3,14]];
      for (const [u, lv, minR] of plan) if (lvl[u] < lv) {
        const uc = CC.upCost(cfg, lvl[u] + 1);
        if (my.length >= minR && bank >= uc) upgrade = u;
        break;
      }
    }
    if (upgrade >= 0) { bank -= CC.upCost(cfg, lvl[upgrade] + 1); cmds.push('U ' + CC.UP[upgrade]); }

    let totOre = 0; for (let i = 0; i < N; i++) totOre += ore[i];
    const targetR = Math.min(cfg.max_rovers, Math.max(18, Math.min(34, Math.floor(totOre / 600) + 14)));
    const cntS = my.filter(r => r.cls === 'STANDARD').length;
    const cntM = my.filter(r => r.cls === 'MINER').length;
    const cntC = my.filter(r => r.cls === 'CARRIER').length;

    if (!(rem <= 16 && my.length > 0) && my.length < targetR) {
      const threat = en.filter(e => man(e.x, e.y, vx, vy) <= 10).length;
      let cand = 'STANDARD';
      if (threat === 0 && my.length >= 4) {
        if (cntM < Math.min(10, Math.max(2, Math.floor(my.length * 0.4)))) cand = 'MINER';
        else if (cntM >= 2 && cntC < Math.min(3, Math.floor(cntM / 2)) && cntS >= 4) cand = 'CARRIER';
      }
      if (threat > 0 && cntS < threat * 1.5 + 1) cand = 'STANDARD';
      if (bank >= clsPct(cand).cost) spawn = cand;
      else if (bank >= cfg.spawn_cost && (my.length < 5 || threat > 0)) spawn = 'STANDARD';
    }
    const planSpawn = spawn !== null && !en.some(e => e.x === vx && e.y === vy);

    const eHp = en.map(e => e.hp);
    const atkOrder = my.map((r, i) => i).sort((a, b) => (my[b].cls === 'STANDARD') - (my[a].cls === 'STANDARD') || my[a].id - my[b].id);
    for (const i of atkOrder) {
      const r = my[i], atk = atkOf(me, r.cls);
      let bestJ = -1, bestSc = -1e9;
      for (let j = 0; j < en.length; j++) {
        if (eHp[j] <= 0 || man(r.x, r.y, en[j].x, en[j].y) > cfg.attack_range) continue;
        const sc = 100 + (eHp[j] <= atk ? 1000 : 0) + en[j].cargo * 2.5 + clsPct(en[j].cls).cost * 0.6 - eHp[j] * 2;
        if (sc > bestSc) { bestSc = sc; bestJ = j; }
      }
      if (bestJ >= 0 && !(!r.stuck && r.cls === 'MINER' && r.cargo >= 45 && eHp[bestJ] > atk && r.hp > 35)) {
        cmds.push('A ' + r.id + ' ' + en[bestJ].id); eHp[bestJ] -= atk; acted.add(r.id);
      }
    }

    for (const r of my) {
      if (acted.has(r.id) || !r.stuck) continue;
      const pos = idx(r.x, r.y);
      if (rateOf(r.cls) > 0 && ore[pos] > 0 && r.cargo < capOf(r.cls)) cmds.push('X ' + r.id);
      acted.add(r.id);
    }

    const carriers = my.filter(r => r.cls === 'CARRIER');
    const cRoom = new Map(carriers.map(c => [c.id, capOf('CARRIER') - c.cargo]));
    for (const r of my) {
      if (acted.has(r.id) || r.cls === 'CARRIER') continue;
      const cap = capOf(r.cls), pos = idx(r.x, r.y);
      if (r.cargo >= Math.max(20, cap * 0.55) || (r.cargo > 0 && ore[pos] <= 0 && home[pos] > 4)) {
        let bestC = null, bestR = 0;
        for (const c of carriers) if (man(r.x, r.y, c.x, c.y) <= cfg.transfer_range) {
          const rm = cRoom.get(c.id);
          if (rm >= Math.min(r.cargo, 20) && rm > bestR) { bestR = rm; bestC = c; }
        }
        if (bestC) { const amt = Math.min(r.cargo, bestR); cmds.push('T ' + r.id + ' ' + bestC.id + ' ' + amt); cRoom.set(bestC.id, bestR - amt); acted.add(r.id); }
      }
    }

    const moveDir = new Int8Array(my.length).fill(-1), stayPut = new Uint8Array(my.length), goals = new Array(my.length).fill(null);
    const oreCl = new Int32Array(N), coinCl = new Int32Array(N);

    for (let i = 0; i < my.length; i++) {
      const r = my[i], pos = idx(r.x, r.y), cap = capOf(r.cls), rate = rateOf(r.cls);
      if (acted.has(r.id)) { stayPut[i] = 1; continue; }
      if (r.x === vx && r.y === vy && planSpawn) { goals[i] = {fn: (x, y) => (x !== vx || y !== vy) && ore[idx(x, y)] > 0, fb: true}; continue; }
      const endRet = r.cargo > 0 && rem <= (home[pos] >= INF ? 0 : home[pos]) + 4;
      const fullRet = r.cargo >= cap * 0.85 || (r.cargo >= cap * 0.7 && home[pos] <= 3 && ore[pos] === 0);
      if (r.cls === 'CARRIER') {
        const adjMiner = my.some(m => m.cls === 'MINER' && m.cargo >= 25 && man(r.x, r.y, m.x, m.y) <= cfg.transfer_range);
        if ((fullRet || endRet) && r.cargo > 0) {
          if (man(r.x, r.y, vx, vy) <= cfg.deposit_range) { stayPut[i] = 1; acted.add(r.id); continue; }
          goals[i] = {fn: (x, y) => man(x, y, vx, vy) <= cfg.deposit_range && !(planSpawn && x === vx && y === vy)}; continue;
        }
        if (adjMiner && r.cargo < cap - 20) { stayPut[i] = 1; acted.add(r.id); continue; }
        goals[i] = {fn: (x, y) => (coins[idx(x, y)] >= 20 && coinCl[idx(x, y)] === 0) || my.some(m => m.cls === 'MINER' && m.cargo >= 25 && man(x, y, m.x, m.y) <= cfg.transfer_range) || my.some(m => m.cls === 'MINER' && man(x, y, m.x, m.y) <= 2)};
        continue;
      }
      if (fullRet || endRet || (r.cls === 'MINER' && r.cargo >= 35 && r.hp <= maxHpOf('MINER') * 0.45)) {
        if (man(r.x, r.y, vx, vy) <= cfg.deposit_range) { stayPut[i] = 1; acted.add(r.id); continue; }
        goals[i] = {fn: (x, y) => man(x, y, vx, vy) <= cfg.deposit_range && !(planSpawn && x === vx && y === vy)}; continue;
      }
      if (rate > 0 && ore[pos] > 0 && r.cargo < cap && !(r.cls === 'MINER' && en.some(e => man(r.x, r.y, e.x, e.y) <= 2) && r.hp <= 45)) {
        cmds.push('X ' + r.id); acted.add(r.id); stayPut[i] = 1; continue;
      }
      if (r.cls === 'STANDARD' && en.length > 0) {
        let nearE = en[0], minD = INF;
        for (const e of en) { const d = man(r.x, r.y, e.x, e.y); if (d < minD) { minD = d; nearE = e; } }
        const lA = my.filter(a => a.cls === 'STANDARD' && man(a.x, a.y, r.x, r.y) <= 6).length;
        const lE = en.filter(e => man(e.x, e.y, nearE.x, nearE.y) <= 5).length;
        const nearH = man(nearE.x, nearE.y, vx, vy) <= 9;
        const edge = lvl[3] > F.players[1 - me].lvl[3] || lvl[2] > F.players[1 - me].lvl[2];
        if (minD <= 4 && lA < lE && !nearH && !edge) { goals[i] = {fn: (x, y) => man(x, y, vx, vy) <= 2 && !(planSpawn && x === vx && y === vy)}; continue; }
        if (nearH || (minD <= 11 && (lA >= lE || (edge && lA + 1 >= lE))) || (cntS >= en.length + 3 && r.cargo < cap * 0.5)) {
          if (man(nearE.x, nearE.y, ev[0], ev[1]) > cfg.turret_range || cntS >= en.length + 5) {
            goals[i] = {fn: (x, y) => man(x, y, nearE.x, nearE.y) <= cfg.attack_range, combat: true}; continue;
          }
        }
      }
      if (r.cls === 'STANDARD' && F.players[1 - me].bank >= 60 && rem > 25 && cntS >= en.length + 5 && r.hp >= 90 && r.cargo < cap - 25 && man(r.x, r.y, ev[0], ev[1]) <= 12) {
        if (r.x === ev[0] && r.y === ev[1]) { stayPut[i] = 1; acted.add(r.id); continue; }
        goals[i] = {fn: (x, y) => x === ev[0] && y === ev[1], combat: true}; continue;
      }
      let bc = -1, bs = -1e9;
      for (let c = 0; c < N; c++) {
        if (ore[c] <= 0 && coins[c] <= 0) continue;
        const x = c % W, y = (c / W) | 0;
        if (cost[c] === 0 || man(x, y, ev[0], ev[1]) <= cfg.turret_range || (allOcc[c] && c !== pos)) continue;
        const dist = man(r.x, r.y, x, y); let val = -1e9;
        if (coins[c] > 0 && r.cargo < cap) val = Math.min(coins[c], cap - r.cargo) * 3.5 / (dist + 2) - coinCl[c] * 15;
        else if (rate > 0 && ore[c] > 0) {
          val = Math.min(ore[c], 220) / (dist + (home[c] >= INF ? 60 : home[c]) * 0.25 + 2) - oreCl[c] * 8;
          if (!ident && !seenEver[c]) val *= 0.6;
        }
        if (val > bs) { bs = val; bc = c; }
      }
      if (bc >= 0) { if (coins[bc] > 0) coinCl[bc]++; else oreCl[bc]++; const gx = bc % W, gy = (bc / W) | 0; goals[i] = {fn: (x, y) => x === gx && y === gy}; }
      else goals[i] = {fn: (x, y) => ore[idx(x, y)] > 0 || coins[idx(x, y)] > 0 || !seenEver[idx(x, y)]};
    }

    const reservedNext = new Uint8Array(N);
    if (planSpawn) reservedNext[vi] = 1;
    for (let i = 0; i < my.length; i++) if (stayPut[i]) reservedNext[idx(my[i].x, my[i].y)] = 1;
    en.forEach(e => { reservedNext[idx(e.x, e.y)] = 1; });
    const movers = my.map((_, i) => i).filter(i => !acted.has(my[i].id) && goals[i])
      .sort((a, b) => ((my[a].x === vx && my[a].y === vy && planSpawn) ? 0 : 1) - ((my[b].x === vx && my[b].y === vy && planSpawn) ? 0 : 1) || my[a].id - my[b].id);

    for (let pass = 0; pass < 2; pass++) {
      for (const i of movers) {
        if (acted.has(my[i].id)) continue;
        const r = my[i], ri = idx(r.x, r.y), blk = Uint8Array.from(reservedNext);
        for (let d = 0; d < 4; d++) {
          const nx = r.x + DXY[d][0], ny = r.y + DXY[d][1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = idx(nx, ny), oi = myAt[ni]; if (oi >= 0 && moveDir[oi] < 0) blk[ni] = 1;
        }
        const f = field([ri], cost, blk, true, 120, true);
        let bestTarget = -1, bestD = INF;
        const gFn = goals[i].fn;
        for (let c = 0; c < N; c++) {
          if (f.dist[c] < bestD && f.first[c] >= 0 && gFn(c % W, (c / W) | 0)) {
            if (!goals[i].combat && man(c % W, (c / W) | 0, ev[0], ev[1]) <= cfg.turret_range) continue;
            bestD = f.dist[c]; bestTarget = c;
          }
        }
        let dir = bestTarget >= 0 ? f.first[bestTarget] : -1;
        if (dir < 0 && goals[i].fb) {
          for (let d = 0; d < 4; d++) {
            const nx = r.x + DXY[d][0], ny = r.y + DXY[d][1];
            if (nx >= 0 && ny >= 0 && nx < W && ny < H && cost[idx(nx, ny)] > 0 && !blk[idx(nx, ny)]) { dir = d; break; }
          }
        }
        if (dir >= 0) {
          const ni = idx(r.x + DXY[dir][0], r.y + DXY[dir][1]);
          let fc = ni; if (portPartner[ni] >= 0 && !allOcc[portPartner[ni]] && !reservedNext[portPartner[ni]]) fc = portPartner[ni];
          if (!reservedNext[ni] && !reservedNext[fc]) { moveDir[i] = dir; reservedNext[ni] = 1; reservedNext[fc] = 1; cmds.push('M ' + r.id + ' ' + DC[dir]); acted.add(r.id); }
        }
      }
    }
    const vaultOcc = en.some(e => e.x === vx && e.y === vy) || my.some((r, idxR) => r.x === vx && r.y === vy && moveDir[idxR] < 0);
    if (planSpawn && !vaultOcc) cmds.push('S ' + spawn);
    return T + ';' + cmds.join(';');
  }

  return {init, turn};
}