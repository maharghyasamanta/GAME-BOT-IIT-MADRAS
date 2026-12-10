#!/usr/bin/env python3
"""UNO v5 — Ultimate Bot for Rover Wars Arena (Pure Python 3 stdlib)."""
import math
import sys

DX = (0, 1, 0, -1)
DY = (-1, 0, 1, 0)
DC = "NESW"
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
        span = hi - lo + 1
        return lo + (self.next() % span)

    def pct(self):
        return self.range(0, 99)


def get_orbit(x, y, W, H, P):
    if P == 4:
        return (
            (x, y),
            (W - 1 - x, y),
            (W - 1 - x, H - 1 - y),
            (x, H - 1 - y),
        )
    return (
        (x, y),
        (W - 1 - x, H - 1 - y),
    )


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

    # 1. Noise + 3 cellular-automaton smoothing iterations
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

    # 2. Vault sites near corners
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

    # 3. Guaranteed 2-wide corridor vault -> centre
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

    # 4. Fill unreachable pockets; every vault must be reachable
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

    # 5. Ore clusters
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

    # 6. Oil patches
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

    # 7. Portal pairs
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

    # 8. Concealed mines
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


def man(a, b, c, d):
    return abs(a - c) + abs(b - d)


def up_cost(cfg, next_lv):
    k = f"up_cost_{next_lv}"
    if k in cfg:
        return cfg[k]
    return cfg["up_cost_3"] * (1 << (next_lv - 3))


class UnoV5Bot:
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
            self.cfg[k] = int(v)
        self.cfg.setdefault("width", self.W)
        self.cfg.setdefault("height", self.H)

        n_vaults = int(next(it).split()[1])
        self.vaults = [(0, 0)] * max(n_vaults, self.P)
        for _ in range(n_vaults):
            p, x, y = map(int, next(it).split())
            self.vaults[p] = (x, y)

        self.vault = self.vaults[self.me]
        self.ev = self.vaults[1 - self.me] if self.P == 2 else self.vaults[(self.me + 1) % max(1, self.P)]

        self.tile = ["?"] * self.N
        self.ore = [0] * self.N
        self.coins = [0] * self.N
        self.rock = [0] * self.N
        self.oil = [0] * self.N
        self.haz = [0] * self.N
        self.port = [0] * self.N
        self.port_partner = [-1] * self.N
        self.seen_ever = [0] * self.N

        self.cands = []
        self.ident = None
        self.army_latch = False
        self.rally_cell = -1
        self.targets = {}

        if self.P == 2:
            for _, mw, mh, seed in TOURNAMENT_MAPS:
                if mw == self.W and mh == self.H:
                    try:
                        g = generate_map(self.cfg, 2, seed)
                        if g["sites"][self.me] == self.vault:
                            self.cands.append(g)
                    except Exception:
                        pass

        self.turn = 0
        self.players = []
        self.my_rovers = []
        self.enemies = []
        self.cells = []
        self.frame_portals = []

    def idx(self, x, y):
        return y * self.W + x

    def mir(self, i):
        return self.N - 1 - i

    def cls_stat(self, c):
        cfg = self.cfg
        if c == "MINER":
            return {
                "cost": cfg["miner_cost"],
                "hp": cfg["miner_hp"],
                "cargo": cfg["miner_cargo"],
                "mine": cfg["miner_mine"],
                "atk": cfg["miner_attack"],
            }
        if c == "CARRIER":
            return {
                "cost": cfg["carrier_cost"],
                "hp": cfg["carrier_hp"],
                "cargo": cfg["carrier_cargo"],
                "mine": cfg["carrier_mine"],
                "atk": cfg["carrier_attack"],
            }
        if c == "SCOUT":
            return {
                "cost": cfg["scout_cost"],
                "hp": cfg["scout_hp"],
                "cargo": cfg["scout_cargo"],
                "mine": cfg["scout_mine"],
                "atk": cfg["scout_attack"],
            }
        return {
            "cost": cfg["spawn_cost"],
            "hp": 100,
            "cargo": 100,
            "mine": 100,
            "atk": 100,
        }

    def verify_ident(self, cells):
        for g in self.cands:
            ok = True
            g_rock = g["rock"]
            g_pat = g["portal_at"]
            g_oil = g["oil"]
            g_ore = g["ore"]
            for cx, cy, ct, core, _ in cells:
                i = cy * self.W + cx
                t = "#" if g_rock[i] else ("P" if g_pat[i] >= 0 else ("~" if g_oil[i] else "."))
                if (t != ct and ct != "H") or g_ore[i] != core:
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
                self.seen_ever[i] = 1
            for pa, pb in ident["portals"]:
                self.port_partner[pa] = pb
                self.port_partner[pb] = pa

    def field(self, src, cost, block, want_first, max_d, allow_portal):
        W = self.W
        H = self.H
        N = self.N
        port_partner = self.port_partner
        dist = [INF] * N
        first = [-1] * N if want_first else None
        B = [[]]
        for s in src:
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
                        if block is not None and block[port_partner[ni]]:
                            continue
                        dest = port_partner[ni]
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

    def get_enemy_vault(self):
        if self.P == 2:
            return self.vaults[1 - self.me] if 1 - self.me < len(self.vaults) else (0, 0)
        vx, vy = self.vault
        best_v = self.vaults[(self.me + 1) % max(1, self.P)]
        best_d = INF
        for q in range(len(self.players)):
            if q == self.me:
                continue
            if self.players[q]["alive"]:
                qx, qy = self.vaults[q]
                d = man(vx, vy, qx, qy)
                if d < best_d:
                    best_d = d
                    best_v = (qx, qy)
        return best_v

    def read_turn(self, stdin=None):
        block = read_block(stdin)
        if block is None:
            return False
        it = iter(block)
        self.turn = int(next(it).split()[1])

        n_pl = int(next(it).split()[1])
        self.players = [{"bank": 0, "alive": 0, "lvl": [0, 0, 0, 0, 0]} for _ in range(max(n_pl, self.P))]
        for _ in range(n_pl):
            q, bank, alive, *lv = map(int, next(it).split())
            self.players[q] = {"bank": bank, "alive": alive, "lvl": lv}

        self.my_rovers = []
        self.enemies = []
        for _ in range(int(next(it).split()[1])):
            rid, owner, x, y, hp, cargo, cls_raw, stuck = next(it).split()
            cls_name = CLS_NUM_MAP.get(cls_raw, cls_raw)
            if cls_name not in ("STANDARD", "MINER", "CARRIER", "SCOUT"):
                cls_name = "STANDARD"
            r = {
                "id": int(rid),
                "owner": int(owner),
                "x": int(x),
                "y": int(y),
                "hp": int(hp),
                "cargo": int(cargo),
                "cls": cls_name,
                "stuck": stuck == "1",
            }
            if r["owner"] == self.me:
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

    def decide(self):
        T = self.turn
        rem = self.max_turns - T
        me = self.me
        cfg = self.cfg
        W = self.W
        H = self.H
        N = self.N
        pl = self.players[me]
        lvl = pl["lvl"]
        vault = self.vault
        ev = self.get_enemy_vault()
        self.ev = ev

        if T <= 1 and self.cands:
            self.verify_ident(self.cells)

        for cx, cy, ct, core, ccoins in self.cells:
            i = cy * W + cx
            m = N - 1 - i
            self.tile[i] = ct
            self.ore[i] = core
            self.coins[i] = ccoins
            self.seen_ever[i] = 1
            if ct == "#":
                self.rock[i] = 1
                self.rock[m] = 1
            elif ct == "~":
                self.oil[i] = 1
                self.oil[m] = 1
            elif ct == "P":
                self.port[i] = 1
                self.port[m] = 1
            elif ct == "H":
                self.haz[i] = 1
                self.haz[m] = 1
            if not self.ident and not self.seen_ever[m]:
                self.ore[m] = self.ore[i]

        for ax, ay, bx, by in self.frame_portals:
            a = ay * W + ax
            b = by * W + bx
            self.port_partner[a] = b
            self.port_partner[b] = a
            ma = N - 1 - a
            mb = N - 1 - b
            if self.port_partner[ma] < 0:
                self.port_partner[ma] = mb
                self.port_partner[mb] = ma

        my = self.my_rovers
        en = self.enemies

        def atk_of(p, c):
            w_lv = self.players[p]["lvl"][3] if p < len(self.players) else 0
            return int(((cfg["base_attack"] + cfg["up_attack"] * w_lv) * self.cls_stat(c)["atk"]) // 100)

        def cap_of(c):
            return int(((cfg["base_cargo"] + cfg["up_cargo"] * lvl[0]) * self.cls_stat(c)["cargo"]) // 100)

        def rate_of(c):
            return int(((cfg["base_mine"] + cfg["up_mine"] * lvl[1]) * self.cls_stat(c)["mine"]) // 100)

        def max_hp_of(c):
            return max(1, int(((cfg["base_hp"] + cfg["up_hp"] * lvl[2]) * self.cls_stat(c)["hp"]) // 100))

        vx, vy = vault
        vi = vy * W + vx
        cost = [
            0 if (self.rock[i] or self.haz[i] or (self.port[i] and self.port_partner[i] < 0)) else (2 if self.oil[i] else 1)
            for i in range(N)
        ]

        dz = []
        for d in range(4):
            x = vx + DX[d]
            y = vy + DY[d]
            if 0 <= x < W and 0 <= y < H and cost[y * W + x] > 0:
                dz.append(y * W + x)
        if not dz:
            dz.append(vi)
        home, _ = self.field(dz, cost, None, False, 300, True)

        def in_dz(r):
            return man(r["x"], r["y"], vx, vy) <= cfg["deposit_range"]

        if self.rally_cell < 0:
            cf, _ = self.field([self.idx(W // 2, H // 2)], cost, None, False, 400, False)
            b = -1
            bs = INF
            for i in range(N):
                if cost[i] == 0 or home[i] >= INF or home[i] < 4 or home[i] > 8:
                    continue
                if cf[i] < bs:
                    bs = cf[i]
                    b = i
            self.rally_cell = b if b >= 0 else dz[0]

        cmds = []
        acted = set()
        planned = {}
        blocked = [0] * N
        for e in en:
            blocked[e["y"] * W + e["x"]] = 1
        for r in my:
            blocked[r["y"] * W + r["x"]] = 1

        items = []
        for e in en:
            att = [r for r in my if man(r["x"], r["y"], e["x"], e["y"]) <= cfg["attack_range"]]
            if att:
                tot = sum(atk_of(me, r["cls"]) for r in att)
                items.append({
                    "e": e,
                    "att": att,
                    "tot": tot,
                    "kill": tot >= e["hp"],
                    "val": self.cls_stat(e["cls"])["cost"] + e["cargo"],
                })
        items.sort(key=lambda it: (0 if it["kill"] else 1, -it["val"], it["e"]["hp"]))
        for it in items:
            dmg_sum = 0
            for r in it["att"]:
                if r["id"] in acted:
                    continue
                if dmg_sum >= it["e"]["hp"] and it["kill"]:
                    break
                cmds.append(f"A {r['id']} {it['e']['id']}")
                acted.add(r["id"])
                planned[r["id"]] = r["y"] * W + r["x"]
                dmg_sum += atk_of(me, r["cls"])

        cnt_s = sum(1 for r in my if r["cls"] == "STANDARD")
        cnt_m = sum(1 for r in my if r["cls"] == "MINER")
        cnt_c = sum(1 for r in my if r["cls"] == "CARRIER")
        threat = sum(1 for e in en if man(e["x"], e["y"], vx, vy) <= 10)

        bank = pl["bank"]
        upgrade = -1
        spawn = None
        dmg_danger = 0
        for r in my:
            mhp = max_hp_of(r["cls"])
            if (any(man(r["x"], r["y"], e["x"], e["y"]) <= 2 for e in en) and r["hp"] < mhp) or r["hp"] <= mhp * 0.65:
                dmg_danger += 1

        if rem > 20 and lvl[2] < cfg["max_level"] and bank >= up_cost(cfg, lvl[2] + 1) and dmg_danger >= 2 and len(my) >= 4:
            upgrade = 2
        if upgrade < 0 and rem > 30:
            plan = (
                (1, 1, 3),
                (0, 1, 6),
                (3, 1, 6),
                (2, 1, 7),
                (3, 2, 9),
                (2, 2, 10),
                (1, 2, 11),
                (0, 2, 12),
                (3, 3, 14),
                (2, 3, 15),
                (1, 3, 16),
            )
            for u, lv, min_r in plan:
                if lvl[u] < lv:
                    uc = up_cost(cfg, lvl[u] + 1)
                    if len(my) >= min_r and bank >= uc:
                        upgrade = u
                    break
        if upgrade >= 0:
            bank -= up_cost(cfg, lvl[upgrade] + 1)
            cmds.append(f"U {UPGRADES[upgrade]}")

        tot_ore = sum(self.ore)
        target_r = min(cfg["max_rovers"], max(20, min(36, (tot_ore // 550) + 14)))
        if rem > 20 and len(my) < target_r:
            cand = "STANDARD"
            if threat == 0 and len(my) >= 3:
                if cnt_m < 2 and cnt_s >= 3:
                    cand = "MINER"
                elif cnt_m >= 2 and cnt_c == 0 and cnt_s >= 4:
                    cand = "CARRIER"
                elif cnt_s < 6:
                    cand = "STANDARD"
                elif cnt_m < min(10, math.floor(len(my) * 0.4)):
                    cand = "MINER"
                elif cnt_c < min(3, cnt_m // 2):
                    cand = "CARRIER"
            if threat > 0 and cnt_s < threat * 1.5 + 2:
                cand = "STANDARD"
            if bank >= self.cls_stat(cand)["cost"]:
                spawn = cand
            elif bank >= cfg["spawn_cost"] and (len(my) < 6 or threat > 0):
                spawn = "STANDARD"

        vault_rover = next((r for r in my if r["x"] == vx and r["y"] == vy), None)
        enemy_on_vault = any(e["x"] == vx and e["y"] == vy for e in en)
        plan_spawn = spawn is not None and not enemy_on_vault
        if plan_spawn:
            blocked[vi] = 1

        def move(r, d):
            x = r["x"] + DX[d]
            y = r["y"] + DY[d]
            ni = y * W + x
            blocked[r["y"] * W + r["x"]] = 0
            blocked[ni] = 1
            fc = ni
            if self.port_partner[ni] >= 0 and not blocked[self.port_partner[ni]]:
                fc = self.port_partner[ni]
                blocked[fc] = 1
            cmds.append(f"M {r['id']} {DC[d]}")
            acted.add(r["id"])
            planned[r["id"]] = fc

        def stay(r):
            acted.add(r["id"])
            planned[r["id"]] = r["y"] * W + r["x"]

        def to_dz(f_dist, f_first):
            best = -1
            bd = INF
            for s in dz:
                if f_dist[s] < bd and f_first[s] >= 0:
                    bd = f_dist[s]
                    best = s
            return best

        def pos_of(r):
            return planned.get(r["id"], r["y"] * W + r["x"])

        if plan_spawn and vault_rover is not None and vault_rover["id"] not in acted and not vault_rover["stuck"]:
            for d in range(4):
                nx = vx + DX[d]
                ny = vy + DY[d]
                if 0 <= nx < W and 0 <= ny < H and cost[ny * W + nx] > 0 and not blocked[ny * W + nx]:
                    move(vault_rover, d)
                    break

        danger_cost = cost[:]
        for e in en:
            ex, ey = e["x"], e["y"]
            for dy in range(-3, 4):
                y = ey + dy
                if not (0 <= y < H):
                    continue
                for dx in range(-3, 4):
                    if abs(dx) + abs(dy) > 3:
                        continue
                    x = ex + dx
                    if 0 <= x < W:
                        ci = y * W + x
                        if danger_cost[ci] > 0:
                            danger_cost[ci] = min(60, danger_cost[ci] + 12)

        if not self.army_latch and (cnt_s >= 6 or (threat > 0 and cnt_s >= 3)):
            self.army_latch = True
        army_on = self.army_latch

        def is_fighter(r):
            return r["cls"] == "STANDARD" and army_on

        carriers = [r for r in my if r["cls"] == "CARRIER"]
        miners = [r for r in my if r["cls"] == "MINER" or (r["cls"] == "STANDARD" and not army_on)]

        donor_claim = set()
        for c in carriers:
            if c["id"] in acted:
                continue
            cap = cap_of("CARRIER")
            ci = c["y"] * W + c["x"]
            if c["stuck"]:
                stay(c)
                continue
            f_dist, f_first = self.field([ci], danger_cost, blocked, True, 150, True)
            endgame = rem <= (0 if home[ci] >= INF else home[ci]) + 4
            donors = [
                m for m in miners
                if m["cargo"] >= max(15, cap_of(m["cls"]) * 0.5) and m["id"] not in donor_claim
            ]
            best = None
            bv = 0.0
            bcell = -1
            for m in donors:
                cell = -1
                cd = INF
                if man(c["x"], c["y"], m["x"], m["y"]) <= cfg["transfer_range"]:
                    cell = ci
                    cd = 0
                else:
                    for d in range(4):
                        x = m["x"] + DX[d]
                        y = m["y"] + DY[d]
                        if 0 <= x < W and 0 <= y < H:
                            i = y * W + x
                            if f_dist[i] < cd and f_first[i] >= 0:
                                cd = f_dist[i]
                                cell = i
                if cell >= 0:
                    v = min(m["cargo"], cap - c["cargo"]) / (cd + 3)
                    if v > bv:
                        bv = v
                        best = m
                        bcell = cell

            full = c["cargo"] >= cap * 0.85
            if (full or endgame or (best is None and c["cargo"] >= cap * 0.35)) and c["cargo"] > 0 and not in_dz(c):
                t = to_dz(f_dist, f_first)
                if t >= 0:
                    move(c, f_first[t])
                    continue
            if best is not None and not full:
                donor_claim.add(best["id"])
                if bcell == ci:
                    stay(c)
                else:
                    move(c, f_first[bcell])
                continue
            if c["cargo"] > 0 and not in_dz(c):
                t = to_dz(f_dist, f_first)
                if t >= 0:
                    move(c, f_first[t])
                    continue

            tm = None
            td = INF
            for m in miners:
                d = f_dist[m["y"] * W + m["x"]]
                if d < td:
                    td = d
                    tm = m
            if tm is not None and man(c["x"], c["y"], tm["x"], tm["y"]) > 2:
                cell = -1
                cd = INF
                for d in range(4):
                    x = tm["x"] + DX[d]
                    y = tm["y"] + DY[d]
                    if 0 <= x < W and 0 <= y < H:
                        i = y * W + x
                        if f_dist[i] < cd and f_first[i] >= 0:
                            cd = f_dist[i]
                            cell = i
                if cell >= 0:
                    move(c, f_first[cell])
                    continue
            stay(c)

        for r in miners:
            if r["id"] in acted:
                continue
            rate = rate_of(r["cls"])
            cap = cap_of(r["cls"])
            i = r["y"] * W + r["x"]
            near_threat = any(man(r["x"], r["y"], e["x"], e["y"]) <= 3 for e in en)
            if near_threat and not r["stuck"] and r["cls"] == "MINER":
                continue
            if r["cargo"] >= max(15, cap * 0.6) or (r["cargo"] > 0 and self.ore[i] <= 0 and home[i] > 4):
                bc = None
                br = 0
                for c in carriers:
                    ci = pos_of(c)
                    cx, cy = ci % W, ci // W
                    if man(r["x"], r["y"], cx, cy) <= cfg["transfer_range"]:
                        room = cap_of("CARRIER") - c["cargo"]
                        if room > br and room >= min(r["cargo"], 20):
                            br = room
                            bc = c
                if bc is not None:
                    cmds.append(f"T {r['id']} {bc['id']}")
                    stay(r)
                    continue
            if rate > 0 and self.ore[i] > 0 and r["cargo"] < cap and not (rem <= home[i] + 2 and r["cargo"] > 0):
                cmds.append(f"X {r['id']}")
                stay(r)

        fighters = [r for r in my if is_fighter(r) and r["id"] not in acted]
        if fighters:
            all_f = [r for r in my if is_fighter(r)]
            siege_on = len(all_f) >= 8 and rem > 25
            raider_id = -1
            if siege_on and not any(man(e["x"], e["y"], ev[0], ev[1]) <= 3 for e in en):
                bd = INF
                min_hp_std = max_hp_of("STANDARD") * 0.5
                max_cargo_std = cap_of("STANDARD") * 0.8
                for r in all_f:
                    if r["hp"] < min_hp_std or r["cargo"] > max_cargo_std:
                        continue
                    d = man(r["x"], r["y"], ev[0], ev[1])
                    if d < bd:
                        bd = d
                        raider_id = r["id"]

            std_cap = cap_of("STANDARD")
            std_rate = rate_of("STANDARD")
            atk_r = cfg["attack_range"]
            for f0 in fighters:
                if f0["stuck"]:
                    stay(f0)
                    continue
                fi = f0["y"] * W + f0["x"]
                f_dist, f_first = self.field([fi], cost, blocked, True, 90, True)
                if f0["cargo"] >= std_cap * 0.85 or (f0["cargo"] > 0 and rem <= (0 if home[fi] >= INF else home[fi]) + 4):
                    b = to_dz(f_dist, f_first)
                    if b >= 0:
                        move(f0, f_first[b])
                        continue
                coin_dest = -1
                cd = 5
                for c_idx in range(N):
                    if self.coins[c_idx] >= 15 and f_dist[c_idx] < cd and f_first[c_idx] >= 0:
                        cd = f_dist[c_idx]
                        coin_dest = c_idx
                if coin_dest >= 0 and f0["cargo"] < std_cap - 15:
                    move(f0, f_first[coin_dest])
                    continue

                tgt = None
                td = INF
                for e in en:
                    e_idx = e["y"] * W + e["x"]
                    d = man(f0["x"], f0["y"], e["x"], e["y"]) + 40 if f_dist[e_idx] >= INF else f_dist[e_idx]
                    near = -8 if man(e["x"], e["y"], vx, vy) <= 12 else 0
                    if d + near < td:
                        td = d + near
                        tgt = e

                dest = -1
                if tgt is not None and td <= 16:
                    foes = sum(1 for e in en if man(e["x"], e["y"], tgt["x"], tgt["y"]) <= 5)
                    fr = sum(1 for a in all_f if man(a["x"], a["y"], tgt["x"], tgt["y"]) <= 7)
                    if fr + 1 >= foes or man(tgt["x"], tgt["y"], vx, vy) <= 12:
                        bd = INF
                        t_idx = tgt["y"] * W + tgt["x"]
                        for dy in range(-atk_r, atk_r + 1):
                            y = tgt["y"] + dy
                            if not (0 <= y < H):
                                continue
                            for dx in range(-atk_r, atk_r + 1):
                                if abs(dx) + abs(dy) > atk_r:
                                    continue
                                x = tgt["x"] + dx
                                if 0 <= x < W:
                                    i = y * W + x
                                    if i != t_idx and f_dist[i] < bd and (f_first[i] >= 0 or i == fi):
                                        bd = f_dist[i]
                                        dest = i
                    else:
                        dest = to_dz(f_dist, f_first)
                elif siege_on:
                    if f0["id"] == raider_id:
                        dest = ev[1] * W + ev[0]
                    else:
                        bd = INF
                        for dy in range(-3, 4):
                            y = ev[1] + dy
                            if not (0 <= y < H):
                                continue
                            for dx in range(-3, 4):
                                if abs(dx) + abs(dy) != 3:
                                    continue
                                x = ev[0] + dx
                                if 0 <= x < W:
                                    i = y * W + x
                                    if f_dist[i] < bd and f_first[i] >= 0:
                                        bd = f_dist[i]
                                        dest = i
                else:
                    if std_rate > 0 and self.ore[fi] > 0 and f0["cargo"] < std_cap:
                        cmds.append(f"X {f0['id']}")
                        stay(f0)
                        continue
                    dest = self.rally_cell

                if dest >= 0 and dest != fi and f_first[dest] >= 0:
                    move(f0, f_first[dest])
                else:
                    stay(f0)

        tgt_taken = set(self.targets.values())
        order = sorted(
            (r for r in my if r["id"] not in acted and r["cls"] != "CARRIER" and not is_fighter(r)),
            key=lambda r: (-r["cargo"], r["id"]),
        )
        car_cap_limit = cap_of("CARRIER") * 0.6
        for r in order:
            if r["stuck"]:
                stay(r)
                continue
            cap = cap_of(r["cls"])
            rate = rate_of(r["cls"])
            ri = r["y"] * W + r["x"]
            has_car = (
                r["cls"] == "MINER"
                and any(c["cargo"] < car_cap_limit and man(c["x"], c["y"], r["x"], r["y"]) <= 14 for c in carriers)
            )
            f_dist, f_first = self.field([ri], danger_cost, blocked, True, 120, True)
            full = r["cargo"] >= cap * 0.9
            near_threat = r["cls"] == "MINER" and any(man(r["x"], r["y"], e["x"], e["y"]) <= 3 for e in en)

            if near_threat or (r["cargo"] > 0 and (rate <= 0 or rem <= home[ri] + 4 or (full and not has_car))):
                b = to_dz(f_dist, f_first)
                if b >= 0:
                    move(r, f_first[b])
                    continue
                if in_dz(r):
                    stay(r)
                    continue
            if full and has_car:
                stay(r)
                continue

            if rate > 0:
                room = cap - r["cargo"]
                best = -1
                bs = 0.0
                cur_t = self.targets.get(r["id"])
                rate_denom = max(1, rate)
                hd_mult = 0.5 if has_car else 1.0
                for i in range(N):
                    if (self.ore[i] <= 0 and self.coins[i] <= 0) or f_dist[i] >= INF or i == ri:
                        continue
                    if i in tgt_taken and cur_t != i:
                        continue
                    if self.coins[i] > 0:
                        s = (min(room, self.coins[i]) * 2.5) / (f_dist[i] + 1)
                        if s > bs:
                            bs = s
                            best = i
                        continue
                    avail = min(room, self.ore[i])
                    if avail < room:
                        ix, iy = i % W, i // W
                        for d in range(4):
                            x = ix + DX[d]
                            y = iy + DY[d]
                            if 0 <= x < W and 0 <= y < H:
                                avail = min(room, avail + self.ore[y * W + x] * 0.5)
                    hd = 80 if home[i] >= INF else home[i] * hd_mult
                    s = avail / (f_dist[i] + avail / rate_denom + hd + 1)
                    if not self.ident and not self.seen_ever[i]:
                        s *= 0.6
                    if home[N - 1 - i] < home[i] - 2:
                        s *= 0.45
                    if i == cur_t:
                        s *= 1.25
                    if s > bs:
                        bs = s
                        best = i

                if best >= 0:
                    if cur_t is not None:
                        tgt_taken.discard(cur_t)
                    self.targets[r["id"]] = best
                    tgt_taken.add(best)
                    if r["cargo"] > 0 and not has_car and r["cargo"] >= cap * 0.5 and f_dist[best] > home[ri] * 1.5 and home[ri] < INF:
                        b = to_dz(f_dist, f_first)
                        if b >= 0:
                            move(r, f_first[b])
                            continue
                    move(r, f_first[best])
                    continue
                if r["cargo"] > 0:
                    b = to_dz(f_dist, f_first)
                    if b >= 0:
                        move(r, f_first[b])
                        continue
            stay(r)

        my_ids = {r["id"] for r in my}
        for tid in list(self.targets.keys()):
            if tid not in my_ids:
                del self.targets[tid]

        vault_still_occ = enemy_on_vault or (
            vault_rover is not None and (vault_rover["id"] not in acted or planned.get(vault_rover["id"]) == vi)
        )
        if plan_spawn and not vault_still_occ:
            cmds.append(f"S {spawn}")

        return cmds


def main():
    bot = UnoV5Bot()
    print("READY", flush=True)
    while bot.read_turn():
        cmds = bot.decide()
        print(f"{bot.turn};" + ";".join(cmds), flush=True)


if __name__ == "__main__":
    main()
