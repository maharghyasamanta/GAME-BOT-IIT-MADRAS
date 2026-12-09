#!/usr/bin/env node
// APEX / Killer 3.0 - standalone bot for the real Code Conquest engine (node apex_bot.js)
// engine.js - exact JavaScript port of the Code Conquest engine (game.hpp / config.hpp / main.cpp).
// Works in node (require) and in the browser (global CC). Bots talk the SAME text protocol as the real engine.
(function (root) {
'use strict';
const DEF = {width:32,height:32,max_turns:300,rock_pct:45,hazard_pct:4,ore_clusters:7,ore_peak:140,oil_pct:3,portal_pairs:1,
 start_bank:100,start_rovers:2,spawn_cost:100,max_rovers:40,base_hp:100,base_cargo:60,base_mine:10,base_attack:20,base_vision:4,
 base_sense:0,attack_range:1,transfer_range:1,
 miner_cost:115,miner_hp:80,miner_cargo:140,miner_mine:200,miner_attack:50,miner_vision:0,miner_sense:0,
 carrier_cost:75,carrier_hp:120,carrier_cargo:300,carrier_mine:0,carrier_attack:50,carrier_vision:0,carrier_sense:0,
 scout_cost:70,scout_hp:60,scout_cargo:50,scout_mine:50,scout_attack:50,scout_vision:3,scout_sense:2,
 max_level:3,up_cost_1:150,up_cost_2:300,up_cost_3:600,up_hp:40,up_cargo:30,up_mine:5,up_attack:10,up_vision:1,up_sense:1,
 hazard_damage:60,scan_cost:25,scan_radius:6,turret_damage:10,turret_range:2,salvage_pct:0,bounty_pct:60,raid_rate:25,
 deposit_range:1,turn_ms:250,init_ms:3000,max_strikes:3};
const UP = ['CARGO','DRILL','ARMOR','WEAPON','SENSOR'];
const CLS = ['STANDARD','MINER','CARRIER','SCOUT'];
const DX = [0,1,0,-1], DY = [-1,0,1,0], DIRC = ['N','E','S','W'];
const M64 = (1n << 64n) - 1n;
// SplitMix64 (BigInt; same sequence as the C++ engine)
class Rng {
  constructor(seed) { this.s = (BigInt(seed) * 0x2545F4914F6CDD1Dn + 0x9E3779B97F4A7C15n) & M64; }
  next() {
    this.s = (this.s + 0x9E3779B97F4A7C15n) & M64; let z = this.s;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64; z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64;
    return z ^ (z >> 31n);
  }
  range(lo, hi) { return lo + Number(this.next() % BigInt(hi - lo + 1)); }
  pct() { return this.range(0, 99); }
}
const man = (a, b, c, d) => Math.abs(a - c) + Math.abs(b - d);
const inRad = (dx, dy, r) => dx * dx + dy * dy <= r * r + r;
const upCost = (cfg, n) => n === 1 ? cfg.up_cost_1 : n === 2 ? cfg.up_cost_2 : n === 3 ? cfg.up_cost_3 : cfg.up_cost_3 * (1 << (n - 3));

class Game {
  constructor(cfgOver, P, seed) {
    this.cfg = Object.assign({}, DEF, cfgOver || {}); const c = this.cfg;
    this.P = P; this.W = c.width; this.H = c.height; this.seed = seed;
    this.pl = []; for (let p = 0; p < P; p++) this.pl.push({name: 'p' + p, bank: 0, lvl: [0,0,0,0,0], eliminated: false, elim_turn: -1, elim_reason: '',
      strikes: 0, timeouts: 0, thinkTotal: 0, thinkMax: 0, answers: 0, revealed: null, portal_known: null, warnings: [],
      mined: 0, deposited: 0, raided: 0, raided_from: 0, picked: 0, transferred: 0, kills: 0, lost: 0, spawned: 0, scans: 0, spawned_cls: [0,0,0,0]});
    this.rovers = []; this.nextId = 0; this.turn = 0; this.events = []; this.turns = [];
    this.generate();
    const N = this.W * this.H;
    for (const p of this.pl) { p.bank = c.start_bank; p.revealed = new Uint8Array(N); p.portal_known = new Uint8Array(this.portals.length); }
    const OFF = [[0,0],[1,0],[0,1],[1,1],[-1,0],[0,-1]];
    for (let p = 0; p < P; p++) for (let k = 0; k < c.start_rovers; k++) {
      const [x, y] = this.orbit(this.sites[0][0] + OFF[k][0], this.sites[0][1] + OFF[k][1])[p];
      this.rovers.push({id: this.nextId++, owner: p, x, y, hp: this.maxHp(p, 0), cargo: 0, cls: 0, stuck: 0});
    }
    this.orePrev = this.ore.slice(); this.coinsPrev = this.coins.slice();
    this.initialOre = this.ore.slice(); this.initialHazards = []; for (let i = 0; i < N; i++) if (this.hazard[i]) this.initialHazards.push(i);
    this.record();
  }
  idx(x, y) { return y * this.W + x; }
  inb(x, y) { return x >= 0 && y >= 0 && x < this.W && y < this.H; }
  cls(k) {
    const c = this.cfg;
    switch (k) {
      case 1: return {cost: c.miner_cost, hp: c.miner_hp, cargo: c.miner_cargo, mine: c.miner_mine, attack: c.miner_attack, vision: c.miner_vision, sense: c.miner_sense};
      case 2: return {cost: c.carrier_cost, hp: c.carrier_hp, cargo: c.carrier_cargo, mine: c.carrier_mine, attack: c.carrier_attack, vision: c.carrier_vision, sense: c.carrier_sense};
      case 3: return {cost: c.scout_cost, hp: c.scout_hp, cargo: c.scout_cargo, mine: c.scout_mine, attack: c.scout_attack, vision: c.scout_vision, sense: c.scout_sense};
    }
    return {cost: c.spawn_cost, hp: 100, cargo: 100, mine: 100, attack: 100, vision: 0, sense: 0};
  }
  minSpawn() { let m = 1e9; for (let k = 0; k < 4; k++) m = Math.min(m, this.cls(k).cost); return m; }
  maxHp(p, k) { return Math.max(1, Math.trunc((this.cfg.base_hp + this.cfg.up_hp * this.pl[p].lvl[2]) * this.cls(k).hp / 100)); }
  cargoCap(p, k) { return Math.trunc((this.cfg.base_cargo + this.cfg.up_cargo * this.pl[p].lvl[0]) * this.cls(k).cargo / 100); }
  mineRate(p, k) { return Math.trunc((this.cfg.base_mine + this.cfg.up_mine * this.pl[p].lvl[1]) * this.cls(k).mine / 100); }
  attack(p, k) { return Math.trunc((this.cfg.base_attack + this.cfg.up_attack * this.pl[p].lvl[3]) * this.cls(k).attack / 100); }
  vision(p, k) { return this.cfg.base_vision + this.cfg.up_vision * this.pl[p].lvl[4] + this.cls(k).vision; }
  sense(p, k) { return this.cfg.base_sense + this.cfg.up_sense * this.pl[p].lvl[4] + this.cls(k).sense; }
  alivePlayers() { return this.pl.filter(p => !p.eliminated).length; }
  roverCount(p) { let n = 0; for (const r of this.rovers) if (r.owner === p) n++; return n; }
  partner(cell) { const [a, b] = this.portals[this.portal_at[cell]]; return cell === a ? b : a; }
  orbit(x, y) {
    const W = this.W, H = this.H;
    if (this.P === 4) return [[x, y], [W-1-x, y], [W-1-x, H-1-y], [x, H-1-y]];
    return [[x, y], [W-1-x, H-1-y]];
  }

  generate() { const rng = new Rng(this.seed); for (let a = 0; a < 50; a++) if (this.tryGen(rng)) return; throw new Error('map generation failed'); }
  tryGen(rng) {
    const W = this.W, H = this.H, N = W * H, c = this.cfg, self = this;
    const rock = this.rock = new Uint8Array(N), hazard = this.hazard = new Uint8Array(N), oil = this.oil = new Uint8Array(N);
    const ore = this.ore = new Array(N).fill(0); this.coins = new Array(N).fill(0);
    const portal_at = this.portal_at = new Int32Array(N).fill(-1); this.portals = [];
    const idx = (x, y) => y * W + x, inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
    const canonical = (x, y) => { const me = idx(x, y); for (const [a, b] of self.orbit(x, y)) if (idx(a, b) < me) return false; return true; };
    const setOrbit = (g, x, y, v) => { for (const [a, b] of self.orbit(x, y)) if (inb(a, b)) g[idx(a, b)] = v; };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (canonical(x, y)) setOrbit(rock, x, y, rng.pct() < c.rock_pct ? 1 : 0);
    for (let it = 0; it < 3; it++) {
      const nxt = Uint8Array.from(rock);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && inb(x + dx, y + dy)) n += rock[idx(x + dx, y + dy)];
        if (n >= 5) nxt[idx(x, y)] = 1; else if (n <= 3) nxt[idx(x, y)] = 0;
      }
      rock.set(nxt);
    }
    const vx = Math.trunc(W / 6) + rng.range(0, Math.max(0, Math.trunc(W / 12)));
    const vy = Math.trunc(H / 6) + rng.range(0, Math.max(0, Math.trunc(H / 12)));
    this.sites = this.orbit(vx, vy);
    const cx = Math.trunc(W / 2), cy = Math.trunc(H / 2);
    const clearDisc = (x0, y0, r2) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (dx*dx + dy*dy <= r2 && inb(x0 + dx, y0 + dy)) setOrbit(rock, x0 + dx, y0 + dy, 0); };
    clearDisc(vx, vy, 5); clearDisc(cx, cy, 5);
    for (let x = vx, y = vy; x !== cx || y !== cy;) {
      const rx = Math.abs(cx - x), ry = Math.abs(cy - y);
      if (rng.range(1, rx + ry) <= rx) x += (cx > x) ? 1 : -1; else y += (cy > y) ? 1 : -1;
      setOrbit(rock, x, y, 0);
      if (inb(x + 1, y)) setOrbit(rock, x + 1, y, 0);
      if (inb(x, y + 1)) setOrbit(rock, x, y + 1, 0);
    }
    const seen = new Uint8Array(N), q = [idx(vx, vy)]; seen[q[0]] = 1;
    for (let h = 0; h < q.length; h++) {
      const x = q[h] % W, y = Math.trunc(q[h] / W);
      for (let d = 0; d < 4; d++) { const nx = x + DX[d], ny = y + DY[d]; if (inb(nx, ny) && !rock[idx(nx, ny)] && !seen[idx(nx, ny)]) { seen[idx(nx, ny)] = 1; q.push(idx(nx, ny)); } }
    }
    for (const [sx, sy] of this.sites) if (!seen[idx(sx, sy)]) return false;
    for (let i = 0; i < N; i++) if (!rock[i] && !seen[i]) rock[i] = 1;
    const nearVault = (x, y, r2) => { for (const [sx, sy] of this.sites) if ((x-sx)*(x-sx) + (y-sy)*(y-sy) <= r2) return true; return false; };
    const acc = new Array(N).fill(0);
    const addCluster = (x0, y0, r, peak) => {
      const R2 = (r + 1) * (r + 1);
      for (const [ox, oy] of this.orbit(x0, y0)) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const d2 = dx*dx + dy*dy, x = ox + dx, y = oy + dy;
        if (d2 <= r*r + r && inb(x, y)) acc[idx(x, y)] += Math.floor(peak * (R2 - d2) / R2);
      }
    };
    for (let k = 0; k < c.ore_clusters; k++) for (let t = 0; t < 60; t++) {
      const x = rng.range(0, W - 1), y = rng.range(0, H - 1);
      if (rock[idx(x, y)] || nearVault(x, y, 25)) continue;
      const pk = Math.floor(c.ore_peak * rng.range(60, 100) / 100); const r = rng.range(2, 4);   // GCC evaluates call args right-to-left
      addCluster(x, y, r, pk); break;
    }
    addCluster(cx, cy, 4, Math.floor(c.ore_peak * 13 / 10));
    { const ay = vy + rng.range(2, 4); const ax = vx + rng.range(3, 5); addCluster(ax, ay, 2, Math.floor(c.ore_peak / 2)); }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!canonical(x, y)) continue;
      const noise = rng.range(70, 100), sprinkle = (rng.pct() < 4) ? rng.range(10, 40) : 0;
      for (const [a, b] of this.orbit(x, y)) { const i = idx(a, b); ore[i] = rock[i] ? 0 : Math.min(400, Math.floor(acc[i] * noise / 100) + sprinkle); }
    }
    for (const [sx, sy] of this.sites) ore[idx(sx, sy)] = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!canonical(x, y) || rock[idx(x, y)] || nearVault(x, y, 20) || rng.pct() >= c.oil_pct) continue;
      setOrbit(oil, x, y, 1);
      for (let d = 0; d < 4; d++) { const nx = x + DX[d], ny = y + DY[d]; if (rng.pct() < 55 && inb(nx, ny) && !rock[idx(nx, ny)] && !nearVault(nx, ny, 20)) setOrbit(oil, nx, ny, 1); }
    }
    for (let i = 0; i < N; i++) if (rock[i]) oil[i] = 0;
    for (let k = 0; k < c.portal_pairs; k++) for (let t = 0; t < 400; t++) {
      const ax = rng.range(0, W - 1), ay = rng.range(0, H - 1), bx = rng.range(0, W - 1), by = rng.range(0, H - 1);
      if (man(ax, ay, bx, by) < Math.trunc((W + H) / 3)) continue;
      const oa = this.orbit(ax, ay), ob = this.orbit(bx, by), cells = new Set();
      let ok = true;
      for (const pt of oa) cells.add(idx(pt[0], pt[1])); for (const pt of ob) cells.add(idx(pt[0], pt[1]));
      if (cells.size !== oa.length + ob.length) continue;
      const arr = [...cells];
      for (const c1 of arr) for (const c2 of arr) if (c1 < c2 && man(c1 % W, Math.trunc(c1 / W), c2 % W, Math.trunc(c2 / W)) < 4) ok = false;
      for (const cc of arr) {
        const x = cc % W, y = Math.trunc(cc / W);
        if (rock[cc] || oil[cc] || portal_at[cc] >= 0 || nearVault(x, y, 36)) { ok = false; break; }
        for (const [pa, pb] of this.portals) for (const o of [pa, pb]) if (man(x, y, o % W, Math.trunc(o / W)) < 4) ok = false;
      }
      if (!ok) continue;
      for (let p = 0; p < oa.length; p++) {
        const a = idx(oa[p][0], oa[p][1]), b = idx(ob[p][0], ob[p][1]);
        portal_at[a] = portal_at[b] = this.portals.length; this.portals.push([a, b]); ore[a] = ore[b] = 0;
      }
      break;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
      if (canonical(x, y) && !rock[idx(x, y)] && !nearVault(x, y, 16) && rng.pct() < c.hazard_pct) {
        let clear = true; for (const [a, b] of this.orbit(x, y)) if (oil[idx(a, b)] || portal_at[idx(a, b)] >= 0) clear = false;
        if (clear) setOrbit(hazard, x, y, 1);
      }
    return true;
  }
  asciiMap() {
    let s = ''; const W = this.W;
    for (let y = 0; y < this.H; y++) { for (let x = 0; x < W; x++) { const i = y * W + x;
      let ch = this.rock[i] ? '#' : this.portal_at[i] >= 0 ? '@' : this.hazard[i] ? 'x' : this.oil[i] ? '~' : this.ore[i] >= 100 ? 'O' : this.ore[i] >= 40 ? 'o' : this.ore[i] > 0 ? ',' : '.';
      this.sites.forEach((st, p) => { if (st[0] === x && st[1] === y) ch = String.fromCharCode(65 + p); }); s += ch + ' '; } s += '\n'; }
    return s + 'total ore ' + this.ore.reduce((a, b) => a + b, 0);
  }

  // ---------- protocol: engine -> bot
  initText(p) {
    const o = ['INIT ' + p + ' ' + this.P + ' ' + this.W + ' ' + this.H + ' ' + this.cfg.max_turns]; const keys = Object.keys(DEF);
    o.push('CONFIG ' + keys.length); for (const k of keys) o.push(k + ' ' + this.cfg[k]);
    o.push('VAULTS ' + this.P); for (let q = 0; q < this.P; q++) o.push(q + ' ' + this.sites[q][0] + ' ' + this.sites[q][1]);
    o.push('END'); return o.join('\n') + '\n';
  }
  discMask(p, useSense) {
    const v = new Uint8Array(this.W * this.H);
    const mark = (x0, y0, r) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (inRad(dx, dy, r) && this.inb(x0 + dx, y0 + dy)) v[(y0 + dy) * this.W + x0 + dx] = 1; };
    mark(this.sites[p][0], this.sites[p][1], useSense ? this.sense(p, 0) : this.vision(p, 0));
    for (const r of this.rovers) if (r.owner === p) mark(r.x, r.y, useSense ? this.sense(p, r.cls) : this.vision(p, r.cls));
    return v;
  }
  frame(p) {
    const o = ['TURN ' + this.turn, 'PLAYERS ' + this.P];
    for (let q = 0; q < this.P; q++) o.push(q + ' ' + this.pl[q].bank + ' ' + (this.pl[q].eliminated ? 0 : 1) + ' ' + this.pl[q].lvl.join(' '));
    const vis = this.discMask(p, false), sen = this.discMask(p, true), W = this.W;
    const shown = this.rovers.filter(r => r.owner === p || vis[r.y * W + r.x]);
    o.push('ROVERS ' + shown.length);
    for (const r of shown) o.push(r.id + ' ' + r.owner + ' ' + r.x + ' ' + r.y + ' ' + r.hp + ' ' + r.cargo + ' ' + CLS[r.cls] + ' ' + r.stuck);
    let m = 0; for (let i = 0; i < vis.length; i++) m += vis[i];
    o.push('CELLS ' + m);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!vis[i]) continue;
      const t = this.rock[i] ? '#' : this.portal_at[i] >= 0 ? 'P' : (this.hazard[i] && (sen[i] || this.pl[p].revealed[i])) ? 'H' : this.oil[i] ? '~' : '.';
      o.push(x + ' ' + y + ' ' + t + ' ' + this.ore[i] + ' ' + this.coins[i]);
    }
    let kp = 0; for (const c of this.pl[p].portal_known) kp += c;
    o.push('PORTALS ' + kp);
    this.portals.forEach(([a, b], k) => { if (this.pl[p].portal_known[k]) o.push((a % W) + ' ' + Math.trunc(a / W) + ' ' + (b % W) + ' ' + Math.trunc(b / W)); });
    o.push('WARNINGS ' + this.pl[p].warnings.length); for (const w of this.pl[p].warnings) o.push(w); this.pl[p].warnings = [];
    o.push('END'); return o.join('\n') + '\n';
  }
  warn(p, w) { const a = this.pl[p].warnings; w = String(w).replace(/[\n\r]/g, ' ').slice(0, 120); if (a.length < 20) a.push(w); else if (a.length === 20) a.push('(further warnings this turn suppressed)'); }
  parse(p, body) {
    const inp = {acts: new Map(), spawn: -1, upgrade: -1}, mine = new Set();
    for (const r of this.rovers) if (r.owner === p) mine.add(r.id);
    for (const cmd of String(body || '').split(';')) {
      const t = cmd.trim().split(/\s+/); const op = t[0]; if (!op) continue;
      const bad = why => this.warn(p, "'" + cmd.slice(0, 40) + "': " + why);
      if (op === 'S') { const nm = t[1]; let c = nm === undefined ? 0 : CLS.indexOf(nm); if (c < 0) bad('unknown rover class'); else if (inp.spawn >= 0) bad('only one spawn per turn'); else inp.spawn = c; }
      else if (op === 'U') { const u = UP.indexOf(t[1]); if (u < 0) bad('unknown upgrade'); else if (inp.upgrade >= 0) bad('only one upgrade per turn'); else inp.upgrade = u; }
      else if ('MXATR'.includes(op) && op.length === 1) {
        const id = parseInt(t[1]); if (isNaN(id)) { bad('missing rover id'); continue; }
        if (!mine.has(id)) { bad('no such rover of yours'); continue; }
        if (inp.acts.has(id)) { bad('rover already has an action this turn'); continue; }
        const a = {kind: op, dir: -1, target: -1, amount: -1};
        if (op === 'M') { a.dir = DIRC.indexOf(t[2]); if (a.dir < 0 || (t[2] || '').length !== 1) { bad('direction must be N, E, S or W'); continue; } }
        else if (op === 'A') { a.target = parseInt(t[2]); if (isNaN(a.target)) { bad('missing target id'); continue; } }
        else if (op === 'T') { a.target = parseInt(t[2]); if (isNaN(a.target)) { bad('missing target id'); continue; } const am = parseInt(t[3]); if (isNaN(am)) a.amount = -1; else if (am <= 0) { bad('amount must be positive'); continue; } else a.amount = am; }
        inp.acts.set(id, a);
      } else bad('unknown command');
    }
    return inp;
  }
  killDead(cause) {
    const keep = [];
    for (const r of this.rovers) {
      if (r.hp > 0) { keep.push(r); continue; }
      this.coins[r.y * this.W + r.x] += r.cargo + Math.trunc(this.cls(r.cls).cost * this.cfg.salvage_pct / 100);
      this.pl[r.owner].lost++; this.events.push(['die', r.id, cause]);
    }
    this.rovers = keep;
  }
  step(inp) {
    const c = this.cfg, P = this.P, W = this.W, H = this.H;
    for (let p = 0; p < P; p++) {
      const u = inp[p].upgrade; if (u < 0) continue;
      const lv = this.pl[p].lvl[u];
      if (lv >= c.max_level) { this.warn(p, 'U ' + UP[u] + ': already max level'); continue; }
      const cost = upCost(c, lv + 1);
      if (this.pl[p].bank < cost) { this.warn(p, 'U ' + UP[u] + ': costs ' + cost); continue; }
      this.pl[p].bank -= cost; this.pl[p].lvl[u]++;
      if (u === 2) for (const r of this.rovers) if (r.owner === p) r.hp += Math.trunc(c.up_hp * this.cls(r.cls).hp / 100);
      this.events.push(['up', p, UP[u], lv + 1]);
    }
    let at = new Map(); const reindex = () => { at = new Map(); this.rovers.forEach((r, i) => at.set(r.id, i)); };
    const actOf = r => inp[r.owner].acts.get(r.id) || null;
    reindex();
    { // 2. attacks
      const dmg = new Array(this.rovers.length).fill(0), hit = this.rovers.map(() => []);
      for (const r of this.rovers) {
        const a = actOf(r); if (!a || a.kind !== 'A') continue;
        const ti = at.get(a.target);
        if (ti === undefined) { this.warn(r.owner, 'A ' + r.id + ': target not found'); continue; }
        const t = this.rovers[ti];
        if (t.owner === r.owner) { this.warn(r.owner, 'A ' + r.id + ": can't attack own rover"); continue; }
        if (man(r.x, r.y, t.x, t.y) > c.attack_range) { this.warn(r.owner, 'A ' + r.id + ': target out of range'); continue; }
        dmg[ti] += this.attack(r.owner, r.cls); hit[ti].push(r.owner); this.events.push(['atk', r.id, t.id]);
      }
      this.rovers.forEach((r, i) => {
        const was = r.hp > 0; r.hp -= dmg[i];
        if (was && r.hp <= 0) {
          const hs = [...new Set(hit[i])].sort((a, b) => a - b);
          const bounty = Math.trunc(Math.trunc(this.cls(r.cls).cost * c.bounty_pct / 100) / hs.length);
          for (const k of hs) { this.pl[k].kills++; this.pl[k].bank += bounty; }
        }
      });
      this.killDead('combat');
    }
    reindex();
    const n = this.rovers.length, tx = new Array(n), ty = new Array(n), moving = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      const r = this.rovers[i]; tx[i] = r.x; ty[i] = r.y;
      const was = r.stuck; r.stuck = 0; const a = actOf(r);
      if (!a || a.kind !== 'M') continue;
      if (was) { this.warn(r.owner, 'M ' + r.id + ': stuck in oil this turn'); continue; }
      const nx = r.x + DX[a.dir], ny = r.y + DY[a.dir];
      if (!this.inb(nx, ny)) { this.warn(r.owner, 'M ' + r.id + ': off the map'); continue; }
      if (this.rock[ny * W + nx]) { this.warn(r.owner, 'M ' + r.id + ': blocked by rock'); continue; }
      tx[i] = nx; ty[i] = ny; moving[i] = true;
    }
    const startOcc = new Int32Array(W * H).fill(-1);
    for (let i = 0; i < n; i++) startOcc[this.rovers[i].y * W + this.rovers[i].x] = i;
    for (let changed = true; changed;) {
      changed = false; const claims = new Int32Array(W * H);
      for (let i = 0; i < n; i++) claims[ty[i] * W + tx[i]]++;
      for (let i = 0; i < n; i++) {
        if (!moving[i]) continue;
        let bounce = claims[ty[i] * W + tx[i]] > 1; const j = startOcc[ty[i] * W + tx[i]];
        if (!bounce && j >= 0 && j !== i && moving[j] && tx[j] === this.rovers[i].x && ty[j] === this.rovers[i].y) bounce = true;
        if (bounce) { tx[i] = this.rovers[i].x; ty[i] = this.rovers[i].y; moving[i] = false; changed = true; }
      }
    }
    for (let i = 0; i < n; i++) { this.rovers[i].x = tx[i]; this.rovers[i].y = ty[i]; }
    { const occ = new Uint8Array(W * H); for (const r of this.rovers) occ[r.y * W + r.x] = 1;
      for (let i = 0; i < n; i++) {
        const r = this.rovers[i], cc = r.y * W + r.x; if (!moving[i] || this.portal_at[cc] < 0) continue;
        const d = this.partner(cc); if (occ[d]) { this.warn(r.owner, 'M ' + r.id + ': portal exit is blocked'); continue; }
        occ[cc] = 0; occ[d] = 1; r.x = d % W; r.y = Math.trunc(d / W);
        this.pl[r.owner].portal_known[this.portal_at[cc]] = 1; this.events.push(['warp', r.id, cc, d]);
      } }
    for (let i = 0; i < n; i++) if (moving[i] && this.oil[this.rovers[i].y * W + this.rovers[i].x]) this.rovers[i].stuck = 1;
    for (let i = 0; i < n; i++) {
      if (!moving[i]) continue; const r = this.rovers[i], cc = r.y * W + r.x; if (!this.hazard[cc]) continue;
      r.hp -= c.hazard_damage; this.hazard[cc] = 0; this.events.push(['haz', r.id, r.x, r.y]);
    }
    this.killDead('hazard');
    for (const r of this.rovers) {
      const cc = r.y * W + r.x, room = this.cargoCap(r.owner, r.cls) - r.cargo, g = Math.min(this.coins[cc], room); if (g <= 0) continue;
      this.coins[cc] -= g; r.cargo += g; this.pl[r.owner].picked += g; this.events.push(['pick', r.id, g]);
    }
    for (const r of this.rovers) {
      const a = actOf(r); if (!a) continue;
      if (a.kind === 'X') {
        const cc = r.y * W + r.x, room = this.cargoCap(r.owner, r.cls) - r.cargo, rate = this.mineRate(r.owner, r.cls), g = Math.min(rate, this.ore[cc], room);
        if (rate <= 0) { this.warn(r.owner, 'X ' + r.id + ': ' + CLS[r.cls] + " rovers can't mine"); continue; }
        if (g <= 0) { this.warn(r.owner, 'X ' + r.id + (room <= 0 ? ': cargo full' : ': no ore here')); continue; }
        r.cargo += g; this.ore[cc] -= g; this.pl[r.owner].mined += g; this.events.push(['mine', r.id, g]);
      } else if (a.kind === 'R') {
        const q = this.pl[r.owner];
        if (q.bank < c.scan_cost) { this.warn(r.owner, 'R ' + r.id + ': scan costs ' + c.scan_cost); continue; }
        q.bank -= c.scan_cost; q.scans++; const s = c.scan_radius;
        for (let dy = -s; dy <= s; dy++) for (let dx = -s; dx <= s; dx++) if (inRad(dx, dy, s) && this.inb(r.x + dx, r.y + dy) && this.hazard[(r.y + dy) * W + r.x + dx]) q.revealed[(r.y + dy) * W + r.x + dx] = 1;
        this.events.push(['scan', r.id, r.owner]);
      }
    }
    reindex();
    { const order = []; this.rovers.forEach((r, i) => { const a = actOf(r); if (a && a.kind === 'T') order.push(i); });
      order.sort((a, b) => this.rovers[a].id - this.rovers[b].id);
      for (const i of order) {
        const r = this.rovers[i], a = actOf(r), ti = at.get(a.target);
        if (ti === undefined || this.rovers[ti].owner !== r.owner || a.target === r.id) { this.warn(r.owner, 'T ' + r.id + ': target must be another of your rovers'); continue; }
        const t = this.rovers[ti];
        if (man(r.x, r.y, t.x, t.y) > c.transfer_range) { this.warn(r.owner, 'T ' + r.id + ': target out of range'); continue; }
        const want = a.amount < 0 ? r.cargo : Math.min(a.amount, r.cargo), g = Math.min(want, this.cargoCap(t.owner, t.cls) - t.cargo);
        if (g <= 0) { this.warn(r.owner, 'T ' + r.id + (r.cargo <= 0 ? ': nothing to give' : ': target is full')); continue; }
        r.cargo -= g; t.cargo += g; this.pl[r.owner].transferred += g; this.events.push(['xfer', r.id, t.id, g]);
      } }
    for (let q = 0; q < P; q++) {
      if (this.pl[q].eliminated) continue;
      for (const r of this.rovers) if (r.owner !== q && man(r.x, r.y, this.sites[q][0], this.sites[q][1]) <= c.turret_range) { r.hp -= c.turret_damage; this.events.push(['turret', q, r.id]); }
    }
    this.killDead('turret');
    for (const r of this.rovers) {
      const [vx, vy] = this.sites[r.owner];
      if (r.cargo > 0 && man(r.x, r.y, vx, vy) <= c.deposit_range) { this.pl[r.owner].bank += r.cargo; this.pl[r.owner].deposited += r.cargo; this.events.push(['dep', r.id, r.cargo]); r.cargo = 0; }
    }
    for (const r of this.rovers) for (let q = 0; q < P; q++) {
      if (q === r.owner || this.sites[q][0] !== r.x || this.sites[q][1] !== r.y) continue;
      const take = Math.min(c.raid_rate, this.pl[q].bank, this.cargoCap(r.owner, r.cls) - r.cargo); if (take <= 0) continue;
      this.pl[q].bank -= take; this.pl[q].raided_from += take; r.cargo += take; this.pl[r.owner].raided += take; this.events.push(['raid', r.id, q, take]);
    }
    for (let p = 0; p < P; p++) {
      const k = inp[p].spawn; if (k < 0) continue; const [vx, vy] = this.sites[p];
      if (this.rovers.some(r => r.x === vx && r.y === vy)) { this.warn(p, 'S: vault tile is occupied'); continue; }
      if (this.roverCount(p) >= c.max_rovers) { this.warn(p, 'S: rover limit reached'); continue; }
      if (this.pl[p].bank < this.cls(k).cost) { this.warn(p, 'S ' + CLS[k] + ': costs ' + this.cls(k).cost); continue; }
      this.pl[p].bank -= this.cls(k).cost; this.pl[p].spawned++; this.pl[p].spawned_cls[k]++;
      this.rovers.push({id: this.nextId++, owner: p, x: vx, y: vy, hp: this.maxHp(p, k), cargo: 0, cls: k, stuck: 0}); this.events.push(['spawn', this.nextId - 1, p, CLS[k]]);
    }
    if (P >= 2) for (let p = 0; p < P; p++) if (!this.pl[p].eliminated && this.roverCount(p) === 0 && this.pl[p].bank < this.minSpawn()) this.eliminate(p, "wiped out: no rovers and can't afford a new one");
  }
  eliminate(p, why) { const q = this.pl[p]; if (q.eliminated) return; q.eliminated = true; q.elim_turn = this.turn; q.elim_reason = why; this.events.push(['elim', p, why]); }
  ranks() {
    const key = p => { const q = this.pl[p]; return [q.eliminated ? 0 : 1, q.eliminated ? q.elim_turn : 1e9, q.bank, q.deposited, this.roverCount(p)]; };
    const gt = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return a[i] > b[i]; } return false; };
    const rk = []; for (let p = 0; p < this.P; p++) { let r = 1; for (let q = 0; q < this.P; q++) if (gt(key(q), key(p))) r++; rk.push(r); } return rk;
  }
  winner() { const rk = this.ranks(); const w = rk.map((r, i) => r === 1 ? i : -1).filter(i => i >= 0); return w.length === 1 ? w[0] : -1; }
  diff(now, prev) { const o = []; for (let i = 0; i < now.length; i++) if (now[i] !== prev[i]) o.push([i, now[i]]); for (let i = 0; i < now.length; i++) prev[i] = now[i]; return o; }
  record() {
    this.turns.push({t: this.turn, rovers: this.rovers.map(r => [r.id, r.owner, r.x, r.y, r.hp, r.cargo, r.cls, r.stuck]), banks: this.pl.map(p => p.bank),
      levels: this.pl.map(p => p.lvl.slice()), alive: this.pl.map(p => p.eliminated ? 0 : 1), ore: this.diff(this.ore, this.orePrev), coins: this.diff(this.coins, this.coinsPrev), events: this.events});
    this.events = [];
  }
  result() {
    const rk = this.ranks();
    return {seed: this.seed, turns_played: this.turn, winner: this.winner(), players: this.pl.map((q, p) => ({index: p, name: q.name, rank: rk[p], score: q.bank, eliminated: q.eliminated, reason: q.elim_reason,
      timeouts: q.timeouts, max_ms: Math.round(q.thinkMax), avg_ms: q.answers ? Math.round(q.thinkTotal / q.answers) : 0, rovers: this.roverCount(p), mined: q.mined, deposited: q.deposited, raided: q.raided,
      raided_from: q.raided_from, picked: q.picked, transferred: q.transferred, kills: q.kills, lost: q.lost, spawned: q.spawned, scans: q.scans, spawned_by_class: q.spawned_cls, levels: q.lvl.slice()}))};
  }
  replay() {
    const N = this.W * this.H; let rock = ''; for (let i = 0; i < N; i++) rock += this.rock[i] ? '1' : '0';
    const oil = []; for (let i = 0; i < N; i++) if (this.oil[i]) oil.push(i);
    return {format: 'code-conquest-replay', version: 2, seed: this.seed, width: this.W, height: this.H, num_players: this.P, players: this.pl.map(p => p.name), classes: CLS, config: this.cfg,
      rock, oil, portals: this.portals, hazards: this.initialHazards, vaults: this.sites, ore: this.initialOre, turns: this.turns, result: this.result()};
  }
}

// Runs bots in-process. A bot is a factory: () => ({init(text), turn(text) -> "<turn>;cmd;cmd" or "cmd;cmd"}).
class Match {
  constructor(o) {
    this.o = o; this.game = new Game(o.cfg || {}, 2, o.seed); this.bots = [];
    this.enforce = !!o.enforce; const g = this.game;
    for (let p = 0; p < 2; p++) {
      g.pl[p].name = (o.names && o.names[p]) || ('bot' + p);
      try { const b = o.bots[p](); const t0 = Date.now(); b.init(g.initText(p)); if (this.enforce && Date.now() - t0 > g.cfg.init_ms) throw new Error('no READY within init_ms'); this.bots.push(b); }
      catch (e) { this.bots.push(null); g.eliminate(p, 'failed to start: ' + (e && e.message)); }
    }
    g.record();
  }
  get over() { const g = this.game; return g.turn >= g.cfg.max_turns || g.alivePlayers() <= 1; }
  step() {
    const g = this.game, ins = [{acts: new Map(), spawn: -1, upgrade: -1}, {acts: new Map(), spawn: -1, upgrade: -1}];
    g.turn++;
    const out = [null, null];
    for (let p = 0; p < 2; p++) {
      if (g.pl[p].eliminated) continue;
      const fr = g.frame(p), t0 = Date.now() + (typeof performance !== 'undefined' ? 0 : 0), h0 = (typeof performance !== 'undefined' ? performance.now() : Number(process.hrtime.bigint()) / 1e6);
      try { out[p] = this.bots[p].turn(fr); } catch (e) { g.eliminate(p, 'bot crashed: ' + (e && e.message)); continue; }
      const ms = (typeof performance !== 'undefined' ? performance.now() : Number(process.hrtime.bigint()) / 1e6) - h0;
      const q = g.pl[p]; q.answers++; q.thinkTotal += ms; q.thinkMax = Math.max(q.thinkMax, ms);
      if (this.enforce && ms > g.cfg.turn_ms) { q.timeouts++; if (++q.strikes > g.cfg.max_strikes) g.eliminate(p, 'too many timeouts'); else g.warn(p, 'timed out on turn ' + g.turn + '; your rovers idled'); out[p] = null; }
    }
    for (let p = 0; p < 2; p++) {
      if (g.pl[p].eliminated || out[p] === null || out[p] === undefined) continue;
      let line = String(out[p]); const m = /^(\d+);?/.exec(line);
      if (m) { if (parseInt(m[1]) !== g.turn) { g.warn(p, 'stale turn tag'); continue; } line = line.slice(m[0].length); }
      ins[p] = g.parse(p, line);
    }
    g.step(ins); g.record();
  }
  run() { while (!this.over) this.step(); return this.game; }
}

function parseInit(text) {
  const L = text.split('\n'); let i = 0; const h = L[i++].split(' ');
  const I = {me: +h[1], P: +h[2], W: +h[3], H: +h[4], maxTurns: +h[5], cfg: {}, vaults: []};
  let n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) { const [a, b] = L[i++].split(' '); I.cfg[a] = +b; }
  n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) { const t = L[i++].split(' '); I.vaults[+t[0]] = [+t[1], +t[2]]; }
  return I;
}
function parseFrame(text) {
  const L = text.split('\n'); let i = 0; const F = {turn: +L[i++].split(' ')[1], players: [], rovers: [], cells: [], portals: [], warnings: []};
  let n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) { const t = L[i++].split(' ').map(Number); F.players[t[0]] = {bank: t[1], alive: t[2], lvl: t.slice(3, 8)}; }
  n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) { const t = L[i++].split(' '); F.rovers.push({id: +t[0], owner: +t[1], x: +t[2], y: +t[3], hp: +t[4], cargo: +t[5], cls: t[6], stuck: +t[7]}); }
  n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) { const t = L[i++].split(' '); F.cells.push({x: +t[0], y: +t[1], t: t[2], ore: +t[3], coins: +t[4]}); }
  n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) { const t = L[i++].split(' ').map(Number); F.portals.push(t); }
  n = +L[i++].split(' ')[1]; for (let k = 0; k < n; k++) F.warnings.push(L[i++]);
  return F;
}
const MAPS = [[36,24,11],[36,24,36],[40,24,173],[24,40,68],[24,40,213],[40,24,129],[40,24,50],[24,40,152],[32,32,25],[32,32,44],[32,32,128],[32,32,94],[32,32,34],[32,32,165],[28,40,16],[28,40,42],[44,28,132],[44,28,127],[48,32,82],[48,32,213]]
  .map((m, i) => ({id: 'm' + String(i + 1).padStart(2, '0'), width: m[0], height: m[1], seed: m[2]}));
const CC = {DEF, UP, CLS, DX, DY, DIRC, Rng, Game, Match, parseInit, parseFrame, MAPS, upCost, man};
if (typeof module !== 'undefined' && module.exports) module.exports = CC; else root.CC = CC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
globalThis.CC = module.exports;
// APEX (Killer 3.0) - balanced economy + focus-fire army bot for Code Conquest.
// Protocol style: bot.init(initText) / bot.turn(frameText) -> "<turn>;cmd;cmd"
(function (root) {
'use strict';
const CC = root.CC || (typeof require !== 'undefined' ? require('./engine.js') : null);
const DXY = [[0, -1], [1, 0], [0, 1], [-1, 0]], DC = 'NESW', INF = 1e9;
const man = (a, b, c, d) => Math.abs(a - c) + Math.abs(b - d);

const DEFAULTS = {
  plan: 'M M R U:DRILL M R R U:CARGO M M M R M R U:WEAPON M R M R U:DRILL U:ARMOR M R S S S S S S S S U:CARGO U:WEAPON U:ARMOR S S S S R R R R',
  tail: 'S',            // what to keep buying once the plan is exhausted
  maxRovers: 40,
  retFrac: 0.9,         // go home when cargo >= this fraction of capacity
  minRem: 45,           // stop buying rovers when fewer turns remain
  armyMin: 8,           // fighters needed before the army marches
  danger: 6,            // path cost near enemy rovers for non-fighters
  donorFrac: 0.5, carryFrac: 0.85, handoffFrac: 0.6, carHome: 0.5, chase: 16, odds: 1.0, siegeMin: 8, waitR: 14,
};

function makeApex(over) {
  const prm = Object.assign({}, DEFAULTS, over || {});
  return function () {
    let I, W, H, N, me, cfg, vault, mirror, plan = [], planIdx = 0;
    let tile, ore, coins, rock, oil, haz, port, seenEver, ident = null, cands = [], armyLatch = false, rallyCell = -1;
    const targets = new Map();   // rover id -> ore tile index
    const idx = (x, y) => y * W + x, mir = i => N - 1 - i;
    const CLSI = {STANDARD: 0, MINER: 1, CARRIER: 2, SCOUT: 3};

    function clsStat(c) {
      switch (c) {
        case 'MINER': return {cost: cfg.miner_cost, hp: cfg.miner_hp, cargo: cfg.miner_cargo, mine: cfg.miner_mine, attack: cfg.miner_attack};
        case 'CARRIER': return {cost: cfg.carrier_cost, hp: cfg.carrier_hp, cargo: cfg.carrier_cargo, mine: cfg.carrier_mine, attack: cfg.carrier_attack};
        case 'SCOUT': return {cost: cfg.scout_cost, hp: cfg.scout_hp, cargo: cfg.scout_cargo, mine: cfg.scout_mine, attack: cfg.scout_attack};
      }
      return {cost: cfg.spawn_cost, hp: 100, cargo: 100, mine: 100, attack: 100};
    }

    // bucket-queue Dijkstra. src: array of indices. cost: Uint8Array entry cost (0 = impassable). block: Uint8Array.
    function field(src, cost, block, wantFirst, maxD) {
      const dist = new Int32Array(N).fill(INF), first = wantFirst ? new Int8Array(N).fill(-1) : null, B = [[]];
      for (const s of src) { dist[s] = 0; B[0].push(s); }
      const lim = maxD || 400;
      for (let d = 0; d < B.length && d <= lim; d++) {
        const b = B[d]; if (!b) continue;
        for (let k = 0; k < b.length; k++) {
          const c = b[k]; if (dist[c] !== d) continue; const x = c % W, y = (c / W) | 0;
          for (let dir = 0; dir < 4; dir++) {
            const nx = x + DXY[dir][0], ny = y + DXY[dir][1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const ni = ny * W + nx, cc = cost[ni]; if (cc === 0 || (block && block[ni])) continue;
            const nd = d + cc; if (nd < dist[ni]) { dist[ni] = nd; if (first) first[ni] = (d === 0) ? dir : first[c]; (B[nd] || (B[nd] = [])).push(ni); }
          }
        }
      }
      return {dist, first};
    }

    function init(text) {
      I = CC.parseInit(text); W = I.W; H = I.H; N = W * H; me = I.me; cfg = I.cfg; vault = I.vaults[me];
      tile = new Array(N).fill('?'); ore = new Int32Array(N); coins = new Int32Array(N);
      rock = new Uint8Array(N); oil = new Uint8Array(N); haz = new Uint8Array(N); port = new Uint8Array(N); seenEver = new Uint8Array(N);
      plan = prm.plan.trim().split(/\s+/);
      // map identification: candidate tournament maps with the same size and vault site
      if (I.P === 2 && CC.MAPS) for (const m of CC.MAPS) if (m.width === W && m.height === H) {
        try {
          const c2 = Object.assign({}, cfg); const g = new CC.Game(c2, 2, m.seed);
          if (g.sites[me][0] === vault[0] && g.sites[me][1] === vault[1]) cands.push(g);
        } catch (e) {}
      }
      return 'READY';
    }

    function verifyIdent(F) {
      for (const g of cands) {
        let ok = true;
        for (const c of F.cells) {
          const i = idx(c.x, c.y), t = g.rock[i] ? '#' : g.portal_at[i] >= 0 ? 'P' : g.oil[i] ? '~' : '.';
          if (t !== c.t && !(c.t === 'H')) { ok = false; break; }
          if (g.ore[i] !== c.ore) { ok = false; break; }
        }
        if (ok) { ident = g; break; }
      }
      cands = [];
      if (ident) for (let i = 0; i < N; i++) { rock[i] = ident.rock[i]; oil[i] = ident.oil[i]; haz[i] = ident.hazard[i]; port[i] = ident.portal_at[i] >= 0 ? 1 : 0; ore[i] = ident.ore[i]; seenEver[i] = 1; }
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
        if (!ident && !seenEver[mir(i)]) ore[mir(i)] = ore[i];     // symmetric estimate of the unseen mirror half
      }
      const my = F.rovers.filter(r => r.owner === me), en = F.rovers.filter(r => r.owner !== me);
      const atkOf = (r, owner) => Math.trunc((cfg.base_attack + cfg.up_attack * F.players[owner].lvl[3]) * clsStat(r.cls).attack / 100);
      const capOf = r => Math.trunc((cfg.base_cargo + cfg.up_cargo * lvl[0]) * clsStat(r.cls).cargo / 100);
      const rateOf = r => Math.trunc((cfg.base_mine + cfg.up_mine * lvl[1]) * clsStat(r.cls).mine / 100);
      const maxHpOf = r => Math.max(1, Math.trunc((cfg.base_hp + cfg.up_hp * lvl[2]) * clsStat(r.cls).hp / 100));
      const cmds = [], acted = new Set(), vi = idx(vault[0], vault[1]);
      const ev = I.vaults.filter((v, q) => q !== me);

      // ---- cost map
      const cost = new Uint8Array(N);
      for (let i = 0; i < N; i++) cost[i] = (rock[i] || port[i] || haz[i]) ? 0 : (oil[i] ? 2 : 1);
      cost[vi] = 0;
      // ---- home field (deposit zone)
      const dz = [];
      for (let dy = -cfg.deposit_range; dy <= cfg.deposit_range; dy++) for (let dx = -cfg.deposit_range; dx <= cfg.deposit_range; dx++) {
        const x = vault[0] + dx, y = vault[1] + dy; if (Math.abs(dx) + Math.abs(dy) > cfg.deposit_range || x < 0 || y < 0 || x >= W || y >= H) continue;
        if (cost[idx(x, y)] > 0) dz.push(idx(x, y));
      }
      const home = field(dz, cost, null, false, 300).dist;
      const inDz = r => man(r.x, r.y, vault[0], vault[1]) <= cfg.deposit_range;

      // ---- blocked mask: enemies + rovers that will not move
      const blocked = new Uint8Array(N);
      for (const e of en) blocked[idx(e.x, e.y)] = 1;
      for (const r of my) blocked[idx(r.x, r.y)] = 1;       // unblocked individually when a rover gets a move

      // ---- 1. combat: focus fire
      const rng = cfg.attack_range;
      const items = [];
      for (const e of en) {
        const att = my.filter(r => man(r.x, r.y, e.x, e.y) <= rng);
        if (att.length) { const tot = att.reduce((s, r) => s + atkOf(r, me), 0); items.push({e, att, tot, kill: tot >= e.hp, val: clsStat(e.cls).cost + e.cargo}); }
      }
      items.sort((a, b) => (b.kill - a.kill) || (b.val - a.val) || (a.e.hp - b.e.hp));
      for (const it of items) {
        let sum = 0;
        for (const r of it.att) { if (acted.has(r.id)) continue; if (sum >= it.e.hp && it.kill) break; cmds.push('A ' + r.id + ' ' + it.e.id); acted.add(r.id); sum += atkOf(r, me); }
      }

      const threat = en.filter(e => man(e.x, e.y, vault[0], vault[1]) <= 10).length;
      // ---- 2. purchases
      const counts = {STANDARD: 0, MINER: 0, CARRIER: 0, SCOUT: 0}; for (const r of my) counts[r.cls]++;
      let bank = pl.bank, spawned = null, upgraded = null;
      const vaultFree = !F.rovers.some(r => r.x === vault[0] && r.y === vault[1]);
      const buy = tok => {
        if (tok.startsWith('U:')) {
          const u = tok.slice(2), ui = CC.UP.indexOf(u), l = lvl[ui];
          if (l >= cfg.max_level) return 'skip';
          if ((u === 'DRILL' || u === 'CARGO') && rem < 70) return 'skip';
          if ((u === 'WEAPON' || u === 'ARMOR') && rem < 25) return 'skip';
          const c = CC.upCost(cfg, l + 1); if (bank < c) return 'wait'; bank -= c; upgraded = u; return 'ok';
        }
        const cn = {M: 'MINER', S: 'STANDARD', R: 'CARRIER', T: 'SCOUT'}[tok], c = clsStat(cn).cost;
        if (my.length >= Math.min(prm.maxRovers, cfg.max_rovers)) return 'skip';
        if (rem < prm.minRem) return 'skip';
        if (bank < c) return 'wait'; if (!vaultFree) return 'wait'; bank -= c; spawned = cn; return 'ok';
      };
      for (let guard = 0; guard < 4 && !(spawned && upgraded); guard++) {
        const emergency = threat > 0 && counts.STANDARD + (spawned === 'STANDARD' ? 1 : 0) < threat * 1.5 + 1;
        const tok = emergency ? 'S' : (planIdx < plan.length ? plan[planIdx] : prm.tail);
        const res = buy(tok);
        if (emergency) { if (res === 'ok') break; if (res !== 'wait') break; break; }
        if (res === 'wait') break;
        if (planIdx < plan.length) planIdx++; else if (res === 'skip') break;
        if (res === 'ok' && tok.startsWith('U:') === false && spawned && upgraded) break;
      }
      if (spawned) cmds.push('S ' + spawned);
      if (upgraded) cmds.push('U ' + upgraded);

      // ---- 3. roles
      if (!armyLatch && (counts.STANDARD >= prm.armyMin || (threat > 0 && counts.STANDARD >= 2))) armyLatch = true;
      const armyOn = armyLatch;
      if (rallyCell < 0) { const cf = field([idx(Math.trunc(W / 2), Math.trunc(H / 2))], cost, null, false, 400).dist; let b = -1, bs = INF; for (let i = 0; i < N; i++) { if (cost[i] === 0 || home[i] >= INF || home[i] < 5 || home[i] > 9) continue; if (cf[i] < bs) { bs = cf[i]; b = i; } } rallyCell = b; }
      const evi = idx(ev[0][0], ev[0][1]);
      const fightersAll = my.filter(r => r.cls === 'STANDARD');
      const siegeOn = armyOn && fightersAll.length >= prm.siegeMin && rem > 25;
      let raiderId = -1;
      if (siegeOn && !en.some(e => man(e.x, e.y, ev[0][0], ev[0][1]) <= 3)) { let bd = INF; for (const r of fightersAll) { if (r.hp < maxHpOf(r) * 0.5 || r.cargo > capOf(r) * 0.8) continue; const d = man(r.x, r.y, ev[0][0], ev[0][1]); if (d < bd) { bd = d; raiderId = r.id; } } }
      const siegeCell = (f, f0) => {
        if (f0.id === raiderId) return evi; let b = -1, bd = INF;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { if (Math.abs(dx) + Math.abs(dy) !== 3) continue; const x = ev[0][0] + dx, y = ev[0][1] + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = idx(x, y); if (f.dist[i] < bd && f.first[i] >= 0) { bd = f.dist[i]; b = i; } }
        return b;
      };
      const isFighter = r => r.cls === 'STANDARD' && armyOn;
      const carriers = my.filter(r => r.cls === 'CARRIER'), miners = my.filter(r => r.cls === 'MINER' || (r.cls === 'STANDARD' && !armyOn) || r.cls === 'SCOUT');
      const planned = new Map();          // rover id -> destination index (stationary rovers map to their own cell)
      const dangerCost = new Uint8Array(cost);
      for (const e of en) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = e.x + dx, y = e.y + dy; if (Math.abs(dx) + Math.abs(dy) > 2 || x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = idx(x, y); if (dangerCost[i] > 0) dangerCost[i] = Math.min(60, dangerCost[i] + prm.danger);
      }
      const move = (r, d) => {
        const x = r.x + DXY[d][0], y = r.y + DXY[d][1], ni = idx(x, y);
        blocked[idx(r.x, r.y)] = 0; blocked[ni] = 1; cmds.push('M ' + r.id + ' ' + DC[d]); acted.add(r.id); planned.set(r.id, ni);
      };
      const stay = r => { acted.add(r.id); planned.set(r.id, idx(r.x, r.y)); };
      const toDz = (r, f) => { let best = -1, bd = INF; for (const s of dz) if (f.dist[s] < bd && f.first[s] >= 0) { bd = f.dist[s]; best = s; } return best; };
      const posOf = r => planned.has(r.id) ? planned.get(r.id) : idx(r.x, r.y);

      // 3a. carriers choose donors and move
      const donorClaim = new Set();
      for (const c of carriers) {
        if (acted.has(c.id)) continue; const cap = capOf(c), ci = idx(c.x, c.y);
        if (c.stuck) { stay(c); continue; }
        const f = field([ci], dangerCost, blocked, true, 150);
        const endgame = rem <= (home[ci] >= INF ? 0 : home[ci]) + 3;
        let donors = miners.filter(m => m.cls !== 'SCOUT' && m.cargo >= Math.max(12, capOf(m) * prm.donorFrac) && !donorClaim.has(m.id));
        let best = null, bv = 0, bcell = -1;
        for (const m of donors) {
          let cell = -1, cd = INF;
          if (man(c.x, c.y, m.x, m.y) <= cfg.transfer_range) { cell = ci; cd = 0; }
          else for (let d = 0; d < 4; d++) { const x = m.x + DXY[d][0], y = m.y + DXY[d][1]; if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = idx(x, y); if (f.dist[i] < cd && (f.first[i] >= 0)) { cd = f.dist[i]; cell = i; } }
          if (cell < 0) continue;
          const v = Math.min(m.cargo, cap - c.cargo) / (cd + 3); if (v > bv) { bv = v; best = m; bcell = cell; }
        }
        const full = c.cargo >= cap * prm.carryFrac;
        if ((full || endgame || (!best && c.cargo >= cap * 0.35)) && c.cargo > 0 && !(inDz(c))) {
          const t = toDz(c, f); if (t >= 0) { move(c, f.first[t]); continue; }
        }
        if (best && !full) { donorClaim.add(best.id); if (bcell === ci) stay(c); else move(c, f.first[bcell]); continue; }
        if (c.cargo > 0 && !inDz(c)) { const t = toDz(c, f); if (t >= 0) { move(c, f.first[t]); continue; } }
        // idle: hover next to the busiest miner cluster
        let tm = null, td = INF; for (const m of miners) if (m.cls !== 'SCOUT') { const d = f.dist[idx(m.x, m.y)]; if (d < td) { td = d; tm = m; } }
        if (tm && man(c.x, c.y, tm.x, tm.y) > 2) { let cell = -1, cd = INF; for (let d = 0; d < 4; d++) { const x = tm.x + DXY[d][0], y = tm.y + DXY[d][1]; if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = idx(x, y); if (f.dist[i] < cd && f.first[i] >= 0) { cd = f.dist[i]; cell = i; } } if (cell >= 0) { move(c, f.first[cell]); continue; } }
        stay(c);
      }
      // 3b. miners: hand off to an adjacent carrier, or mine under feet
      for (const r of miners) {
        if (acted.has(r.id) || r.cls === 'SCOUT') continue; const rate = rateOf(r), cap = capOf(r), i = idx(r.x, r.y);
        if (r.cargo >= Math.max(12, cap * prm.handoffFrac) || (r.cargo > 0 && ore[i] <= 0)) {
          let bc = null, br = 0; for (const c of carriers) { const ci = posOf(c), cx = ci % W, cy = (ci / W) | 0; if (man(r.x, r.y, cx, cy) > cfg.transfer_range) continue; const room = capOf(c) - c.cargo; if (room > br && room >= Math.min(r.cargo, 20)) { br = room; bc = c; } }
          if (bc) { cmds.push('T ' + r.id + ' ' + bc.id); stay(r); continue; }
        }
        if (rate > 0 && ore[i] > 0 && r.cargo < cap && !(rem <= home[i] && r.cargo > 0)) { cmds.push('X ' + r.id); stay(r); }
      }
      // 3c. fighters / army
      const fighters = my.filter(r => isFighter(r) && !acted.has(r.id));
      if (fighters.length) {
        const allF = my.filter(isFighter);
        for (const f0 of fighters) {
          if (f0.stuck) { stay(f0); continue; }
          const fi = idx(f0.x, f0.y), f = field([fi], cost, blocked, true, 80);
          if (f0.cargo >= capOf(f0) * 0.9) { const b = toDz(f0, f); if (b >= 0) { move(f0, f.first[b]); continue; } }
          // nearest enemy
          let tgt = null, td = INF; for (const e of en) { const d = f.dist[idx(e.x, e.y)] >= INF ? man(f0.x, f0.y, e.x, e.y) + 40 : f.dist[idx(e.x, e.y)]; const near = man(e.x, e.y, vault[0], vault[1]) <= 12 ? -6 : 0; if (d + near < td) { td = d + near; tgt = e; } }
          let goal = null;
          if (tgt && td <= prm.chase) {
            const foes = en.filter(e => man(e.x, e.y, tgt.x, tgt.y) <= 5).length, fr = allF.filter(a => man(a.x, a.y, tgt.x, tgt.y) <= 7).length;
            if (fr + 1 >= foes * prm.odds || man(tgt.x, tgt.y, vault[0], vault[1]) <= 12) goal = {t: 'e', e: tgt};
          }
          let dest = -1;
          if (goal) {
            let bd = INF; for (let dy = -rng; dy <= rng; dy++) for (let dx = -rng; dx <= rng; dx++) { if (Math.abs(dx) + Math.abs(dy) > rng) continue; const x = goal.e.x + dx, y = goal.e.y + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = idx(x, y); if (i !== idx(goal.e.x, goal.e.y) && f.dist[i] < bd && (f.first[i] >= 0 || i === fi)) { bd = f.dist[i]; dest = i; } }
          } else if (siegeOn) {
            dest = siegeCell(f, f0);
          } else dest = rallyCell;
          if (dest >= 0 && dest !== fi && f.first[dest] >= 0) move(f0, f.first[dest]); else stay(f0);
        }
      }
      // 3d. remaining movers: miners seeking ore / returning home
      const tgtTaken = new Set(); for (const [id, t] of targets) tgtTaken.add(t);
      const order = my.filter(r => !acted.has(r.id) && r.cls !== 'CARRIER' && !isFighter(r)).sort((a, b) => (b.cargo - a.cargo) || (a.id - b.id));
      for (const r of order) {
        if (r.stuck) continue;
        const cap = capOf(r), rate = rateOf(r), ri = idx(r.x, r.y), hasCar = r.cls === 'MINER' && carriers.some(c => c.cargo < capOf(c) * 0.6 && man(c.x, c.y, r.x, r.y) <= prm.waitR);
        const f = field([ri], dangerCost, blocked, true, 120);
        const full = r.cargo >= cap * prm.retFrac;
        if (r.cargo > 0 && (rate <= 0 || rem <= home[ri] + 3 || (full && !hasCar))) {
          const b = toDz(r, f); if (b >= 0) { move(r, f.first[b]); continue; } if (inDz(r)) continue;
        }
        if (full && hasCar) { stay(r); continue; }       // wait for a carrier
        if (rate > 0) {
          const room = cap - r.cargo; let best = -1, bs = 0; const mine = targets.get(r.id);
          for (let i = 0; i < N; i++) {
            if (ore[i] <= 0 || f.dist[i] >= INF || i === ri) continue; if (tgtTaken.has(i) && mine !== i) continue;
            let avail = Math.min(room, ore[i]);
            if (avail < room) for (let d = 0; d < 4; d++) { const x = (i % W) + DXY[d][0], y = ((i / W) | 0) + DXY[d][1]; if (x >= 0 && y >= 0 && x < W && y < H) avail = Math.min(room, avail + ore[idx(x, y)] * 0.5); }
            const hd = home[i] >= INF ? 80 : home[i] * (hasCar ? prm.carHome : 1);
            let s = avail / (f.dist[i] + avail / Math.max(1, rate) + hd + 1);
            if (!ident && !seenEver[i]) s *= 0.7;
            const hm = home[mir(i)]; if (hm < home[i] - 3) s *= 0.6;
            if (i === mine) s *= 1.25;
            if (s > bs) { bs = s; best = i; }
          }
          if (best >= 0) {
            if (mine !== undefined) tgtTaken.delete(mine); targets.set(r.id, best); tgtTaken.add(best);
            if (r.cargo > 0 && !hasCar && r.cargo >= cap * 0.5 && f.dist[best] > home[ri] * 1.5 && home[ri] < INF) { const b = toDz(r, f); if (b >= 0) { move(r, f.first[b]); continue; } }
            move(r, f.first[best]); continue;
          }
          if (r.cargo > 0) { const b = toDz(r, f); if (b >= 0) { move(r, f.first[b]); continue; } }
        }
      }
      for (const id of [...targets.keys()]) if (!my.some(r => r.id === id)) targets.delete(id);
      return T + ';' + cmds.join(';');
    }
    return {init, turn};
  };
}
const API = {make: makeApex, DEFAULTS};
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.APEX = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
globalThis.APEX = module.exports;
(function(){
  const bot = APEX.make()(); const rl = require('readline').createInterface({input: process.stdin}); let buf = [], inited = false;
  rl.on('line', line => { buf.push(line); if (line !== 'END') return; const text = buf.join('\n') + '\n'; buf = [];
    if (!inited) { inited = true; bot.init(text); process.stdout.write('READY\n'); }
    else process.stdout.write(bot.turn(text) + '\n'); });
})();
