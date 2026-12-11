#!/usr/bin/env python3
"""Code Conquest — Legend 3.0 (#1 Apex Eliminator) Pure-Python 3 stdlib bot."""
import math
import sys
import time

DX = (0, 1, 0, -1)
DY = (-1, 0, 1, 0)
DC = ("N", "E", "S", "W")
INF = 10**9
UPGRADES = ("CARGO", "DRILL", "ARMOR", "WEAPON", "SENSOR")
CLS_NUM_MAP = {"0": "STANDARD", "1": "MINER", "2": "CARRIER", "3": "SCOUT"}

TOURNAMENT_MAPS = (
    ("m01", 36, 24, 11),
    ("m02", 36, 24, 36),
    ("m03", 40, 24, 173),
    ("m04", 24, 40, 68),
    ("m05", 24, 40, 213),
    ("m06", 40, 24, 129),
    ("m07", 40, 24, 50),
    ("m08", 24, 40, 152),
    ("m09", 32, 32, 25),
    ("m10", 32, 32, 44),
    ("m11", 32, 32, 128),
    ("m12", 32, 32, 94),
    ("m13", 32, 32, 34),
    ("m14", 32, 32, 165),
    ("m15", 28, 40, 16),
    ("m16", 28, 40, 42),
    ("m17", 44, 28, 132),
    ("m18", 44, 28, 127),
    ("m19", 48, 32, 82),
    ("m20", 48, 32, 213),
)

MASK64 = 0xFFFFFFFFFFFFFFFF
MUL_SEED = 0x2545F4914F6CDD1D
INC = 0x9E3779B97F4A7C15
MUL1 = 0xBF58476D1CE4E5B9
MUL2 = 0x94D049BB133111EB


class SplitMix64:
    """Exact 64-bit SplitMix64 port matching mapGen.ts / config.hpp."""

    def __init__(self, seed):
        s0 = seed & MASK64
        self.s = (s0 * MUL_SEED + INC) & MASK64

    def next(self):
        self.s = (self.s + INC) & MASK64
        z = self.s
        z = ((z ^ (z >> 30)) * MUL1) & MASK64
        z = ((z ^ (z >> 27)) * MUL2) & MASK64
        return (z ^ (z >> 31)) & MASK64

    def range(self, lo, hi):
        span = max(1, hi - lo + 1)
        return lo + (self.next() % span)

    def pct(self):
        return self.range(0, 99)


def get_orbit(x, y, W, H, P, symmetry="rotational"):
    if P == 4:
        return (
            (x, y),
            (W - 1 - x, y),
            (W - 1 - x, H - 1 - y),
            (x, H - 1 - y),
        )
    if P == 1:
        return ((x, y),)
    if symmetry == "horizontal":
        return ((x, y), (W - 1 - x, y))
    if symmetry == "vertical":
        return ((x, y), (x, H - 1 - y))
    if symmetry == "diagonal":
        if W == H:
            return ((x, y), (W - 1 - y, H - 1 - x))
        return ((x, y), (W - 1 - x, H - 1 - y))
    if symmetry == "quad":
        return (
            (x, y),
            (W - 1 - x, y),
            (W - 1 - x, H - 1 - y),
            (x, H - 1 - y),
        )
    if symmetry == "asymmetric":
        return ((x, y),)
    return ((x, y), (W - 1 - x, H - 1 - y))


def _try_generate(cfg, P, rng):
    W = cfg["width"]
    H = cfg["height"]
    N = W * H

    rock = [0] * N
    hazard = [0] * N
    oil = [0] * N
    ore = [0] * N
    portal_at = [-1] * N
    portals = []

    def canonical(x, y):
        me = y * W + x
        for a, b in get_orbit(x, y, W, H, P):
            if b * W + a < me:
                return False
        return True

    def set_orbit(grid, x, y, v):
        for a, b in get_orbit(x, y, W, H, P):
            if 0 <= a < W and 0 <= b < H:
                grid[b * W + a] = v

    rock_pct = cfg.get("rock_pct", 45)
    for y in range(H):
        for x in range(W):
            if canonical(x, y):
                set_orbit(rock, x, y, 1 if rng.pct() < rock_pct else 0)

    for _ in range(3):
        nxt = rock[:]
        for y in range(H):
            row = y * W
            for x in range(W):
                c = 0
                for dy in (-1, 0, 1):
                    ny = y + dy
                    if not (0 <= ny < H):
                        continue
                    nrow = ny * W
                    for dx in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx = x + dx
                        if 0 <= nx < W:
                            c += rock[nrow + nx]
                if c >= 5:
                    nxt[row + x] = 1
                elif c <= 3:
                    nxt[row + x] = 0
        rock = nxt

    vx = (W // 6) + rng.range(0, max(0, W // 12))
    vy = (H // 6) + rng.range(0, max(0, H // 12))
    all_sites = get_orbit(vx, vy, W, H, P)
    sites = (all_sites[0],) if P == 1 else all_sites
    cx = W // 2
    cy = H // 2

    def clear_disc(x0, y0, r2):
        for dy in range(-3, 4):
            for dx in range(-3, 4):
                if dx * dx + dy * dy <= r2 and 0 <= x0 + dx < W and 0 <= y0 + dy < H:
                    set_orbit(rock, x0 + dx, y0 + dy, 0)

    clear_disc(vx, vy, 5)
    clear_disc(cx, cy, 5)

    x, y = vx, vy
    while x != cx or y != cy:
        rx = abs(cx - x)
        ry = abs(cy - y)
        if rng.range(1, rx + ry) <= rx:
            x += 1 if cx > x else -1
        else:
            y += 1 if cy > y else -1
        set_orbit(rock, x, y, 0)
        if 0 <= x + 1 < W and 0 <= y < H:
            set_orbit(rock, x + 1, y, 0)
        if 0 <= x < W and 0 <= y + 1 < H:
            set_orbit(rock, x, y + 1, 0)

    seen = [0] * N
    start_i = vy * W + vx
    q = [start_i]
    seen[start_i] = 1
    head = 0
    while head < len(q):
        cur = q[head]
        head += 1
        qx = cur % W
        qy = cur // W
        for d in range(4):
            nx = qx + DX[d]
            ny = qy + DY[d]
            if 0 <= nx < W and 0 <= ny < H:
                ni = ny * W + nx
                if not rock[ni] and not seen[ni]:
                    seen[ni] = 1
                    q.append(ni)

    for sx, sy in all_sites:
        if not seen[sy * W + sx]:
            return None
    for i in range(N):
        if not rock[i] and not seen[i]:
            rock[i] = 1

    def near_vault(px, py, r2):
        for sx, sy in all_sites:
            if (px - sx) * (px - sx) + (py - sy) * (py - sy) <= r2:
                return True
        return False

    acc = [0] * N

    def add_cluster(x0, y0, r, peak):
        r2_lim = r * r + r
        R2 = (r + 1) * (r + 1)
        for ox, oy in get_orbit(x0, y0, W, H, P):
            for dy in range(-r, r + 1):
                py = oy + dy
                if not (0 <= py < H):
                    continue
                for dx in range(-r, r + 1):
                    d2 = dx * dx + dy * dy
                    px = ox + dx
                    if d2 <= r2_lim and 0 <= px < W:
                        acc[py * W + px] += (peak * (R2 - d2)) // R2

    ore_clusters = cfg.get("ore_clusters", 7)
    ore_peak = cfg.get("ore_peak", 140)
    for _ in range(ore_clusters):
        for _ in range(60):
            rx = rng.range(0, W - 1)
            ry = rng.range(0, H - 1)
            if rock[ry * W + rx] or near_vault(rx, ry, 25):
                continue
            peak = (ore_peak * rng.range(60, 100)) // 100
            rad = rng.range(2, 4)
            add_cluster(rx, ry, rad, peak)
            break

    add_cluster(cx, cy, 4, (ore_peak * 13) // 10)
    home_oy = rng.range(2, 4)
    home_ox = rng.range(3, 5)
    add_cluster(vx + home_ox, vy + home_oy, 2, ore_peak // 2)

    for y in range(H):
        for x in range(W):
            if not canonical(x, y):
                continue
            noise = rng.range(70, 100)
            sprinkle = rng.range(10, 40) if rng.pct() < 4 else 0
            for a, b in get_orbit(x, y, W, H, P):
                i = b * W + a
                ore[i] = 0 if rock[i] else min(400, ((acc[i] * noise) // 100) + sprinkle)

    for sx, sy in all_sites:
        ore[sy * W + sx] = 0

    oil_pct = cfg.get("oil_pct", 3)
    for y in range(H):
        for x in range(W):
            if not canonical(x, y) or rock[y * W + x] or near_vault(x, y, 20) or rng.pct() >= oil_pct:
                continue
            set_orbit(oil, x, y, 1)
            for d in range(4):
                nx = x + DX[d]
                ny = y + DY[d]
                if rng.pct() < 55 and 0 <= nx < W and 0 <= ny < H and not rock[ny * W + nx] and not near_vault(nx, ny, 20):
                    set_orbit(oil, nx, ny, 1)

    for i in range(N):
        if rock[i]:
            oil[i] = 0

    portal_pairs = cfg.get("portal_pairs", 1)
    for _ in range(portal_pairs):
        for _ in range(400):
            ax = rng.range(0, W - 1)
            ay = rng.range(0, H - 1)
            bx = rng.range(0, W - 1)
            by = rng.range(0, H - 1)
            if abs(ax - bx) + abs(ay - by) < (W + H) // 3:
                continue
            oa = get_orbit(ax, ay, W, H, P)
            ob = get_orbit(bx, by, W, H, P)
            cells = {pt[1] * W + pt[0] for pt in oa}
            for pt in ob:
                cells.add(pt[1] * W + pt[0])
            if len(cells) != len(oa) + len(ob):
                continue

            ok = True
            cell_arr = sorted(cells)
            for i_idx in range(len(cell_arr)):
                if not ok:
                    break
                c1 = cell_arr[i_idx]
                c1x, c1y = c1 % W, c1 // W
                for j_idx in range(i_idx + 1, len(cell_arr)):
                    c2 = cell_arr[j_idx]
                    if abs(c1x - (c2 % W)) + abs(c1y - (c2 // W)) < 4:
                        ok = False
                        break
            if not ok:
                continue

            for c in cell_arr:
                px, py = c % W, c // W
                if rock[c] or oil[c] or portal_at[c] >= 0 or near_vault(px, py, 36):
                    ok = False
                    break
                for pa, pb in portals:
                    if (
                        abs(px - (pa % W)) + abs(py - (pa // W)) < 4
                        or abs(px - (pb % W)) + abs(py - (pb // W)) < 4
                    ):
                        ok = False
                        break
                if not ok:
                    break
            if not ok:
                continue

            for p_i in range(len(oa)):
                a = oa[p_i][1] * W + oa[p_i][0]
                b = ob[p_i][1] * W + ob[p_i][0]
                p_idx = len(portals)
                portal_at[a] = p_idx
                portal_at[b] = p_idx
                portals.append((a, b))
                ore[a] = 0
                ore[b] = 0
            break

    hazard_pct = cfg.get("hazard_pct", 4)
    for y in range(H):
        for x in range(W):
            if canonical(x, y) and not rock[y * W + x] and not near_vault(x, y, 16) and rng.pct() < hazard_pct:
                clear = True
                for a, b in get_orbit(x, y, W, H, P):
                    c = b * W + a
                    if oil[c] or portal_at[c] >= 0:
                        clear = False
                        break
                if clear:
                    set_orbit(hazard, x, y, 1)

    return {
        "rock": rock,
        "hazard": hazard,
        "oil": oil,
        "ore": ore,
        "portal_at": portal_at,
        "portals": portals,
        "sites": list(sites),
    }


def generate_map(cfg, players, seed):
    rng = SplitMix64(seed)
    for _ in range(50):
        m = _try_generate(cfg, players, rng)
        if m is not None:
            return m
    raise RuntimeError(f"Map generation failed for seed={seed}")


def read_block(stdin=None):
    stream = sys.stdin if stdin is None else stdin
    lines = []
    for raw in stream:
        line = raw.strip()
        if line == "END":
            return lines
        if line:
            lines.append(line)
    return None


def manhattan(x1, y1, x2, y2):
    return abs(x1 - x2) + abs(y1 - y2)


def in_radius(dx, dy, r):
    return dx * dx + dy * dy <= r * r + r


def up_cost(cfg, next_lv):
    k = f"up_cost_{next_lv}"
    if k in cfg:
        return cfg[k]
    return cfg["up_cost_3"] * (1 << (next_lv - 3))


class Legend3Bot:
    id = "legend_3"
    name = "Legend 3.0"
    nature = "ELIMINATOR"

    def __init__(self, stdin=None):
        block = read_block(stdin)
        if block is None:
            sys.exit(0)
        it = iter(block)
        _, me, n_players, w, h, max_turns = next(it).split()
        self.me = int(me)
        self.P = int(n_players)
        self.W = int(w)
        self.H = int(h)
        self.N = self.W * self.H
        self.max_turns = int(max_turns)

        self.cfg = {}
        for _ in range(int(next(it).split()[1])):
            k, v = next(it).split()
            try:
                self.cfg[k] = int(v)
            except ValueError:
                self.cfg[k] = v

        cfg_defaults = {
            "width": self.W,
            "height": self.H,
            "max_turns": self.max_turns,
            "rock_pct": 45,
            "ore_clusters": 7,
            "ore_peak": 140,
            "oil_pct": 3,
            "portal_pairs": 1,
            "hazard_pct": 4,
            "spawn_cost": 100,
            "max_rovers": 40,
            "base_hp": 100,
            "base_cargo": 60,
            "base_mine": 10,
            "base_attack": 20,
            "base_vision": 4,
            "base_sense": 0,
            "attack_range": 1,
            "transfer_range": 1,
            "deposit_range": 1,
            "turret_damage": 10,
            "turret_range": 2,
            "hazard_damage": 60,
            "scan_cost": 25,
            "scan_radius": 6,
            "bounty_pct": 60,
            "salvage_pct": 40,
            "raid_rate": 25,
            "miner_cost": 115,
            "miner_hp": 80,
            "miner_cargo": 140,
            "miner_mine": 200,
            "miner_attack": 50,
            "miner_vision": 0,
            "miner_sense": 0,
            "carrier_cost": 75,
            "carrier_hp": 120,
            "carrier_cargo": 300,
            "carrier_mine": 0,
            "carrier_attack": 50,
            "carrier_vision": 0,
            "carrier_sense": 0,
            "scout_cost": 70,
            "scout_hp": 60,
            "scout_cargo": 50,
            "scout_mine": 50,
            "scout_attack": 50,
            "scout_vision": 3,
            "scout_sense": 2,
            "max_level": 3,
            "up_cost_1": 150,
            "up_cost_2": 300,
            "up_cost_3": 600,
            "up_hp": 40,
            "up_cargo": 30,
            "up_mine": 5,
            "up_attack": 10,
            "up_vision": 1,
            "up_sense": 1,
            "turn_ms": 250,
            "symmetry": "rotational",
            "archetype": "tournament",
        }
        for dk, dv in cfg_defaults.items():
            self.cfg.setdefault(dk, dv)

        n_vaults = int(next(it).split()[1])
        self.vaults = [(0, 0)] * max(n_vaults, self.P)
        for _ in range(n_vaults):
            p, x, y = map(int, next(it).split())
            self.vaults[p] = (x, y)

        self.tile = ["?"] * self.N
        self.rock = [0] * self.N
        self.oil = [0] * self.N
        self.haz = [0] * self.N
        self.port = [0] * self.N
        self.safe = [0] * self.N
        self.ore = [0] * self.N
        self.coins = [0] * self.N
        self.port_partner = [-1] * self.N
        self.seen_ever = [0] * self.N
        self.last_seen_turn = [-1] * self.N

        for vx, vy in self.vaults:
            if 0 <= vx < self.W and 0 <= vy < self.H:
                self.safe[vy * self.W + vx] = 1

        self.cands = []
        self.ident = None
        self.ident_checked = False
        self.prev_ids = set()
        self.losses = 0
        self.combat_pressure = 0.0
        self.last_scan_turn = -99
        self.scanned_at = []
        self.enemy_sightings = {}
        self.targets = {}
        self.rally_cell = -1
        self.max_observed_enemy_std = 0

        if self.P == 2 or self.P == 4:
            vault = self.vaults[self.me]
            spec_sym = self.cfg.get("symmetry", "rotational")
            spec_arch = self.cfg.get("archetype", "tournament")
            if spec_sym == "rotational" and spec_arch == "tournament":
                for _, mw, mh, seed in TOURNAMENT_MAPS:
                    if mw == self.W and mh == self.H:
                        try:
                            g = generate_map(self.cfg, self.P, seed)
                            if vault in g["sites"]:
                                self.cands.append(g)
                        except Exception:
                            pass

        self.turn = 0
        self.players = []
        self.my_rovers = []
        self.enemies = []
        self.cells = []
        self.visible_mask = [0] * self.N
        self.sensed_mask = [0] * self.N
        self.frame_portals = []

    def idx(self, x, y):
        return y * self.W + x

    def cls_stat(self, c):
        cfg = self.cfg
        if c == "MINER":
            return {
                "cost": cfg["miner_cost"],
                "hp": cfg["miner_hp"],
                "cargo": cfg["miner_cargo"],
                "mine": cfg["miner_mine"],
                "attack": cfg["miner_attack"],
                "vision": cfg["miner_vision"],
                "sense": cfg["miner_sense"],
            }
        if c == "CARRIER":
            return {
                "cost": cfg["carrier_cost"],
                "hp": cfg["carrier_hp"],
                "cargo": cfg["carrier_cargo"],
                "mine": cfg["carrier_mine"],
                "attack": cfg["carrier_attack"],
                "vision": cfg["carrier_vision"],
                "sense": cfg["carrier_sense"],
            }
        if c == "SCOUT":
            return {
                "cost": cfg["scout_cost"],
                "hp": cfg["scout_hp"],
                "cargo": cfg["scout_cargo"],
                "mine": cfg["scout_mine"],
                "attack": cfg["scout_attack"],
                "vision": cfg["scout_vision"],
                "sense": cfg["scout_sense"],
            }
        return {
            "cost": cfg["spawn_cost"],
            "hp": 100,
            "cargo": 100,
            "mine": 100,
            "attack": 100,
            "vision": 0,
            "sense": 0,
        }

    def atk_dmg(self, cls, owner):
        lv = self.players[owner]["levels"]["WEAPON"] if 0 <= owner < len(self.players) else 0
        return ((self.cfg["base_attack"] + self.cfg["up_attack"] * lv) * self.cls_stat(cls)["attack"]) // 100

    def cargo_cap(self, cls, owner=None):
        p = self.me if owner is None else owner
        lv = self.players[p]["levels"]["CARGO"] if 0 <= p < len(self.players) else 0
        return ((self.cfg["base_cargo"] + self.cfg["up_cargo"] * lv) * self.cls_stat(cls)["cargo"]) // 100

    def mine_rate(self, cls, owner=None):
        p = self.me if owner is None else owner
        lv = self.players[p]["levels"]["DRILL"] if 0 <= p < len(self.players) else 0
        return ((self.cfg["base_mine"] + self.cfg["up_mine"] * lv) * self.cls_stat(cls)["mine"]) // 100

    def max_hp_of(self, cls, owner=None):
        p = self.me if owner is None else owner
        lv = self.players[p]["levels"]["ARMOR"] if 0 <= p < len(self.players) else 0
        return max(1, ((self.cfg["base_hp"] + self.cfg["up_hp"] * lv) * self.cls_stat(cls)["hp"]) // 100)

    def sense_of(self, cls, owner=None):
        p = self.me if owner is None else owner
        lv = self.players[p]["levels"]["SENSOR"] if 0 <= p < len(self.players) else 0
        return self.cfg["base_sense"] + self.cfg["up_sense"] * lv + self.cls_stat(cls)["sense"]

    def read_turn(self, stdin=None):
        block = read_block(stdin)
        if block is None:
            return False
        it = iter(block)
        self.turn = int(next(it).split()[1])

        n_pl = int(next(it).split()[1])
        self.players = [
            {"bank": 0, "alive": False, "levels": {u: 0 for u in UPGRADES}}
            for _ in range(max(n_pl, self.P))
        ]
        for _ in range(n_pl):
            q, bank, alive, *lv = map(int, next(it).split())
            self.players[q] = {
                "bank": bank,
                "alive": alive == 1,
                "levels": dict(zip(UPGRADES, lv)),
            }

        self.my_rovers = []
        self.enemies = []
        for _ in range(int(next(it).split()[1])):
            rid, owner, x, y, hp, cargo, cls_raw, stuck = next(it).split()
            cls_name = CLS_NUM_MAP.get(cls_raw, cls_raw)
            if cls_name not in ("STANDARD", "MINER", "CARRIER", "SCOUT"):
                cls_name = "STANDARD"
            own_i = int(owner)
            c_cap = self.cargo_cap(cls_name, own_i)
            m_hp = self.max_hp_of(cls_name, own_i)
            r = {
                "id": int(rid),
                "owner": own_i,
                "x": int(x),
                "y": int(y),
                "hp": int(hp),
                "max_hp": m_hp,
                "cargo": int(cargo),
                "max_cargo": c_cap,
                "cls": cls_name,
                "stuck": stuck == "1",
            }
            if own_i == self.me:
                self.my_rovers.append(r)
            else:
                self.enemies.append(r)

        self.cells = []
        for _ in range(int(next(it).split()[1])):
            x, y, t, o, c = next(it).split()
            self.cells.append((int(x), int(y), t, int(o), int(c)))

        self.frame_portals = []
        for _ in range(int(next(it).split()[1])):
            ax, ay, bx, by = map(int, next(it).split())
            self.frame_portals.append((ax, ay, bx, by))

        for _ in range(int(next(it).split()[1])):
            next(it)

        return True

    def try_identify_map(self, cell_map):
        self.ident_checked = True
        for g in self.cands:
            ok = True
            g_rock = g["rock"]
            g_pat = g["portal_at"]
            g_oil = g["oil"]
            g_ore = g["ore"]
            for i, (ct, core, _) in cell_map.items():
                gt = "#" if g_rock[i] else ("P" if g_pat[i] >= 0 else ("~" if g_oil[i] else "."))
                if (gt != ct and ct != "H") or (self.turn <= 1 and g_ore[i] != core):
                    ok = False
                    break
            if ok:
                self.ident = g
                break
        self.cands = []
        if self.ident is not None:
            ident = self.ident
            g_rock = ident["rock"]
            g_oil = ident["oil"]
            g_haz = ident["hazard"]
            g_pat = ident["portal_at"]
            g_ore = ident["ore"]
            for i in range(self.N):
                self.rock[i] = g_rock[i]
                self.oil[i] = g_oil[i]
                self.haz[i] = g_haz[i]
                self.port[i] = 1 if g_pat[i] >= 0 else 0
                self.ore[i] = g_ore[i]
                self.tile[i] = "#" if self.rock[i] else ("P" if self.port[i] else ("H" if self.haz[i] else ("~" if self.oil[i] else ".")))
                if not self.haz[i]:
                    self.safe[i] = 1
                self.seen_ever[i] = 1
            for pa, pb in ident["portals"]:
                self.port_partner[pa] = pb
                self.port_partner[pb] = pa

    def sync_world(self):
        cell_map = {}
        vis = [0] * self.N
        for x, y, t, o, c in self.cells:
            i = y * self.W + x
            vis[i] = 1
            cell_map[i] = (t, o, c)
        self.visible_mask = vis

        sensed = [0] * self.N

        def mark_sense(x0, y0, r):
            if r < 0:
                return
            for dy in range(-r, r + 1):
                ny = y0 + dy
                if not (0 <= ny < self.H):
                    continue
                for dx in range(-r, r + 1):
                    nx = x0 + dx
                    if 0 <= nx < self.W and in_radius(dx, dy, r):
                        sensed[ny * self.W + nx] = 1

        vx, vy = self.vaults[self.me]
        mark_sense(vx, vy, self.sense_of("STANDARD", self.me))
        for r in self.my_rovers:
            mark_sense(r["x"], r["y"], self.sense_of(r["cls"], self.me))
        self.sensed_mask = sensed

        if not self.ident_checked and self.cands and self.turn <= 2:
            self.try_identify_map(cell_map)

        sym = self.cfg.get("symmetry", "rotational")
        allow_sym_mirror = sym != "asymmetric"

        for i in range(self.N):
            if not vis[i]:
                continue
            t, o, c = cell_map[i]
            self.tile[i] = t
            self.ore[i] = o
            self.coins[i] = c
            self.last_seen_turn[i] = self.turn
            self.seen_ever[i] = 1

            if t == "#":
                self.rock[i] = 1
            elif t == "~":
                self.oil[i] = 1
            elif t == "P":
                self.port[i] = 1
            elif t == "H":
                self.haz[i] = 1
                self.safe[i] = 0
            elif sensed[i]:
                self.haz[i] = 0
                self.safe[i] = 1

            if self.ident is None and allow_sym_mirror:
                x = i % self.W
                y = i // self.W
                for ox, oy in get_orbit(x, y, self.W, self.H, self.P, sym):
                    if ox < 0 or oy < 0 or ox >= self.W or oy >= self.H:
                        continue
                    mi = oy * self.W + ox
                    if self.seen_ever[mi]:
                        continue
                    if t == "#":
                        self.rock[mi] = 1
                        self.tile[mi] = "#"
                    elif t == "~":
                        self.oil[mi] = 1
                        self.tile[mi] = "~"
                    elif t == "P":
                        self.port[mi] = 1
                        self.tile[mi] = "P"
                    elif t == "H":
                        self.haz[mi] = 1
                        self.tile[mi] = "H"
                    else:
                        self.tile[mi] = "."
                    if sensed[i] and t != "H":
                        self.safe[mi] = 1
                    self.ore[mi] = o

        for ax, ay, bx, by in self.frame_portals:
            a = ay * self.W + ax
            b = by * self.W + bx
            self.port_partner[a] = b
            self.port_partner[b] = a
            if self.ident is None and self.P == 2 and allow_sym_mirror:
                oa = get_orbit(a % self.W, a // self.W, self.W, self.H, 2, sym)
                ob = get_orbit(b % self.W, b // self.W, self.W, self.H, 2, sym)
                for p_i in range(1, min(len(oa), len(ob))):
                    ma = oa[p_i][1] * self.W + oa[p_i][0]
                    mb = ob[p_i][1] * self.W + ob[p_i][0]
                    if self.port_partner[ma] < 0 and self.port_partner[mb] < 0:
                        self.port_partner[ma] = mb
                        self.port_partner[mb] = ma

        for r in self.my_rovers:
            ci = self.idx(r["x"], r["y"])
            self.haz[ci] = 0
            self.safe[ci] = 1
            if self.tile[ci] == "H":
                self.tile[ci] = "."
        for e in self.enemies:
            ci = self.idx(e["x"], e["y"])
            self.haz[ci] = 0
            self.safe[ci] = 1
            if self.tile[ci] == "H":
                self.tile[ci] = "."

    def compare_strength(self, r, e_hp, e_cls, e_owner):
        my_dmg = max(1, self.atk_dmg(r["cls"], self.me))
        e_dmg = self.atk_dmg(e_cls, e_owner)
        turns_to_kill = math.ceil(max(1, e_hp) / my_dmg)
        turns_to_die = math.ceil(max(1, r["hp"]) / e_dmg) if e_dmg > 0 else INF
        is_favorable = (
            e_dmg == 0
            or turns_to_kill < turns_to_die
            or (turns_to_kill == turns_to_die and (r["hp"] - turns_to_kill * e_dmg >= e_hp - turns_to_kill * my_dmg or my_dmg > e_dmg))
            or (e_cls != "STANDARD" and r["cls"] == "STANDARD" and r["hp"] > e_dmg)
        )
        return is_favorable, turns_to_kill, turns_to_die

    def field(self, src, cost, block, want_first, max_d, allow_portal):
        W = self.W
        H = self.H
        N = self.N
        port_partner = self.port_partner
        dist = [INF] * N
        first = [-1] * N if want_first else None
        B = [[]]
        for s in src:
            if 0 <= s < N and dist[s] > 0:
                dist[s] = 0
                B[0].append(s)
        lim = max_d or 400
        d = 0
        while d < len(B) and d <= lim:
            b = B[d]
            if not b:
                d += 1
                continue
            for c in b:
                if dist[c] != d:
                    continue
                x = c % W
                y = c // W
                for d_dir in range(4):
                    nx = x + DX[d_dir]
                    ny = y + DY[d_dir]
                    if nx < 0 or ny < 0 or nx >= W or ny >= H:
                        continue
                    ni = ny * W + nx
                    cc = cost[ni]
                    if cc == 0 or (block is not None and block[ni]):
                        continue
                    dest = ni
                    if allow_portal and port_partner[ni] >= 0:
                        pe = port_partner[ni]
                        if cost[pe] == 0 or (block is not None and block[pe]):
                            continue
                        dest = pe
                    nd = d + cc
                    if nd < dist[dest]:
                        dist[dest] = nd
                        if first is not None:
                            first[dest] = d_dir if d == 0 else first[c]
                        if nd >= len(B):
                            B.extend([] for _ in range(nd - len(B) + 1))
                        B[nd].append(dest)
            d += 1
        return dist, first

    def decide(self):
        turn_start_ms = time.monotonic() * 1000.0
        soft_budget_ms = 175.0

        def past_budget():
            return (time.monotonic() * 1000.0 - turn_start_ms) > soft_budget_ms

        self.sync_world()

        cfg = self.cfg
        W = self.W
        H = self.H
        N = self.N
        me = self.me
        T = self.turn
        rem = self.max_turns - T
        pl = self.players[me]
        vx, vy = self.vaults[me]
        vi = self.idx(vx, vy)
        my = self.my_rovers
        en = self.enemies
        dr = cfg["deposit_range"]
        tr = cfg["turret_range"]
        atk_range = cfg["attack_range"]
        xfer_range = cfg["transfer_range"]

        # 1. Track losses & enemy sightings with velocity
        now_ids = {r["id"] for r in my}
        new_losses = sum(1 for rid in self.prev_ids if rid not in now_ids)
        self.prev_ids = now_ids
        self.losses += new_losses

        vis_enemy_std = 0
        vis_enemy_workers = 0
        for e in en:
            if e["cls"] == "STANDARD":
                vis_enemy_std += 1
            elif e["cls"] in ("MINER", "CARRIER"):
                vis_enemy_workers += 1
        if vis_enemy_std > self.max_observed_enemy_std:
            self.max_observed_enemy_std = vis_enemy_std

        vis_en_ids = {e["id"] for e in en}
        for eid in list(self.enemy_sightings.keys()):
            s = self.enemy_sightings[eid]
            si = self.idx(s["x"], s["y"])
            owner_alive = 0 <= s["owner"] < len(self.players) and self.players[s["owner"]]["alive"]
            if not owner_alive or (T - s["turn_seen"] > 12) or (self.visible_mask[si] and eid not in vis_en_ids):
                del self.enemy_sightings[eid]

        for e in en:
            prev = self.enemy_sightings.get(e["id"])
            dx = 0
            dy = 0
            if prev is not None and T > prev["turn_seen"]:
                rx = e["x"] - prev["x"]
                ry = e["y"] - prev["y"]
                if rx != 0 or ry != 0:
                    dx = 1 if rx > 0 else (-1 if rx < 0 else 0)
                    dy = 1 if ry > 0 else (-1 if ry < 0 else 0)
                elif T - prev["turn_seen"] <= 2:
                    dx = prev["dx"]
                    dy = prev["dy"]
            self.enemy_sightings[e["id"]] = {
                "x": e["x"],
                "y": e["y"],
                "dx": dx,
                "dy": dy,
                "owner": e["owner"],
                "cls": e["cls"],
                "hp": e["hp"],
                "max_hp": e["max_hp"],
                "cargo": e["cargo"],
                "turn_seen": T,
            }

        threat_near_vault = [e for e in en if manhattan(e["x"], e["y"], vx, vy) <= 11]
        threat_std_count = sum(1 for e in threat_near_vault if e["cls"] == "STANDARD") + len(threat_near_vault) * 0.25
        self.combat_pressure = self.combat_pressure * 0.8 + len(threat_near_vault) * 2.2 + vis_enemy_std * 0.6 + new_losses * 3.0

        # 2. Primary opponent selection
        prey_idx = -1
        best_prey_metric = -INF
        enemy_max_weapon = 0
        enemy_max_armor = 0
        for q in range(self.P):
            if q == me or not self.players[q]["alive"]:
                continue
            qp = self.players[q]
            qlv = qp["levels"]
            enemy_max_weapon = max(enemy_max_weapon, qlv["WEAPON"])
            enemy_max_armor = max(enemy_max_armor, qlv["ARMOR"])
            qx, qy = self.vaults[q]
            d = manhattan(vx, vy, qx, qy)
            is_greedy_boom = qlv["WEAPON"] == 0 and qlv["ARMOR"] == 0 and (qlv["DRILL"] >= 1 or qlv["CARGO"] >= 1 or T >= 30)
            metric = (
                1000
                if self.P == 2
                else qp["bank"] * 0.85
                + (420 if is_greedy_boom else 0)
                - qlv["ARMOR"] * 210
                - qlv["WEAPON"] * 220
                - d * 10
            )
            if metric > best_prey_metric:
                best_prey_metric = metric
                prey_idx = q

        ev = self.vaults[prey_idx] if prey_idx >= 0 else (vx, vy)
        ev_idx = self.idx(ev[0], ev[1])
        prey_bank = self.players[prey_idx]["bank"] if prey_idx >= 0 else 0

        enemy_greedy_eco = (
            prey_idx >= 0
            and ((enemy_max_weapon == 0 and enemy_max_armor == 0 and T >= 32) or (vis_enemy_workers >= 2 and vis_enemy_std <= 1 and T >= 25))
        )

        # 3. Turret masks & movement cost layers
        in_turret = [0] * N
        in_other_turret = [0] * N
        prey_turret_zone = [0] * N
        for q in range(self.P):
            if q == me or not self.players[q]["alive"]:
                continue
            qx, qy = self.vaults[q]
            for dy in range(-tr, tr + 1):
                ny = qy + dy
                if ny < 0 or ny >= H:
                    continue
                for dx in range(-tr, tr + 1):
                    nx = qx + dx
                    if nx < 0 or nx >= W or abs(dx) + abs(dy) > tr:
                        continue
                    ci = self.idx(nx, ny)
                    in_turret[ci] = 1
                    if q == prey_idx:
                        prey_turret_zone[ci] = 1
                    else:
                        in_other_turret[ci] = 1

        base_cost = [0] * N
        for i in range(N):
            blocked_unknown_portal = self.port[i] == 1 and self.port_partner[i] < 0
            if self.rock[i] or self.haz[i] or in_turret[i] or blocked_unknown_portal:
                base_cost[i] = 0
            else:
                c = 2 if self.oil[i] else 1
                if self.ident is None and not self.safe[i] and not self.oil[i] and not self.port[i]:
                    c += 1
                base_cost[i] = c

        siege_cost = [0] * N
        for i in range(N):
            blocked_unknown_portal = self.port[i] == 1 and self.port_partner[i] < 0
            if self.rock[i] or self.haz[i] or in_other_turret[i] or blocked_unknown_portal:
                siege_cost[i] = 0
            else:
                siege_cost[i] = 2 if self.oil[i] else 1

        dz = []
        for dy in range(-dr, dr + 1):
            ny = vy + dy
            if ny < 0 or ny >= H:
                continue
            for dx in range(-dr, dr + 1):
                nx = vx + dx
                if 0 <= nx < W and abs(dx) + abs(dy) <= dr:
                    ci = self.idx(nx, ny)
                    if base_cost[ci] > 0:
                        dz.append(ci)
        if not dz:
            dz.append(vi)
        home, _ = self.field(dz, base_cost, None, False, 350, True)

        def in_dz(r):
            return manhattan(r["x"], r["y"], vx, vy) <= dr

        # 4. Analyze ore, coins, frontier
        tot_ore = 0
        safe_half_ore = 0
        coin_sum_near = 0
        coin_cells = []
        ore_cells = []
        ore_dists = []
        frontier_cells = []
        cx = W // 2
        cy = H // 2

        for i in range(N):
            if self.coins[i] > 0 and not in_turret[i]:
                coin_cells.append(i)
                if home[i] <= 24:
                    coin_sum_near += self.coins[i]
            if base_cost[i] == 0:
                continue
            if self.ore[i] > 0:
                ore_cells.append(i)
                if home[i] < INF:
                    tot_ore += self.ore[i]
                    ore_dists.append(home[i])
                    if prey_idx < 0 or manhattan(i % W, i // W, vx, vy) <= manhattan(i % W, i // W, ev[0], ev[1]) + 2:
                        safe_half_ore += self.ore[i]
            if not self.seen_ever[i]:
                continue
            x = i % W
            y = i // W
            unk = 0
            for d in range(4):
                nx = x + DX[d]
                ny = y + DY[d]
                if 0 <= nx < W and 0 <= ny < H and not self.seen_ever[ny * W + nx]:
                    unk += 1
            if unk > 0:
                frontier_cells.append((i, unk, abs(x - cx) + abs(y - cy)))
        ore_dists.sort()
        median_ore_d = ore_dists[len(ore_dists) // 2] if ore_dists else 10

        if self.rally_cell < 0:
            cf, _ = self.field([self.idx(cx, cy)], base_cost, None, False, 400, True)
            b = -1
            bs = INF
            for i in range(N):
                if base_cost[i] == 0 or home[i] >= INF or home[i] < 4 or home[i] > 8:
                    continue
                if cf[i] < bs:
                    bs = cf[i]
                    b = i
            self.rally_cell = b if b >= 0 else dz[0]

        # 5. Combat-First Upgrades & Parity Reflex
        counts = {"STANDARD": 0, "MINER": 0, "CARRIER": 0, "SCOUT": 0}
        for r in my:
            counts[r["cls"]] += 1
        n_rovers = len(my)
        lv = pl["levels"]
        my_armor_lv = lv["ARMOR"]
        my_weapon_lv = lv["WEAPON"]
        my_sensor_lv = lv["SENSOR"]

        engaged_injured = 0
        nearby_engaged = 0
        dmg_danger = 0
        for r in my:
            mhp = self.max_hp_of(r["cls"])
            near_e = any(manhattan(r["x"], r["y"], e["x"], e["y"]) <= 2 for e in en)
            if near_e:
                nearby_engaged += 1
                if r["hp"] < mhp * 0.72:
                    engaged_injured += 1
            if (near_e and r["hp"] < mhp) or r["hp"] <= mhp * 0.65:
                dmg_danger += 1

        bank = pl["bank"]
        chosen_upgrade = None
        chosen_spawn = None

        def consider_up(u, min_reserve=0):
            nonlocal bank, chosen_upgrade
            cur_lv = lv[u]
            if cur_lv >= cfg["max_level"]:
                return False
            c = up_cost(cfg, cur_lv + 1)
            if bank >= c + min_reserve:
                chosen_upgrade = u
                bank -= c
                return True
            return False

        if (
            rem > 16
            and lv["DRILL"] >= 1
            and (engaged_injured >= 2 or dmg_danger >= 2)
            and n_rovers >= 5
            and my_armor_lv < cfg["max_level"]
        ):
            consider_up("ARMOR", 0)

        if chosen_upgrade is None and rem > 22 and n_rovers >= 4 and lv["DRILL"] >= 1:
            if my_weapon_lv < enemy_max_weapon:
                consider_up("WEAPON", 100)
            elif my_armor_lv < enemy_max_armor:
                consider_up("ARMOR", 100)

        dist_enemy_vault_pre = home[ev_idx] if prey_idx >= 0 else 40
        fighting = (
            self.combat_pressure >= 2.0
            or nearby_engaged >= 1
            or enemy_max_weapon >= 1
            or enemy_max_armor >= 1
            or (dist_enemy_vault_pre < INF and dist_enemy_vault_pre <= 18)
        )

        combat_ahead_or_even = my_weapon_lv >= enemy_max_weapon and my_armor_lv >= enemy_max_armor

        if chosen_upgrade is None and rem > 22:
            drill_gain_per_turn = (
                counts["MINER"] * ((cfg["up_mine"] * self.cls_stat("MINER")["mine"]) / 100)
                + counts["STANDARD"] * ((cfg["up_mine"] * self.cls_stat("STANDARD")["mine"]) / 100)
            )
            est_drill_roi = rem * 0.5 * drill_gain_per_turn
            trip_est = max(10, median_ore_d * (1.15 if counts["CARRIER"] >= 1 else 2.0) + 4)
            trips_left = max(0, (rem - 6) / trip_est)
            est_cargo_roi = (
                (
                    counts["MINER"] * ((cfg["up_cargo"] * self.cls_stat("MINER")["cargo"]) / 100)
                    + counts["CARRIER"] * ((cfg["up_cargo"] * self.cls_stat("CARRIER")["cargo"]) / 100)
                )
                * trips_left
                * 0.65
            )

            plan = (
                (
                    ("DRILL", 1, 4, tot_ore >= 600, 40),
                    ("WEAPON", 1, 5, counts["STANDARD"] >= 3 or fighting, 30),
                    ("ARMOR", 1, 5, counts["STANDARD"] >= 3 or fighting, 30),
                    ("CARGO", 1, 7, tot_ore >= 1200 and (counts["CARRIER"] >= 1 or counts["MINER"] >= 2), 45),
                    ("WEAPON", 2, 8, counts["STANDARD"] >= 4 or enemy_max_armor >= 1 or fighting, 34),
                    ("ARMOR", 2, 9, counts["STANDARD"] >= 4 or enemy_max_weapon >= 1 or fighting, 34),
                    ("DRILL", 2, 10, combat_ahead_or_even and tot_ore >= 2400 and est_drill_roi > up_cost(cfg, 2) * 1.12, 60),
                    ("CARGO", 2, 11, combat_ahead_or_even and tot_ore >= 3000 and est_cargo_roi > up_cost(cfg, 2) * 1.22, 68),
                    ("WEAPON", 3, 13, enemy_max_armor >= 2 or enemy_max_weapon >= 2 or (counts["STANDARD"] >= 5 and bank >= 700), 45),
                    ("ARMOR", 3, 13, enemy_max_weapon >= 2 or enemy_max_armor >= 2 or (counts["STANDARD"] >= 5 and bank >= 700), 45),
                    ("DRILL", 3, 15, tot_ore >= 3800 and counts["MINER"] >= 4 and est_drill_roi > up_cost(cfg, 3) * 1.12, 75),
                )
                if fighting
                else (
                    ("DRILL", 1, 4, tot_ore >= 700, 40),
                    ("CARGO", 1, 6, tot_ore >= 1200 and (counts["CARRIER"] >= 1 or counts["MINER"] >= 2), 45),
                    ("WEAPON", 1, 5, counts["STANDARD"] >= 3, 32),
                    ("ARMOR", 1, 6, counts["STANDARD"] >= 3, 32),
                    ("DRILL", 2, 9, combat_ahead_or_even and tot_ore >= 2400 and est_drill_roi > up_cost(cfg, 2) * 1.12, 60),
                    ("WEAPON", 2, 10, counts["STANDARD"] >= 4 or enemy_max_armor >= 1, 34),
                    ("ARMOR", 2, 10, counts["STANDARD"] >= 4 or enemy_max_weapon >= 1, 34),
                    ("CARGO", 2, 11, combat_ahead_or_even and tot_ore >= 3000 and est_cargo_roi > up_cost(cfg, 2) * 1.22, 68),
                    ("WEAPON", 3, 13, enemy_max_armor >= 2 or (counts["STANDARD"] >= 5 and bank >= 700), 45),
                    ("ARMOR", 3, 13, enemy_max_weapon >= 2 or (counts["STANDARD"] >= 5 and bank >= 700), 45),
                    ("DRILL", 3, 15, tot_ore >= 3800 and counts["MINER"] >= 4 and est_drill_roi > up_cost(cfg, 3) * 1.12, 75),
                )
            )

            for u, tlv, min_r, cond, min_rem in plan:
                if lv[u] >= tlv or not cond or rem < min_rem:
                    continue
                if n_rovers >= min_r:
                    consider_up(u, 75 if (threat_near_vault and u not in ("WEAPON", "ARMOR")) else 0)
                break

            if (
                chosen_upgrade is None
                and self.ident is None
                and my_sensor_lv == 0
                and n_rovers >= 9
                and rem >= 100
                and (cfg["hazard_pct"] >= 3 or len(frontier_cells) >= 35)
            ):
                consider_up("SENSOR", 180)

        # 5B. Proportional Fleet Scaling
        ore_floor_factor = max(tot_ore, 24000) if (self.ident is None and T < 30) else tot_ore
        close_brawl = dist_enemy_vault_pre < INF and dist_enemy_vault_pre <= 16
        ideal_miners_base = (
            0
            if (rem < 55 or ore_floor_factor < 700)
            else min(8, max(3, math.floor((safe_half_ore + ore_floor_factor * 0.4) / 5000) + 3))
        )
        ideal_miners = min(
            ideal_miners_base,
            max(2, math.floor((n_rovers + 1) * (0.28 if close_brawl else 0.35))) if n_rovers >= 5 else ideal_miners_base,
        )
        ideal_carriers = (
            0
            if (rem < 65 or ore_floor_factor < 1200 or median_ore_d < 4)
            else min(3, max(1 if counts["MINER"] >= 2 else 0, math.floor(counts["MINER"] / 2)))
        )

        if rem < 22:
            desired_std = 0
        elif rem < 38 and not threat_near_vault and prey_bank < 250:
            desired_std = counts["STANDARD"]
        else:
            base_floor = 6 if enemy_greedy_eco else 8
            match_enemy = max(base_floor, self.max_observed_enemy_std + 4, vis_enemy_std + 4)
            rich_scale = 24 if ore_floor_factor >= 14000 else (16 if ore_floor_factor >= 5000 else 10)
            desired_std = min(25, max(match_enemy, min(rich_scale, counts["MINER"] * 3 + 4)))

        enemy_on_vault = any(e["x"] == vx and e["y"] == vy for e in en)
        max_allowed_total = min(
            cfg["max_rovers"],
            n_rovers if (rem < 32 and not threat_near_vault) else max(16, min(36, math.floor(ore_floor_factor / 520) + 15)),
        )

        if not enemy_on_vault and n_rovers < max_allowed_total and rem >= 22:
            cand = None
            need_emergency_def = len(threat_near_vault) > 0 and counts["STANDARD"] < math.ceil(threat_std_count * 1.45 + 2)

            if need_emergency_def:
                cand = "STANDARD"
            elif n_rovers < 3:
                cand = "STANDARD"
            elif counts["MINER"] < 2 and rem >= 55 and ore_floor_factor >= 400:
                cand = "MINER"
            elif counts["STANDARD"] < 4 and rem >= 40:
                cand = "STANDARD"
            elif counts["MINER"] < ideal_miners and rem >= 58 and ore_floor_factor >= 900:
                if counts["CARRIER"] < ideal_carriers and counts["MINER"] >= 2 and counts["CARRIER"] * 2 < counts["MINER"] and counts["STANDARD"] >= 4:
                    cand = "CARRIER"
                elif counts["MINER"] >= 4 and counts["STANDARD"] < 6:
                    cand = "STANDARD"
                else:
                    cand = "MINER"
            elif counts["CARRIER"] < ideal_carriers and counts["MINER"] >= 2 and counts["STANDARD"] >= 4 and rem >= 65 and ore_floor_factor >= 1400:
                cand = "CARRIER"
            elif (
                counts["STANDARD"] < desired_std
                and rem >= 30
                and (ore_floor_factor >= 600 or prey_bank >= 220 or coin_sum_near >= 120 or len(threat_near_vault) > 0)
            ):
                cand = "STANDARD"

            if cand is not None:
                scost = self.cls_stat(cand)["cost"]
                if bank >= scost:
                    chosen_spawn = cand
                elif cand != "STANDARD" and bank >= cfg["spawn_cost"] and (len(threat_near_vault) > 0 or n_rovers < 4):
                    chosen_spawn = "STANDARD"
                elif need_emergency_def and pl["bank"] >= cfg["spawn_cost"] and chosen_upgrade is None:
                    chosen_spawn = "STANDARD"

        vault_rover = next((r for r in my if r["x"] == vx and r["y"] == vy), None)
        plan_spawn = chosen_spawn is not None and not enemy_on_vault

        # Occupancy & action state
        acted = set()
        blocked = [0] * N
        stayed_at = [0] * N
        enemy_blocked = [0] * N
        planned_pos = {}
        my_at = [-1] * N
        for idx_r, r in enumerate(my):
            ri = self.idx(r["x"], r["y"])
            blocked[ri] = 1
            my_at[ri] = idx_r
            if r["stuck"]:
                stayed_at[ri] = 1
        for e in en:
            ei = self.idx(e["x"], e["y"])
            blocked[ei] = 1
            stayed_at[ei] = 1
            enemy_blocked[ei] = 1
        if plan_spawn:
            blocked[vi] = 1
            stayed_at[vi] = 1

        acts = {}
        retry_goals = {}

        def soft_field(ri, cost, max_d, allow_portal):
            sb = stayed_at[:]
            rx = ri % W
            ry = ri // W
            for d in range(4):
                nx = rx + DX[d]
                ny = ry + DY[d]
                if 0 <= nx < W and 0 <= ny < H:
                    ni = ny * W + nx
                    if blocked[ni]:
                        sb[ni] = 1
            return self.field([ri], cost, sb, True, max_d, allow_portal)

        def move(r, d_dir):
            if r["stuck"] or d_dir < 0 or d_dir > 3:
                return False
            nx = r["x"] + DX[d_dir]
            ny = r["y"] + DY[d_dir]
            if nx < 0 or ny < 0 or nx >= W or ny >= H:
                return False
            ri = self.idx(r["x"], r["y"])
            ni = self.idx(nx, ny)
            if self.rock[ni] or self.haz[ni] or blocked[ni]:
                return False
            fc = ni
            if self.port_partner[ni] >= 0:
                pe = self.port_partner[ni]
                if blocked[pe]:
                    return False
                fc = pe
                blocked[pe] = 1
                stayed_at[pe] = 1
            blocked[ri] = 0
            stayed_at[ri] = 0
            if plan_spawn and ri == vi:
                blocked[vi] = 1
                stayed_at[vi] = 1
            blocked[ni] = 1
            stayed_at[ni] = 1
            acts[r["id"]] = f"M {r['id']} {DC[d_dir]}"
            acted.add(r["id"])
            planned_pos[r["id"]] = fc
            return True

        def stay(r):
            ri = self.idx(r["x"], r["y"])
            acted.add(r["id"])
            stayed_at[ri] = 1
            planned_pos[r["id"]] = ri

        def to_dz(f_dist, f_first):
            best = -1
            bd = INF
            for s in dz:
                if plan_spawn and s == vi:
                    continue
                if f_dist[s] >= INF or f_first[s] < 0:
                    continue
                pen = f_dist[s] + (6 if blocked[s] else 0)
                if pen < bd:
                    bd = pen
                    best = s
            if best < 0 and not plan_spawn and f_dist[vi] < INF and f_first[vi] >= 0:
                best = vi
            return best

        def queue_retry(r, cost, pick):
            if not r["stuck"]:
                retry_goals[r["id"]] = (cost, pick)

        # 6. Combat Phase: Global Lethal Focus-Fire + Strength-Checked Trades
        e_hp_left = {e["id"]: e["hp"] for e in en}

        def reach_enemy(e):
            return [r for r in my if r["id"] not in acted and manhattan(r["x"], r["y"], e["x"], e["y"]) <= atk_range]

        def strike(r, e):
            acts[r["id"]] = f"A {r['id']} {e['id']}"
            e_hp_left[e["id"]] = e_hp_left.get(e["id"], e["hp"]) - self.atk_dmg(r["cls"], me)
            stay(r)

        def kill_sort_key(e):
            att = reach_enemy(e)
            tot = sum(self.atk_dmg(r["cls"], me) for r in att)
            can = 1 if tot >= e["hp"] else 0
            v = (
                self.cls_stat(e["cls"])["cost"]
                + e["cargo"] * 2.5
                + (140 if manhattan(e["x"], e["y"], vx, vy) <= 6 else 0)
                + (35 if e["cls"] == "STANDARD" else 0)
            )
            return (-can, -v, e["hp"])

        kill_order = sorted(en, key=kill_sort_key)
        for e in kill_order:
            rem_hp = e_hp_left.get(e["id"], 0)
            if rem_hp <= 0:
                continue
            cands_att = sorted(
                reach_enemy(e),
                key=lambda r: (
                    0 if r["cls"] == "STANDARD" else (2 if r["cargo"] >= 45 else 1),
                    -self.atk_dmg(r["cls"], me),
                ),
            )
            total = sum(self.atk_dmg(r["cls"], me) for r in cands_att)
            if total < rem_hp:
                continue
            for r in cands_att:
                if e_hp_left.get(e["id"], 0) <= 0:
                    break
                strike(r, e)

        rem_enemies = sorted(
            [e for e in en if e_hp_left.get(e["id"], 0) > 0],
            key=lambda e: e_hp_left.get(e["id"], e["hp"]),
        )
        for e in rem_enemies:
            for r in reach_enemy(e):
                if e_hp_left.get(e["id"], 0) <= 0:
                    break
                e_rem = e_hp_left.get(e["id"], e["hp"])
                e_dmg = self.atk_dmg(e["cls"], e["owner"])
                my_dmg = self.atk_dmg(r["cls"], me)
                is_fav, _, _ = self.compare_strength(r, e_rem, e["cls"], e["owner"])
                near_home = manhattan(e["x"], e["y"], vx, vy) <= 5
                if r["cls"] == "STANDARD":
                    if (
                        e_rem <= my_dmg
                        or near_home
                        or is_fav
                        or (r["hp"] > e_dmg * 1.4 and (r["cargo"] <= 40 or e["cargo"] >= 25))
                    ):
                        strike(r, e)
                elif e_rem <= my_dmg or r["stuck"] or (e["cls"] != "STANDARD" and r["hp"] > e_dmg and near_home):
                    strike(r, e)

        # 7. Immediate Vault Unblock BEFORE assigning other movers
        if plan_spawn and vault_rover is not None and vault_rover["id"] not in acted and not vault_rover["stuck"]:
            best_dir = -1
            best_sc = -INF
            for d in range(4):
                nx = vx + DX[d]
                ny = vy + DY[d]
                if nx < 0 or ny < 0 or nx >= W or ny >= H:
                    continue
                ni = self.idx(nx, ny)
                if base_cost[ni] == 0 or blocked[ni]:
                    continue
                sc = (
                    (35 if self.ore[ni] > 0 else 0)
                    + (45 if self.coins[ni] > 0 else 0)
                    + (-12 if self.oil[ni] else 0)
                    + (min(10, manhattan(nx, ny, ev[0], ev[1])) * -0.5 if en else 0)
                )
                if sc > best_sc:
                    best_sc = sc
                    best_dir = d
            if best_dir >= 0:
                move(vault_rover, best_dir)

        # 8. Danger cost layers & threat map
        threat_at = [0] * N
        worker_cost = base_cost[:]
        for e in en:
            edmg = self.atk_dmg(e["cls"], e["owner"])
            rad = 3 if e["cls"] == "STANDARD" else 1
            for dy in range(-rad, rad + 1):
                ny = e["y"] + dy
                if ny < 0 or ny >= H:
                    continue
                for dx in range(-rad, rad + 1):
                    md = abs(dx) + abs(dy)
                    if md > rad:
                        continue
                    nx = e["x"] + dx
                    if nx < 0 or nx >= W:
                        continue
                    ci = self.idx(nx, ny)
                    if md <= atk_range:
                        threat_at[ci] += edmg
                    if worker_cost[ci] > 0 and e["cls"] == "STANDARD":
                        worker_cost[ci] = min(60, worker_cost[ci] + (18 if md <= 1 else 10))

        # 9. Scouts
        for r in my:
            if r["id"] in acted or r["cls"] != "SCOUT":
                continue
            ri = self.idx(r["x"], r["y"])
            cap = self.cargo_cap("SCOUT")
            if (
                self.ident is None
                and T - self.last_scan_turn >= 10
                and pl["bank"] >= cfg["scan_cost"] + 120
                and rem >= 45
                and all(manhattan(r["x"], r["y"], sx, sy) > cfg["scan_radius"] for sx, sy in self.scanned_at)
            ):
                unv = 0
                sr = cfg["scan_radius"]
                for dy in range(-sr, sr + 1):
                    for dx in range(-sr, sr + 1):
                        nx = r["x"] + dx
                        ny = r["y"] + dy
                        if 0 <= nx < W and 0 <= ny < H and in_radius(dx, dy, sr):
                            pi = self.idx(nx, ny)
                            if not self.safe[pi] and self.tile[pi] not in ("#", "~", "P"):
                                unv += 1
                if unv >= 16:
                    acts[r["id"]] = f"R {r['id']}"
                    self.last_scan_turn = T
                    self.scanned_at.append((r["x"], r["y"]))
                    stay(r)
                    continue
            if r["stuck"]:
                if self.ore[ri] > 0 and r["cargo"] < cap:
                    acts[r["id"]] = f"X {r['id']}"
                stay(r)
                continue
            f_dist, f_first = self.field([ri], worker_cost, blocked, True, 100, True)
            if (r["cargo"] >= cap - 4 or (r["cargo"] > 0 and rem <= (0 if home[ri] >= INF else home[ri]) + 4)) and not in_dz(r):
                b = to_dz(f_dist, f_first)
                if b >= 0 and move(r, f_first[b]):
                    continue
            if frontier_cells and self.ident is None:
                bf = -1
                bfs = -INF
                for f_idx, f_unk, _ in frontier_cells:
                    if blocked[f_idx] or f_dist[f_idx] >= INF or f_first[f_idx] < 0:
                        continue
                    sc = (25 + f_unk * 14) / (f_dist[f_idx] + 2)
                    if sc > bfs:
                        bfs = sc
                        bf = f_idx
                if bf >= 0 and move(r, f_first[bf]):
                    continue
            if self.ore[ri] > 0 and r["cargo"] < cap:
                acts[r["id"]] = f"X {r['id']}"
                stay(r)
            else:
                stay(r)

        # 10. Carriers
        carriers = [r for r in my if r["cls"] == "CARRIER"]
        miners_only = [r for r in my if r["cls"] == "MINER"]
        donor_claim = set()
        coin_claim = set()

        for c in carriers:
            if c["id"] in acted:
                continue
            ci = self.idx(c["x"], c["y"])
            cap = self.cargo_cap("CARRIER")
            if c["stuck"]:
                stay(c)
                continue
            if past_budget():
                if c["cargo"] > 0:
                    f_dist, f_first = self.field([ci], base_cost, blocked, True, 80, True)
                    b = to_dz(f_dist, f_first)
                    if b >= 0 and move(c, f_first[b]):
                        continue
                stay(c)
                continue

            f_dist, f_first = soft_field(ci, worker_cost, 160, True)
            endgame = c["cargo"] > 0 and rem <= (0 if home[ci] >= INF else home[ci]) + 4
            full = c["cargo"] >= cap * 0.82
            near_threat = any(e["cls"] == "STANDARD" and manhattan(c["x"], c["y"], e["x"], e["y"]) <= 2 for e in en)

            if (full or endgame or (near_threat and c["cargo"] >= 40)) and not in_dz(c):
                b = to_dz(f_dist, f_first)
                if b >= 0 and move(c, f_first[b]):
                    continue
                queue_retry(c, worker_cost, lambda rf_d, rf_f: to_dz(rf_d, rf_f))

            adj_loaded_miner = any(
                m["cargo"] >= 20 and manhattan(c["x"], c["y"], m["x"], m["y"]) <= xfer_range and m["id"] not in acted
                for m in miners_only
            )
            if adj_loaded_miner and c["cargo"] <= cap - 20:
                stay(c)
                continue

            best_coin = -1
            best_coin_val = 0
            if c["cargo"] < cap - 15:
                for coin_idx in coin_cells:
                    if coin_idx in coin_claim or f_dist[coin_idx] > 8 or f_first[coin_idx] < 0:
                        continue
                    v = min(self.coins[coin_idx], cap - c["cargo"]) / (f_dist[coin_idx] + 2)
                    if v > best_coin_val:
                        best_coin_val = v
                        best_coin = coin_idx
            if best_coin >= 0 and best_coin_val >= 5:
                coin_claim.add(best_coin)
                if move(c, f_first[best_coin]):
                    continue

            miner_cap = self.cargo_cap("MINER")
            donors = [m for m in miners_only if m["cargo"] >= max(18, miner_cap * 0.42) and m["id"] not in donor_claim]
            best_m = None
            best_v = 0
            best_cell = -1
            for m in donors:
                cell = -1
                cd = INF
                if manhattan(c["x"], c["y"], m["x"], m["y"]) <= xfer_range:
                    cell = ci
                    cd = 0
                else:
                    for d in range(4):
                        nx = m["x"] + DX[d]
                        ny = m["y"] + DY[d]
                        if nx < 0 or ny < 0 or nx >= W or ny >= H:
                            continue
                        ni = self.idx(nx, ny)
                        if f_dist[ni] < cd and f_first[ni] >= 0:
                            cd = f_dist[ni]
                            cell = ni
                if cell >= 0:
                    v = min(m["cargo"], cap - c["cargo"]) / (cd + 3)
                    if v > best_v:
                        best_v = v
                        best_m = m
                        best_cell = cell

            if best_m is not None and not full:
                donor_claim.add(best_m["id"])
                if best_cell == ci:
                    stay(c)
                    continue
                if move(c, f_first[best_cell]):
                    continue

            if c["cargo"] >= cap * 0.3 and not in_dz(c):
                b = to_dz(f_dist, f_first)
                if b >= 0 and move(c, f_first[b]):
                    continue
                queue_retry(c, worker_cost, lambda rf_d, rf_f: to_dz(rf_d, rf_f))

            tm = None
            td = INF
            for m in miners_only:
                d = f_dist[self.idx(m["x"], m["y"])]
                if d < td:
                    td = d
                    tm = m
            if tm is not None and manhattan(c["x"], c["y"], tm["x"], tm["y"]) > 2:
                cell = -1
                cd = INF
                for d in range(4):
                    nx = tm["x"] + DX[d]
                    ny = tm["y"] + DY[d]
                    if nx < 0 or ny < 0 or nx >= W or ny >= H:
                        continue
                    ni = self.idx(nx, ny)
                    if f_dist[ni] < cd and f_first[ni] >= 0:
                        cd = f_dist[ni]
                        cell = ni
                if cell >= 0 and move(c, f_first[cell]):
                    continue
            if c["id"] not in retry_goals:
                stay(c)

        # 11. Miners
        def miner_pos_of(r):
            return planned_pos.get(r["id"], self.idx(r["x"], r["y"]))

        carrier_cap = self.cargo_cap("CARRIER")
        carrier_room_left = {c["id"]: carrier_cap - c["cargo"] for c in carriers}

        tgt_taken = set(self.targets.values())
        ordered_miners = sorted(
            [r for r in miners_only if r["id"] not in acted],
            key=lambda r: (-r["cargo"], r["id"]),
        )

        for r in ordered_miners:
            if r["id"] in acted:
                continue
            ri = self.idx(r["x"], r["y"])
            rate = self.mine_rate(r["cls"])
            cap = self.cargo_cap(r["cls"])

            if r["stuck"]:
                if rate > 0 and self.ore[ri] > 0 and r["cargo"] < cap:
                    acts[r["id"]] = f"X {r['id']}"
                stay(r)
                continue

            near_std_threat = any(e["cls"] == "STANDARD" and manhattan(r["x"], r["y"], e["x"], e["y"]) <= 3 for e in en)
            if near_std_threat and not in_dz(r):
                if r["cargo"] >= 20:
                    for c in carriers:
                        ci = miner_pos_of(c)
                        cx2 = ci % W
                        cy2 = ci // W
                        room_c = carrier_room_left.get(c["id"], 0)
                        if manhattan(r["x"], r["y"], cx2, cy2) <= xfer_range and room_c >= 20 and r["hp"] > threat_at[ri]:
                            amt = min(r["cargo"], room_c)
                            acts[r["id"]] = f"T {r['id']} {c['id']} {amt}"
                            carrier_room_left[c["id"]] = room_c - amt
                            stay(r)
                            break
                    if r["id"] in acted:
                        continue
                f_dist, f_first = self.field([ri], worker_cost, blocked, True, 120, True)
                b = to_dz(f_dist, f_first)
                if b >= 0 and move(r, f_first[b]):
                    continue

            if r["cargo"] >= max(18, cap * 0.45) or (r["cargo"] > 0 and self.ore[ri] <= 0 and home[ri] > 4):
                best_c = None
                best_rm = 0
                for c in carriers:
                    ci = miner_pos_of(c)
                    cx2 = ci % W
                    cy2 = ci // W
                    if manhattan(r["x"], r["y"], cx2, cy2) <= xfer_range:
                        room_c = carrier_room_left.get(c["id"], 0)
                        if room_c >= min(r["cargo"], 20) and room_c > best_rm:
                            best_rm = room_c
                            best_c = c
                if best_c is not None:
                    amt = min(r["cargo"], best_rm)
                    acts[r["id"]] = f"T {r['id']} {best_c['id']} {amt}"
                    carrier_room_left[best_c["id"]] = best_rm - amt
                    stay(r)
                    continue

            sf = None if past_budget() else soft_field(ri, worker_cost, 120, True)
            has_nearby_carrier = any(
                carrier_room_left.get(c["id"], 0) >= 30 and manhattan(c["x"], c["y"], r["x"], r["y"]) <= 13
                for c in carriers
            )
            endgame = r["cargo"] > 0 and rem <= (0 if home[ri] >= INF else home[ri]) + 4
            full = r["cargo"] >= cap * 0.88

            if endgame or (full and not has_nearby_carrier and r["cargo"] > 0) or (r["cargo"] > 0 and not ore_cells):
                if sf is not None:
                    b = to_dz(sf[0], sf[1])
                    if b >= 0 and move(r, sf[1][b]):
                        continue
                    queue_retry(r, worker_cost, lambda rf_d, rf_f: to_dz(rf_d, rf_f))
                if in_dz(r):
                    stay(r)
                    continue

            if rate > 0 and self.ore[ri] > 0 and r["cargo"] < cap:
                acts[r["id"]] = f"X {r['id']}"
                stay(r)
                continue

            if full and has_nearby_carrier:
                stay(r)
                continue

            if sf is not None:
                f_dist, f_first = sf
                room = cap - r["cargo"]
                best = -1
                best_score = 0
                cur_t = self.targets.get(r["id"])

                for coin_idx in coin_cells:
                    if coin_idx in coin_claim or blocked[coin_idx] or f_dist[coin_idx] >= INF or f_first[coin_idx] < 0:
                        continue
                    sc = (min(room, self.coins[coin_idx]) * 2.6) / (f_dist[coin_idx] + 1)
                    if sc > best_score:
                        best_score = sc
                        best = coin_idx

                for oi in ore_cells:
                    if oi == ri or blocked[oi] or f_dist[oi] >= INF or f_first[oi] < 0:
                        continue
                    if oi in tgt_taken and cur_t != oi:
                        continue
                    avail = min(room, self.ore[oi])
                    if avail < room:
                        ox = oi % W
                        oy = oi // W
                        for d in range(4):
                            nx = ox + DX[d]
                            ny = oy + DY[d]
                            if 0 <= nx < W and 0 <= ny < H:
                                avail = min(room, avail + self.ore[ny * W + nx] * 0.5)
                    ox = oi % W
                    oy = oi // W
                    hd = 80 if home[oi] >= INF else home[oi] * (0.32 if has_nearby_carrier else 0.92)
                    sc = avail / (f_dist[oi] + avail / max(1, rate) + hd + 1)
                    if self.ident is None and not self.seen_ever[oi]:
                        sc *= 0.6
                    if prey_idx >= 0 and manhattan(ox, oy, ev[0], ev[1]) < manhattan(ox, oy, vx, vy) - 2:
                        sc *= 0.45
                    if oi == cur_t:
                        sc *= 1.25
                    if sc > best_score:
                        best_score = sc
                        best = oi

                if best >= 0:
                    if self.coins[best] > 0:
                        coin_claim.add(best)
                    else:
                        if cur_t is not None:
                            tgt_taken.discard(cur_t)
                        self.targets[r["id"]] = best
                        tgt_taken.add(best)
                    if r["cargo"] >= cap * 0.5 and not has_nearby_carrier and f_dist[best] > home[ri] * 1.4 and home[ri] < INF and not in_dz(r):
                        b = to_dz(f_dist, f_first)
                        if b >= 0 and move(r, f_first[b]):
                            continue
                    if move(r, f_first[best]):
                        continue
                    goal_b = best
                    queue_retry(r, worker_cost, lambda rf_d, rf_f, gb=goal_b: gb if (rf_d[gb] < INF and rf_f[gb] >= 0) else -1)
                elif r["cargo"] > 0 and not in_dz(r):
                    b = to_dz(f_dist, f_first)
                    if b >= 0 and move(r, f_first[b]):
                        continue
                    queue_retry(r, worker_cost, lambda rf_d, rf_f: to_dz(rf_d, rf_f))
            if r["id"] not in retry_goals:
                stay(r)

        # 12. Fighters (STANDARD)
        all_std = [r for r in my if r["cls"] == "STANDARD"]
        healthy_std = [r for r in all_std if r["hp"] > cfg["turret_damage"] * 3 + 12]
        defenders_needed = min(len(all_std), max(1, len(threat_near_vault) + 1)) if threat_near_vault else 0

        en_near_prey_vault = (
            sum(1 for e in en if e["cls"] == "STANDARD" and manhattan(e["x"], e["y"], ev[0], ev[1]) <= 4)
            if prey_idx >= 0
            else 0
        )
        siege_ready = (
            prey_idx >= 0
            and rem > 28
            and (
                (len(healthy_std) >= max(5, vis_enemy_std + 2) and (my_weapon_lv >= 1 or my_armor_lv >= 1 or T >= 70))
                or (
                    self.P == 2
                    and self.max_observed_enemy_std <= 1
                    and len(healthy_std) >= 4
                    and T >= 55
                    and len(threat_near_vault) == 0
                )
            )
        )

        raider_id = -1
        std_cap = self.cargo_cap("STANDARD")
        if siege_ready and (self.P == 2 or en_near_prey_vault <= 1 or enemy_greedy_eco):
            bd = INF
            for r in healthy_std:
                if r["cargo"] >= std_cap * 0.85:
                    continue
                d = manhattan(r["x"], r["y"], ev[0], ev[1])
                if d < bd:
                    bd = d
                    raider_id = r["id"]

        def fighter_sort_key(r):
            a_ret = 0 if r["cargo"] >= std_cap * 0.8 else 1
            da = min((manhattan(r["x"], r["y"], e["x"], e["y"]) for e in threat_near_vault), default=0)
            return (a_ret, da, -r["hp"], r["id"])

        fighters = sorted([r for r in all_std if r["id"] not in acted], key=fighter_sort_key)

        assigned_defenders = 0
        hunt_reserved = set()

        for f0 in fighters:
            if f0["id"] in acted:
                continue
            fi = self.idx(f0["x"], f0["y"])
            cap = std_cap
            rate = self.mine_rate("STANDARD")

            if f0["stuck"]:
                if rate > 0 and self.ore[fi] > 0 and f0["cargo"] < cap:
                    acts[f0["id"]] = f"X {f0['id']}"
                stay(f0)
                continue

            if past_budget():
                if f0["cargo"] > 0 and not in_dz(f0):
                    bf_d, bf_f = self.field([fi], base_cost, blocked, True, 60, True)
                    b = to_dz(bf_d, bf_f)
                    if b >= 0 and move(f0, bf_f[b]):
                        continue
                stay(f0)
                continue

            if (
                f0["id"] == raider_id
                and fi == ev_idx
                and f0["hp"] > cfg["turret_damage"] * 2 + 12
                and threat_at[fi] == 0
                and f0["cargo"] < cap
                and (prey_bank > 0 or len(threat_near_vault) == 0)
            ):
                stay(f0)
                continue

            allow_4p_siege = self.P == 2 or enemy_greedy_eco or en_near_prey_vault <= 1
            can_siege = (
                f0["id"] == raider_id
                or (siege_ready and allow_4p_siege and f0["hp"] > cfg["turret_damage"] * 3 + 12 and f0["cargo"] < cap * 0.75)
            )
            p_cost = siege_cost if can_siege else base_cost
            pf_dist, pf_first = soft_field(fi, p_cost, 120, True)

            bootstrap_ret = f0["cargo"] > 0 and n_rovers <= 3 and pl["bank"] < cfg["spawn_cost"] and pl["bank"] + f0["cargo"] >= cfg["spawn_cost"]
            endgame_ret = f0["cargo"] > 0 and rem <= (0 if home[fi] >= INF else home[fi]) + 4
            if (f0["cargo"] >= cap * 0.8 or endgame_ret or bootstrap_ret) and not in_dz(f0):
                b = to_dz(pf_dist, pf_first)
                if b >= 0 and move(f0, pf_first[b]):
                    continue
                queue_retry(f0, p_cost, lambda rf_d, rf_f: to_dz(rf_d, rf_f))
                continue

            local_threat_dmg = threat_at[fi] + (cfg["turret_damage"] if prey_turret_zone[fi] else 0)
            if (
                local_threat_dmg > 0
                and f0["hp"] < f0["max_hp"] * 0.34
                and f0["hp"] <= local_threat_dmg * 1.6
                and manhattan(f0["x"], f0["y"], vx, vy) > 5
            ) or (prey_turret_zone[fi] and f0["hp"] <= cfg["turret_damage"] * 2 + 10):
                b = to_dz(pf_dist, pf_first)
                if b >= 0 and move(f0, pf_first[b]):
                    continue

            best_coin = -1
            best_coin_dist = 7
            if f0["cargo"] < cap - 10:
                for coin_idx in coin_cells:
                    if coin_idx in coin_claim or self.coins[coin_idx] < 10:
                        continue
                    d = pf_dist[coin_idx]
                    if d < best_coin_dist and pf_first[coin_idx] >= 0:
                        best_coin_dist = d
                        best_coin = coin_idx
            if best_coin >= 0:
                coin_claim.add(best_coin)
                if move(f0, pf_first[best_coin]):
                    continue

            if threat_near_vault and assigned_defenders < defenders_needed:
                near_inv = None
                nd = INF
                for e in threat_near_vault:
                    ei = self.idx(e["x"], e["y"])
                    d = pf_dist[ei] if pf_dist[ei] < INF else manhattan(f0["x"], f0["y"], e["x"], e["y"]) + 20
                    if d < nd:
                        nd = d
                        near_inv = e
                if near_inv is not None:
                    dest = -1
                    bd = INF
                    for d in range(4):
                        nx = near_inv["x"] + DX[d]
                        ny = near_inv["y"] + DY[d]
                        if nx < 0 or ny < 0 or nx >= W or ny >= H:
                            continue
                        ci = self.idx(nx, ny)
                        if pf_dist[ci] < bd and (pf_first[ci] >= 0 or ci == fi):
                            bd = pf_dist[ci]
                            dest = ci
                    if dest >= 0 and dest != fi and pf_first[dest] >= 0:
                        assigned_defenders += 1
                        if move(f0, pf_first[dest]):
                            continue

            best_target = None
            best_target_score = -INF
            best_attack_cell = -1

            for e in en:
                ei = self.idx(e["x"], e["y"])
                if not can_siege and prey_turret_zone[ei]:
                    continue
                if in_other_turret[ei]:
                    continue

                nearest_step = INF
                step_cell = -1
                for dy in range(-atk_range, atk_range + 1):
                    ny = e["y"] + dy
                    if ny < 0 or ny >= H:
                        continue
                    for dx in range(-atk_range, atk_range + 1):
                        md = abs(dx) + abs(dy)
                        if md == 0 or md > atk_range:
                            continue
                        nx = e["x"] + dx
                        if nx < 0 or nx >= W:
                            continue
                        ci = self.idx(nx, ny)
                        if pf_dist[ci] < nearest_step and (pf_first[ci] >= 0 or ci == fi):
                            nearest_step = pf_dist[ci]
                            step_cell = ci
                if step_cell < 0 or nearest_step > 24:
                    continue

                allies_near = sum(1 for a in all_std if manhattan(a["x"], a["y"], e["x"], e["y"]) <= 7)
                enemies_near = sum(1 for o in en if o["cls"] == "STANDARD" and manhattan(o["x"], o["y"], e["x"], e["y"]) <= 5)
                dist_home_enemy = manhattan(e["x"], e["y"], vx, vy)
                dist_enemy_vault_target = manhattan(e["x"], e["y"], ev[0], ev[1]) if prey_idx >= 0 else 99
                if len(all_std) < 5 and dist_home_enemy > 10 and dist_enemy_vault_target <= 7:
                    continue
                e_lv = self.players[e["owner"]]["levels"] if 0 <= e["owner"] < len(self.players) else {"WEAPON": 0, "ARMOR": 0}
                tech_advantage = my_weapon_lv > e_lv["WEAPON"] or my_armor_lv > e_lv["ARMOR"]
                favorable_odds = (
                    (e["cls"] != "STANDARD" and (len(all_std) >= 4 or dist_home_enemy <= 12))
                    or dist_home_enemy <= 10
                    or (len(all_std) >= 4 and allies_near >= enemies_near)
                    or (tech_advantage and allies_near + 1 >= enemies_near)
                )
                if not favorable_odds:
                    continue

                target_val = (
                    120
                    + (95 if e["cls"] == "MINER" else (65 if e["cls"] == "CARRIER" else 25))
                    + e["cargo"] * 2.5
                    + max(0, e["max_hp"] - e["hp"]) * 1.2
                    + (90 if dist_home_enemy <= 12 else 0)
                    - nearest_step * 7
                )
                if target_val > best_target_score:
                    best_target_score = target_val
                    best_target = e
                    best_attack_cell = step_cell

            if best_target is not None and best_attack_cell >= 0:
                if best_attack_cell == fi:
                    stay(f0)
                    continue
                if move(f0, pf_first[best_attack_cell]):
                    continue

            close_std_foes = sum(1 for e in en if e["cls"] == "STANDARD" and manhattan(f0["x"], f0["y"], e["x"], e["y"]) <= 5)
            close_std_friends = sum(1 for a in all_std if manhattan(f0["x"], f0["y"], a["x"], a["y"]) <= 5)
            if close_std_foes > close_std_friends and manhattan(f0["x"], f0["y"], vx, vy) > 4:
                b = to_dz(pf_dist, pf_first)
                if b >= 0 and move(f0, pf_first[b]):
                    continue

            if f0["id"] == raider_id and not blocked[ev_idx] and pf_dist[ev_idx] < INF and pf_first[ev_idx] >= 0:
                if move(f0, pf_first[ev_idx]):
                    continue

            if siege_ready and prey_idx >= 0:
                best_siege = -1
                bd = INF
                for dy in range(-3, 4):
                    ny = ev[1] + dy
                    if ny < 0 or ny >= H:
                        continue
                    for dx in range(-3, 4):
                        nx = ev[0] + dx
                        md = abs(dx) + abs(dy)
                        if nx < 0 or nx >= W or (md != 3 and not (md == 2 and not can_siege)):
                            continue
                        ci = self.idx(nx, ny)
                        if not blocked[ci] and ci not in hunt_reserved and pf_dist[ci] < bd and pf_first[ci] >= 0:
                            bd = pf_dist[ci]
                            best_siege = ci
                if best_siege >= 0:
                    hunt_reserved.add(best_siege)
                    if move(f0, pf_first[best_siege]):
                        continue

            if self.enemy_sightings and (len(all_std) >= 6 or (len(all_std) >= 4 and enemy_greedy_eco and T >= 50)):
                best_sight = -1
                best_sight_sc = -INF
                for s in self.enemy_sightings.values():
                    px = s["x"]
                    py = s["y"]
                    for _ in range(2):
                        nx = px + s["dx"]
                        ny = py + s["dy"]
                        if nx < 0 or ny < 0 or nx >= W or ny >= H:
                            break
                        ni = self.idx(nx, ny)
                        if self.rock[ni] or self.haz[ni] or in_turret[ni]:
                            break
                        px = nx
                        py = ny
                    si = self.idx(px, py)
                    if pf_dist[si] >= INF or pf_first[si] < 0:
                        continue
                    sc = (90 if s["cls"] == "MINER" else (60 if s["cls"] == "CARRIER" else 30)) + s["cargo"] - pf_dist[si] * 4 - (T - s["turn_seen"]) * 6
                    if sc > best_sight_sc:
                        best_sight_sc = sc
                        best_sight = si
                if best_sight >= 0 and best_sight_sc > 0:
                    if move(f0, pf_first[best_sight]):
                        continue

            if rate > 0 and self.ore[fi] > 0 and f0["cargo"] < cap:
                acts[f0["id"]] = f"X {f0['id']}"
                stay(f0)
                continue

            best_ore = -1
            best_ore_sc = 0
            room = cap - f0["cargo"]
            if room > 0:
                for oi in ore_cells:
                    if oi == fi or blocked[oi] or pf_dist[oi] >= INF or pf_first[oi] < 0:
                        continue
                    if oi in tgt_taken:
                        continue
                    ox = oi % W
                    oy = oi // W
                    hd = 60 if home[oi] >= INF else home[oi] * 0.25
                    sc = min(room, self.ore[oi]) / (pf_dist[oi] + hd + 2)
                    if prey_idx >= 0 and manhattan(ox, oy, ev[0], ev[1]) < manhattan(ox, oy, vx, vy) - 2:
                        sc *= 0.55
                    if sc > best_ore_sc:
                        best_ore_sc = sc
                        best_ore = oi
            if best_ore >= 0:
                tgt_taken.add(best_ore)
                if move(f0, pf_first[best_ore]):
                    continue
                goal_o = best_ore
                queue_retry(f0, p_cost, lambda rf_d, rf_f, go=goal_o: go if (rf_d[go] < INF and rf_f[go] >= 0) else -1)
            elif self.rally_cell >= 0 and self.rally_cell != fi and pf_dist[self.rally_cell] < INF and pf_first[self.rally_cell] >= 0:
                if move(f0, pf_first[self.rally_cell]):
                    continue
            if f0["id"] not in retry_goals:
                stay(f0)

        # 13. Pass 2 Deadlock & Step-Aside Corridor Rescue
        if retry_goals and not past_budget():
            for r in my:
                if r["id"] in acted or r["stuck"]:
                    continue
                rq = retry_goals.get(r["id"])
                if rq is None:
                    continue
                r_cost, r_pick = rq
                ri = self.idx(r["x"], r["y"])
                rf_d, rf_f = soft_field(ri, r_cost, 100, True)
                goal = r_pick(rf_d, rf_f)
                if goal >= 0 and rf_f[goal] >= 0 and move(r, rf_f[goal]):
                    del retry_goals[r["id"]]
                else:
                    stay(r)
            if retry_goals:
                for r in my:
                    rq = retry_goals.get(r["id"])
                    if rq is None or r["stuck"]:
                        continue
                    if r["id"] in acts:
                        continue
                    r_cost, r_pick = rq
                    ri = self.idx(r["x"], r["y"])
                    un_d, un_f = self.field([ri], r_cost, enemy_blocked, True, 80, True)
                    goal = r_pick(un_d, un_f)
                    want_dir = un_f[goal] if goal >= 0 else -1
                    if want_dir < 0:
                        continue
                    nx = r["x"] + DX[want_dir]
                    ny = r["y"] + DY[want_dir]
                    if nx < 0 or ny < 0 or nx >= W or ny >= H:
                        continue
                    ni = self.idx(nx, ny)
                    blocker = next((b for b in my if planned_pos.get(b["id"], self.idx(b["x"], b["y"])) == ni), None)
                    if blocker is None or blocker["stuck"] or blocker["x"] != nx or blocker["y"] != ny:
                        continue
                    b_act = acts.get(blocker["id"])
                    if b_act is not None and b_act[0] in ("M", "A", "T", "R"):
                        continue
                    free_dir = -1
                    for d in range(4):
                        bx = blocker["x"] + DX[d]
                        by = blocker["y"] + DY[d]
                        if bx < 0 or by < 0 or bx >= W or by >= H:
                            continue
                        bi = self.idx(bx, by)
                        if r_cost[bi] > 0 and not blocked[bi] and self.port_partner[bi] < 0:
                            free_dir = d
                            break
                    if free_dir >= 0:
                        acts.pop(blocker["id"], None)
                        acted.discard(blocker["id"])
                        stayed_at[ni] = 0
                        if move(blocker, free_dir):
                            acted.discard(r["id"])
                            stayed_at[ri] = 0
                            move(r, want_dir)
                        else:
                            stay(blocker)

        active_ids = {r["id"] for r in my}
        for tid in list(self.targets.keys()):
            if tid not in active_ids:
                del self.targets[tid]

        vault_occ_now = any(e["x"] == vx and e["y"] == vy for e in en) or any(
            r["x"] == vx and r["y"] == vy and (r["id"] not in acted or planned_pos.get(r["id"], vi) == vi)
            for r in my
        )

        cmds = []
        if chosen_upgrade is not None:
            cmds.append(f"U {chosen_upgrade}")
        for rid in sorted(acts.keys()):
            cmds.append(acts[rid])
        if plan_spawn and not vault_occ_now:
            cmds.append(f"S {chosen_spawn}")
        return cmds


Bot = Legend3Bot


def main():
    bot = Legend3Bot()
    print("READY", flush=True)
    while bot.read_turn():
        cmds = bot.decide()
        print(f"{bot.turn};" + ";".join(cmds), flush=True)


if __name__ == "__main__":
    main()
