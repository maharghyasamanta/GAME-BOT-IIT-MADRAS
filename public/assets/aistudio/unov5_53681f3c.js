// UNO v5 — Ultimate Bot for Rover Wars Arena
function createBot() {
  const DXY = [[0, -1], [1, 0], [0, 1], [-1, 0]], DC = 'NESW', INF = 1e9;
  const man = (a, b, c, d) => Math.abs(a - c) + Math.abs(b - d);

  let I, W, H, N, me, cfg, vault, ev, cands = [], ident = null;
  let tile, ore, coins, rock, oil, haz, port, portPartner, seenEver;
  let armyLatch = false, rallyCell = -1;
  const targets = new Map();

  const idx = (x, y) => y * W + x;
  const mir = i => N - 1 - i;

  function clsStat(c) {
    if (c === 'MINER') return {cost: cfg.miner_cost, hp: cfg.miner_hp, cargo: cfg.miner_cargo, mine: cfg.miner_mine, atk: cfg.miner_attack};
    if (c === 'CARRIER') return {cost: cfg.carrier_cost, hp: cfg.carrier_hp, cargo: cfg.carrier_cargo, mine: cfg.carrier_mine, atk: cfg.carrier_attack};
    if (c === 'SCOUT') return {cost: cfg.scout_cost, hp: cfg.scout_hp, cargo: cfg.scout_cargo, mine: cfg.scout_mine, atk: cfg.scout_attack};
    return {cost: cfg.spawn_cost, hp: 100, cargo: 100, mine: 100, atk: 100};
  }

  function field(src, cost, block, wantFirst, maxD, allowPortal) {
    const dist = new Int32Array(N).fill(INF);
    const first = wantFirst ? new Int8Array(N).fill(-1) : null;
    const B = [[]];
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
      const i = idx(c.x, c.y);
      tile[i] = c.t; ore[i] = c.ore; coins[i] = c.coins; seenEver[i] = 1;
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
    const inDz = r => man(r.x, r.y, vx, vy) <= cfg.deposit_range;

    if (rallyCell < 0) {
      const cf = field([idx(Math.trunc(W / 2), Math.trunc(H / 2))], cost, null, false, 400, false).dist;
      let b = -1, bs = INF;
      for (let i = 0; i < N; i++) {
        if (cost[i] === 0 || home[i] >= INF || home[i] < 4 || home[i] > 8) continue;
        if (cf[i] < bs) { bs = cf[i]; b = i; }
      }
      rallyCell = b >= 0 ? b : dz[0];
    }

    const cmds = [], acted = new Set(), planned = new Map();
    const blocked = new Uint8Array(N);
    for (const e of en) blocked[idx(e.x, e.y)] = 1;
    for (const r of my) blocked[idx(r.x, r.y)] = 1;

    const items = [];
    for (const e of en) {
      const att = my.filter(r => man(r.x, r.y, e.x, e.y) <= cfg.attack_range);
      if (att.length) {
        const tot = att.reduce((s, r) => s + atkOf(me, r.cls), 0);
        items.push({e, att, tot, kill: tot >= e.hp, val: clsStat(e.cls).cost + e.cargo});
      }
    }
    items.sort((a, b) => (b.kill - a.kill) || (b.val - a.val) || (a.e.hp - b.e.hp));
    for (const it of items) {
      let sum = 0;
      for (const r of it.att) {
        if (acted.has(r.id)) continue;
        if (sum >= it.e.hp && it.kill) break;
        cmds.push('A ' + r.id + ' ' + it.e.id);
        acted.add(r.id); planned.set(r.id, idx(r.x, r.y));
        sum += atkOf(me, r.cls);
      }
    }

    const cntS = my.filter(r => r.cls === 'STANDARD').length;
    const cntM = my.filter(r => r.cls === 'MINER').length;
    const cntC = my.filter(r => r.cls === 'CARRIER').length;
    const threat = en.filter(e => man(e.x, e.y, vx, vy) <= 10).length;

    let bank = pl.bank, upgrade = -1, spawn = null, dmgDanger = 0;
    for (const r of my) {
      const mhp = maxHpOf(r.cls);
      if ((en.some(e => man(r.x, r.y, e.x, e.y) <= 2) && r.hp < mhp) || r.hp <= mhp * 0.65) dmgDanger++;
    }
    if (rem > 20 && lvl[2] < cfg.max_level && bank >= CC.upCost(cfg, lvl[2] + 1) && dmgDanger >= 2 && my.length >= 4) upgrade = 2;
    if (upgrade < 0 && rem > 30) {
      const plan = [
        [1, 1, 3], [0, 1, 6], [3, 1, 6], [2, 1, 7],
        [3, 2, 9], [2, 2, 10], [1, 2, 11], [0, 2, 12],
        [3, 3, 14], [2, 3, 15], [1, 3, 16]
      ];
      for (const [u, lv, minR] of plan) {
        if (lvl[u] < lv) {
          const uc = CC.upCost(cfg, lvl[u] + 1);
          if (my.length >= minR && bank >= uc) upgrade = u;
          break;
        }
      }
    }
    if (upgrade >= 0) { bank -= CC.upCost(cfg, lvl[upgrade] + 1); cmds.push('U ' + CC.UP[upgrade]); }

    let totOre = 0; for (let i = 0; i < N; i++) totOre += ore[i];
    const targetR = Math.min(cfg.max_rovers, Math.max(20, Math.min(36, Math.floor(totOre / 550) + 14)));
    if (rem > 20 && my.length < targetR) {
      let cand = 'STANDARD';
      if (threat === 0 && my.length >= 3) {
        if (cntM < 2 && cntS >= 3) cand = 'MINER';
        else if (cntM >= 2 && cntC === 0 && cntS >= 4) cand = 'CARRIER';
        else if (cntS < 6) cand = 'STANDARD';
        else if (cntM < Math.min(10, Math.floor(my.length * 0.4))) cand = 'MINER';
        else if (cntC < Math.min(3, Math.floor(cntM / 2))) cand = 'CARRIER';
      }
      if (threat > 0 && cntS < threat * 1.5 + 2) cand = 'STANDARD';
      if (bank >= clsStat(cand).cost) spawn = cand;
      else if (bank >= cfg.spawn_cost && (my.length < 6 || threat > 0)) spawn = 'STANDARD';
    }

    const vaultRover = my.find(r => r.x === vx && r.y === vy);
    const enemyOnVault = en.some(e => e.x === vx && e.y === vy);
    const planSpawn = spawn !== null && !enemyOnVault;
    if (planSpawn) blocked[vi] = 1;

    const move = (r, d) => {
      const x = r.x + DXY[d][0], y = r.y + DXY[d][1], ni = idx(x, y);
      blocked[idx(r.x, r.y)] = 0; blocked[ni] = 1;
      let fc = ni;
      if (portPartner[ni] >= 0 && !blocked[portPartner[ni]]) { fc = portPartner[ni]; blocked[fc] = 1; }
      cmds.push('M ' + r.id + ' ' + DC[d]); acted.add(r.id); planned.set(r.id, fc);
    };
    const stay = r => { acted.add(r.id); planned.set(r.id, idx(r.x, r.y)); };
    const toDz = (r, f) => {
      let best = -1, bd = INF;
      for (const s of dz) if (f.dist[s] < bd && f.first[s] >= 0) { bd = f.dist[s]; best = s; }
      return best;
    };
    const posOf = r => planned.has(r.id) ? planned.get(r.id) : idx(r.x, r.y);

    if (planSpawn && vaultRover && !acted.has(vaultRover.id) && !vaultRover.stuck) {
      for (let d = 0; d < 4; d++) {
        const nx = vx + DXY[d][0], ny = vy + DXY[d][1];
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && cost[idx(nx, ny)] > 0 && !blocked[idx(nx, ny)]) {
          move(vaultRover, d); break;
        }
      }
    }

    const dangerCost = new Uint8Array(cost);
    for (const e of en) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > 3) continue;
      const x = e.x + dx, y = e.y + dy;
      if (x >= 0 && y >= 0 && x < W && y < H && dangerCost[idx(x, y)] > 0) dangerCost[idx(x, y)] = Math.min(60, dangerCost[idx(x, y)] + 12);
    }

    if (!armyLatch && (cntS >= 6 || (threat > 0 && cntS >= 3))) armyLatch = true;
    const isFighter = r => r.cls === 'STANDARD' && armyLatch;
    const carriers = my.filter(r => r.cls === 'CARRIER');
    const miners = my.filter(r => r.cls === 'MINER' || (r.cls === 'STANDARD' && !armyLatch));

    const donorClaim = new Set();
    for (const c of carriers) {
      if (acted.has(c.id)) continue;
      const cap = capOf('CARRIER'), ci = idx(c.x, c.y);
      if (c.stuck) { stay(c); continue; }
      const f = field([ci], dangerCost, blocked, true, 150, true);
      const endgame = rem <= (home[ci] >= INF ? 0 : home[ci]) + 4;
      const donors = miners.filter(m => m.cargo >= Math.max(15, capOf(m.cls) * 0.5) && !donorClaim.has(m.id));
      let best = null, bv = 0, bcell = -1;
      for (const m of donors) {
        let cell = -1, cd = INF;
        if (man(c.x, c.y, m.x, m.y) <= cfg.transfer_range) { cell = ci; cd = 0; }
        else for (let d = 0; d < 4; d++) {
          const x = m.x + DXY[d][0], y = m.y + DXY[d][1];
          if (x >= 0 && y >= 0 && x < W && y < H) { const i = idx(x, y); if (f.dist[i] < cd && f.first[i] >= 0) { cd = f.dist[i]; cell = i; } }
        }
        if (cell >= 0) { const v = Math.min(m.cargo, cap - c.cargo) / (cd + 3); if (v > bv) { bv = v; best = m; bcell = cell; } }
      }
      const full = c.cargo >= cap * 0.85;
      if ((full || endgame || (!best && c.cargo >= cap * 0.35)) && c.cargo > 0 && !inDz(c)) {
        const t = toDz(c, f); if (t >= 0) { move(c, f.first[t]); continue; }
      }
      if (best && !full) { donorClaim.add(best.id); if (bcell === ci) stay(c); else move(c, f.first[bcell]); continue; }
      if (c.cargo > 0 && !inDz(c)) { const t = toDz(c, f); if (t >= 0) { move(c, f.first[t]); continue; } }
      let tm = null, td = INF;
      for (const m of miners) { const d = f.dist[idx(m.x, m.y)]; if (d < td) { td = d; tm = m; } }
      if (tm && man(c.x, c.y, tm.x, tm.y) > 2) {
        let cell = -1, cd = INF;
        for (let d = 0; d < 4; d++) {
          const x = tm.x + DXY[d][0], y = tm.y + DXY[d][1];
          if (x >= 0 && y >= 0 && x < W && y < H) { const i = idx(x, y); if (f.dist[i] < cd && f.first[i] >= 0) { cd = f.dist[i]; cell = i; } }
        }
        if (cell >= 0) { move(c, f.first[cell]); continue; }
      }
      stay(c);
    }

    for (const r of miners) {
      if (acted.has(r.id)) continue;
      const rate = rateOf(r.cls), cap = capOf(r.cls), i = idx(r.x, r.y);
      const nearThreat = en.some(e => man(r.x, r.y, e.x, e.y) <= 3);
      if (nearThreat && !r.stuck && r.cls === 'MINER') continue;
      if (r.cargo >= Math.max(15, cap * 0.6) || (r.cargo > 0 && ore[i] <= 0 && home[i] > 4)) {
        let bc = null, br = 0;
        for (const c of carriers) {
          const ci = posOf(c), cx = ci % W, cy = (ci / W) | 0;
          if (man(r.x, r.y, cx, cy) <= cfg.transfer_range) {
            const room = capOf('CARRIER') - c.cargo;
            if (room > br && room >= Math.min(r.cargo, 20)) { br = room; bc = c; }
          }
        }
        if (bc) { cmds.push('T ' + r.id + ' ' + bc.id); stay(r); continue; }
      }
      if (rate > 0 && ore[i] > 0 && r.cargo < cap && !(rem <= home[i] + 2 && r.cargo > 0)) {
        cmds.push('X ' + r.id); stay(r);
      }
    }

    const fighters = my.filter(r => isFighter(r) && !acted.has(r.id));
    if (fighters.length) {
      const allF = my.filter(isFighter);
      const siegeOn = allF.length >= 8 && rem > 25;
      let raiderId = -1;
      if (siegeOn && !en.some(e => man(e.x, e.y, ev[0], ev[1]) <= 3)) {
        let bd = INF;
        for (const r of allF) {
          if (r.hp < maxHpOf('STANDARD') * 0.5 || r.cargo > capOf('STANDARD') * 0.8) continue;
          const d = man(r.x, r.y, ev[0], ev[1]); if (d < bd) { bd = d; raiderId = r.id; }
        }
      }
      for (const f0 of fighters) {
        if (f0.stuck) { stay(f0); continue; }
        const fi = idx(f0.x, f0.y), f = field([fi], cost, blocked, true, 90, true);
        if (f0.cargo >= capOf('STANDARD') * 0.85 || (f0.cargo > 0 && rem <= (home[fi] >= INF ? 0 : home[fi]) + 4)) {
          const b = toDz(f0, f); if (b >= 0) { move(f0, f.first[b]); continue; }
        }
        let coinDest = -1, cd = 5;
        for (let c = 0; c < N; c++) if (coins[c] >= 15 && f.dist[c] < cd && f.first[c] >= 0) { cd = f.dist[c]; coinDest = c; }
        if (coinDest >= 0 && f0.cargo < capOf('STANDARD') - 15) { move(f0, f.first[coinDest]); continue; }

        let tgt = null, td = INF;
        for (const e of en) {
          const d = f.dist[idx(e.x, e.y)] >= INF ? man(f0.x, f0.y, e.x, e.y) + 40 : f.dist[idx(e.x, e.y)];
          const near = man(e.x, e.y, vx, vy) <= 12 ? -8 : 0;
          if (d + near < td) { td = d + near; tgt = e; }
        }
        let dest = -1;
        if (tgt && td <= 16) {
          const foes = en.filter(e => man(e.x, e.y, tgt.x, tgt.y) <= 5).length;
          const fr = allF.filter(a => man(a.x, a.y, tgt.x, tgt.y) <= 7).length;
          if (fr + 1 >= foes || man(tgt.x, tgt.y, vx, vy) <= 12) {
            let bd = INF;
            for (let dy = -cfg.attack_range; dy <= cfg.attack_range; dy++) for (let dx = -cfg.attack_range; dx <= cfg.attack_range; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > cfg.attack_range) continue;
              const x = tgt.x + dx, y = tgt.y + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
              const i = idx(x, y); if (i !== idx(tgt.x, tgt.y) && f.dist[i] < bd && (f.first[i] >= 0 || i === fi)) { bd = f.dist[i]; dest = i; }
            }
          } else {
            dest = toDz(f0, f);
          }
        } else if (siegeOn) {
          if (f0.id === raiderId) dest = idx(ev[0], ev[1]);
          else {
            let bd = INF;
            for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
              if (Math.abs(dx) + Math.abs(dy) !== 3) continue;
              const x = ev[0] + dx, y = ev[1] + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
              const i = idx(x, y); if (f.dist[i] < bd && f.first[i] >= 0) { bd = f.dist[i]; dest = i; }
            }
          }
        } else {
          if (rateOf('STANDARD') > 0 && ore[fi] > 0 && f0.cargo < capOf('STANDARD')) { cmds.push('X ' + f0.id); stay(f0); continue; }
          dest = rallyCell;
        }
        if (dest >= 0 && dest !== fi && f.first[dest] >= 0) move(f0, f.first[dest]); else stay(f0);
      }
    }

    const tgtTaken = new Set(targets.values());
    const order = my.filter(r => !acted.has(r.id) && r.cls !== 'CARRIER' && !isFighter(r)).sort((a, b) => (b.cargo - a.cargo) || (a.id - b.id));
    for (const r of order) {
      if (r.stuck) { stay(r); continue; }
      const cap = capOf(r.cls), rate = rateOf(r.cls), ri = idx(r.x, r.y);
      const hasCar = r.cls === 'MINER' && carriers.some(c => c.cargo < capOf('CARRIER') * 0.6 && man(c.x, c.y, r.x, r.y) <= 14);
      const f = field([ri], dangerCost, blocked, true, 120, true);
      const full = r.cargo >= cap * 0.9;
      const nearThreat = r.cls === 'MINER' && en.some(e => man(r.x, r.y, e.x, e.y) <= 3);

      if (nearThreat || (r.cargo > 0 && (rate <= 0 || rem <= home[ri] + 4 || (full && !hasCar)))) {
        const b = toDz(r, f); if (b >= 0) { move(r, f.first[b]); continue; }
        if (inDz(r)) { stay(r); continue; }
      }
      if (full && hasCar) { stay(r); continue; }

      if (rate > 0) {
        const room = cap - r.cargo; let best = -1, bs = 0; const curT = targets.get(r.id);
        for (let i = 0; i < N; i++) {
          if ((ore[i] <= 0 && coins[i] <= 0) || f.dist[i] >= INF || i === ri) continue;
          if (tgtTaken.has(i) && curT !== i) continue;
          if (coins[i] > 0) {
            const s = Math.min(room, coins[i]) * 2.5 / (f.dist[i] + 1);
            if (s > bs) { bs = s; best = i; }
            continue;
          }
          let avail = Math.min(room, ore[i]);
          if (avail < room) for (let d = 0; d < 4; d++) {
            const x = (i % W) + DXY[d][0], y = ((i / W) | 0) + DXY[d][1];
            if (x >= 0 && y >= 0 && x < W && y < H) avail = Math.min(room, avail + ore[idx(x, y)] * 0.5);
          }
          const hd = home[i] >= INF ? 80 : home[i] * (hasCar ? 0.5 : 1);
          let s = avail / (f.dist[i] + avail / Math.max(1, rate) + hd + 1);
          if (!ident && !seenEver[i]) s *= 0.6;
          if (home[mir(i)] < home[i] - 2) s *= 0.45;
          if (i === curT) s *= 1.25;
          if (s > bs) { bs = s; best = i; }
        }
        if (best >= 0) {
          if (curT !== undefined) tgtTaken.delete(curT); targets.set(r.id, best); tgtTaken.add(best);
          if (r.cargo > 0 && !hasCar && r.cargo >= cap * 0.5 && f.dist[best] > home[ri] * 1.5 && home[ri] < INF) {
            const b = toDz(r, f); if (b >= 0) { move(r, f.first[b]); continue; }
          }
          move(r, f.first[best]); continue;
        }
        if (r.cargo > 0) { const b = toDz(r, f); if (b >= 0) { move(r, f.first[b]); continue; } }
      }
      stay(r);
    }

    for (const id of [...targets.keys()]) if (!my.some(r => r.id === id)) targets.delete(id);

    const vaultStillOcc = enemyOnVault || (vaultRover && (!acted.has(vaultRover.id) || planned.get(vaultRover.id) === vi));
    if (planSpawn && !vaultStillOcc) cmds.push('S ' + spawn);
    return T + ';' + cmds.join(';');
  }

  return {init, turn};
}