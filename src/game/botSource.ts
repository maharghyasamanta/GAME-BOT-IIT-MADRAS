export const BOT_PY_SOURCE = String.raw`#!/usr/bin/env python3
"""Code Conquest — Legend Pure-Python heuristic bot (standard library only)."""
import sys
import time
from collections import deque

DIRS = {"N": (0, -1), "E": (1, 0), "S": (0, 1), "W": (-1, 0)}
DIR_LIST = [("N", 0, -1), ("E", 1, 0), ("S", 0, 1), ("W", -1, 0)]
UPGRADES = ["CARGO", "DRILL", "ARMOR", "WEAPON", "SENSOR"]
INF = 10**9

# Combat-upgrade & survival tuning
COMBAT_UP_MAX_LV = 2
COMBAT_UP_MAX_LV_RICH = 3
COMBAT_UP_RESERVE = 220
LOW_HP_FRAC = 0.4
ENABLE_SENSOR_UPGRADE = False


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def read_block():
    """Read lines until END. Exits cleanly on EOF."""
    lines = []
    for raw in sys.stdin:
        line = raw.strip()
        if line == "END":
            return lines
        if line:
            lines.append(line)
    sys.exit(0)


def dist(a, b):
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def in_radius(dx, dy, r):
    return dx * dx + dy * dy <= r * r + r


class Bot:
    def __init__(self):
        it = iter(read_block())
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

        self.vaults = {}
        for _ in range(int(next(it).split()[1])):
            p, x, y = map(int, next(it).split())
            self.vaults[p] = (x, y)
        self.home = self.vaults[self.me]
        self.home_idx = self.home[1] * self.W + self.home[0]
        self.center = (self.W // 2, self.H // 2)

        # Precompute 4-neighbor adjacency table on flat indices 0..W*H-1
        self.adj4 = [[] for _ in range(self.N)]
        for y in range(self.H):
            for x in range(self.W):
                i = y * self.W + x
                for dname, dx, dy in DIR_LIST:
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < self.W and 0 <= ny < self.H:
                        self.adj4[i].append((dname, ny * self.W + nx))

        # Persistent world memory
        self.tile = ["?"] * self.N
        self.ore = [0] * self.N
        self.coins = [0] * self.N
        self.safe = [False] * self.N
        for vx, vy in self.vaults.values():
            self.safe[vy * self.W + vx] = True
        self.portals = {}
        self.scanned_at = []

        # Combat & attrition tracking
        self.prev_ids = set()
        self.losses = 0
        self.enemy_turns = 0
        self.combat_pressure = 0.0
        self.last_scan_turn = -99

        self.turn = 0
        self.players = {}
        self.my_rovers = []
        self.enemies = []

    def xy(self, i):
        return (i % self.W, i // self.W)

    # ------------------------------------------------------------------ parsing
    def read_turn(self):
        it = iter(read_block())
        self.turn = int(next(it).split()[1])

        self.players = {}
        for _ in range(int(next(it).split()[1])):
            q, bank, alive, *lv = map(int, next(it).split())
            self.players[q] = {
                "bank": bank,
                "alive": alive,
                "levels": dict(zip(UPGRADES, lv)),
            }

        self.my_rovers, self.enemies = [], []
        for _ in range(int(next(it).split()[1])):
            rid, owner, x, y, hp, cargo, cls, stuck = next(it).split()
            ix, iy = int(x), int(y)
            c_name = cls if cls in ("STANDARD", "MINER", "CARRIER", "SCOUT") else "STANDARD"
            r = {
                "id": int(rid),
                "owner": int(owner),
                "x": ix,
                "y": iy,
                "idx": iy * self.W + ix,
                "hp": int(hp),
                "cargo": int(cargo),
                "cls": c_name,
                "stuck": stuck == "1",
            }
            if r["owner"] == self.me:
                r["max_hp"] = self.max_hp(c_name, self.me)
                self.my_rovers.append(r)
            else:
                r["max_hp"] = self.max_hp(c_name, r["owner"])
                self.enemies.append(r)

        if self.enemies:
            self.enemy_turns += 1

        now_ids = {r["id"] for r in self.my_rovers}
        new_losses = sum(1 for rid in self.prev_ids if rid not in now_ids)
        self.prev_ids = now_ids
        self.losses += new_losses

        hx, hy = self.home
        near_threat = sum(
            1 for e in self.enemies
            if abs(e["x"] - hx) + abs(e["y"] - hy) <= 10 or e["cls"] == "STANDARD"
        )
        self.combat_pressure = self.combat_pressure * 0.8 + near_threat * 2.0 + new_losses * 3.0

        for _ in range(int(next(it).split()[1])):
            x, y, t, o, c = next(it).split()
            i = int(y) * self.W + int(x)
            self.tile[i] = t
            self.ore[i] = int(o)
            self.coins[i] = int(c)
            if t in ("#", "~", "P"):
                self.safe[i] = True
            elif t == "H":
                self.safe[i] = False

        for _ in range(int(next(it).split()[1])):
            ax, ay, bx, by = map(int, next(it).split())
            ia, ib = ay * self.W + ax, by * self.W + bx
            self.portals[ia] = ib
            self.portals[ib] = ia

        for _ in range(int(next(it).split()[1])):
            log(f"[turn {self.turn}] engine warning: {next(it)}")

        for r in self.my_rovers:
            self.safe[r["idx"]] = True
            if self.tile[r["idx"]] == "H":
                self.tile[r["idx"]] = "."
        for e in self.enemies:
            self.safe[e["idx"]] = True
            if self.tile[e["idx"]] == "H":
                self.tile[e["idx"]] = "."

        def mark_sensed(cx, cy, sr):
            if sr <= 0:
                return
            for dy in range(-sr, sr + 1):
                ny = cy + dy
                if not (0 <= ny < self.H):
                    continue
                for dx in range(-sr, sr + 1):
                    nx = cx + dx
                    if 0 <= nx < self.W and in_radius(dx, dy, sr):
                        i = ny * self.W + nx
                        if self.tile[i] != "H":
                            self.safe[i] = True

        mark_sensed(self.home[0], self.home[1], self.sense("STANDARD"))
        for r in self.my_rovers:
            mark_sensed(r["x"], r["y"], self.sense(r["cls"]))

    # ------------------------------------------------------------------ stats
    def level(self, name, player=None):
        p = self.me if player is None else player
        return self.players.get(p, {}).get("levels", {}).get(name, 0)

    def stat(self, cls, key):
        if cls == "STANDARD":
            return 100 if key in ("hp", "cargo", "mine", "attack") else 0
        return self.cfg[f"{cls.lower()}_{key}"]

    def cost(self, cls):
        return self.cfg["spawn_cost"] if cls == "STANDARD" else self.cfg[f"{cls.lower()}_cost"]

    def max_hp(self, cls, player=None):
        lv = self.level("ARMOR", player)
        return max(1, (self.cfg["base_hp"] + self.cfg["up_hp"] * lv) * self.stat(cls, "hp") // 100)

    def cargo_cap(self, cls, player=None):
        lv = self.level("CARGO", player)
        return (self.cfg["base_cargo"] + self.cfg["up_cargo"] * lv) * self.stat(cls, "cargo") // 100

    def mine_rate(self, cls, player=None):
        lv = self.level("DRILL", player)
        return (self.cfg["base_mine"] + self.cfg["up_mine"] * lv) * self.stat(cls, "mine") // 100

    def atk_dmg(self, cls, player=None):
        lv = self.level("WEAPON", player)
        return (self.cfg["base_attack"] + self.cfg["up_attack"] * lv) * self.stat(cls, "attack") // 100

    def sense(self, cls, player=None):
        lv = self.level("SENSOR", player)
        return self.cfg["base_sense"] + self.cfg["up_sense"] * lv + self.stat(cls, "sense")

    def upgrade_cost(self, next_lv):
        k = f"up_cost_{next_lv}"
        if k in self.cfg:
            return self.cfg[k]
        return self.cfg["up_cost_3"] * (1 << (next_lv - 3))

    # ------------------------------------------------------------------ fast pathfinding
    def alive_enemy_vaults(self):
        return [
            v for p, v in self.vaults.items()
            if p != self.me and self.players.get(p, {}).get("alive", 0) == 1
        ]

    def turret_mask(self):
        mask = [False] * self.N
        tr = self.cfg["turret_range"]
        for vx, vy in self.alive_enemy_vaults():
            for dy in range(-tr, tr + 1):
                ny = vy + dy
                if not (0 <= ny < self.H):
                    continue
                rem_dx = tr - abs(dy)
                for dx in range(-rem_dx, rem_dx + 1):
                    nx = vx + dx
                    if 0 <= nx < self.W:
                        mask[ny * self.W + nx] = True
        return mask

    def compute_home_dist(self, in_turret):
        """Reverse multi-bucket Dijkstra from own deposit ring with exact portal warps."""
        dr = self.cfg["deposit_range"]
        dist_arr = [INF] * self.N
        hx, hy = self.home
        buckets = [[]]
        for dy in range(-dr, dr + 1):
            ny = hy + dy
            if not (0 <= ny < self.H):
                continue
            rem_dx = dr - abs(dy)
            for dx in range(-rem_dx, rem_dx + 1):
                nx = hx + dx
                if 0 <= nx < self.W:
                    ci = ny * self.W + nx
                    if self.tile[ci] not in ("#", "H"):
                        dist_arr[ci] = 0
                        buckets[0].append(ci)

        d = 0
        while d < len(buckets):
            q = buckets[d]
            for cur in q:
                if d != dist_arr[cur]:
                    continue
                step_c = 2 if self.tile[cur] == "~" else 1
                nd = d + step_c
                for _, ni in self.adj4[cur]:
                    if self.tile[ni] in ("#", "H") or in_turret[ni]:
                        continue
                    if nd < dist_arr[ni]:
                        dist_arr[ni] = nd
                        while len(buckets) <= nd:
                            buckets.append([])
                        buckets[nd].append(ni)
                pe = self.portals.get(cur)
                if pe is not None and not in_turret[pe] and self.tile[pe] not in ("#", "H"):
                    nd_p = d + 1
                    for _, si in self.adj4[pe]:
                        if self.tile[si] in ("#", "H") or in_turret[si]:
                            continue
                        if nd_p < dist_arr[si]:
                            dist_arr[si] = nd_p
                            while len(buckets) <= nd_p:
                                buckets.append([])
                            buckets[nd_p].append(si)
            d += 1
        return dist_arr

    def path_field(self, start_idx, blocked_mask, in_turret, avoid_danger=None, soft_mask=None):
        """Bucketed Dijkstra in integer step units; handles oil, mines, and portal warps safely."""
        dist_arr = [INF] * self.N
        first_dir = [None] * self.N
        dist_arr[start_idx] = 0
        buckets = [[start_idx]]
        adj4 = self.adj4
        tile = self.tile
        safe = self.safe
        portals = self.portals

        d = 0
        while d < len(buckets):
            q = buckets[d]
            for cur in q:
                if d != dist_arr[cur]:
                    continue
                fdir = first_dir[cur]
                for dname, ni in adj4[cur]:
                    t = tile[ni]
                    if t == "#" or t == "H" or blocked_mask[ni] or in_turret[ni]:
                        continue
                    pe = portals.get(ni)
                    if pe is not None and (blocked_mask[pe] or in_turret[pe]):
                        continue
                    land = pe if pe is not None else ni
                    if avoid_danger is not None and avoid_danger[land]:
                        continue

                    lt = tile[land]
                    step_cost = 2 if lt == "~" else 1
                    if lt == "?":
                        step_cost += 1
                    if not safe[land] and lt != "~" and lt != "P":
                        step_cost += 1
                    if soft_mask is not None and soft_mask[ni]:
                        step_cost += 3

                    nd = d + step_cost
                    if nd < dist_arr[land]:
                        dist_arr[land] = nd
                        first_dir[land] = dname if cur == start_idx else fdir
                        while len(buckets) <= nd:
                            buckets.append([])
                        buckets[nd].append(land)
            d += 1
        return dist_arr, first_dir

    # ------------------------------------------------------------------ economy & upgrades
    def choose_team_actions(self, spawn_blocked, home_dist, in_turret, ore_cells, coin_cells, frontier_count):
        team_cmds = []
        rem = self.max_turns - self.turn
        bank = self.players[self.me]["bank"]
        dr = self.cfg["deposit_range"]
        hx, hy = self.home
        n_rovers = len(self.my_rovers)
        max_rovers = self.cfg["max_rovers"]

        counts = {"STANDARD": 0, "MINER": 0, "CARRIER": 0, "SCOUT": 0}
        for r in self.my_rovers:
            counts[r["cls"]] += 1

        total_ore = 0
        far_ore = 0
        ore_dists = []
        for oi in ore_cells:
            hd = home_dist[oi]
            if hd < INF:
                total_ore += self.ore[oi]
                ore_dists.append(hd)
                if hd >= 10:
                    far_ore += self.ore[oi]

        if ore_dists:
            ore_dists.sort()
            nearest_ore_d = ore_dists[0]
            median_ore_d = ore_dists[len(ore_dists) // 2]
        else:
            nearest_ore_d = 7
            median_ore_d = 10

        nearby_coins = sum(
            self.coins[ci] for ci in coin_cells if home_dist[ci] <= 18
        )

        # 1. Upgrades (ROI DRILL/CARGO + reactive ARMOR/WEAPON)
        chosen_upgrade = None
        max_lv = self.cfg["max_level"]
        drill_lv = self.level("DRILL")

        if drill_lv < max_lv and rem >= 50:
            up_cost = self.upgrade_cost(drill_lv + 1)
            mine_bonus = (
                counts["MINER"] * (self.cfg["up_mine"] * self.stat("MINER", "mine") / 100.0)
                + counts["STANDARD"] * (self.cfg["up_mine"] * self.stat("STANDARD", "mine") / 100.0)
                + counts["SCOUT"] * (self.cfg["up_mine"] * self.stat("SCOUT", "mine") / 100.0)
            )
            est_gain = rem * 0.38 * mine_bonus
            if (counts["MINER"] + counts["STANDARD"] >= 4 or drill_lv >= 1) and bank >= up_cost:
                if est_gain > up_cost * 1.4 and (total_ore > up_cost * 1.6 or rem > 100):
                    chosen_upgrade = "DRILL"

        cargo_lv = self.level("CARGO")
        if chosen_upgrade is None and cargo_lv < max_lv and rem >= 60 and drill_lv >= 1:
            up_cost = self.upgrade_cost(cargo_lv + 1)
            if bank >= up_cost and n_rovers >= 5 and median_ore_d >= 6:
                est_cargo = (
                    counts["MINER"] * 44 + counts["STANDARD"] * 32 + counts["CARRIER"] * 95
                ) * max(1.0, (rem / 28.0) * 0.36)
                if est_cargo > up_cost * 1.45 and total_ore > up_cost * 1.9:
                    chosen_upgrade = "CARGO"

        armor_lv = self.level("ARMOR")
        weapon_lv = self.level("WEAPON")
        under_pressure = self.enemy_turns >= 3 and (self.combat_pressure >= 4.0 or self.losses >= 2)
        if (
            chosen_upgrade is None
            and under_pressure
            and counts["STANDARD"] >= 3
            and n_rovers >= 5
            and total_ore > 400
            and rem >= 70
        ):
            want_armor = armor_lv <= weapon_lv if self.losses >= 2 else armor_lv < weapon_lv
            order = ("ARMOR", "WEAPON") if want_armor else ("WEAPON", "ARMOR")
            cap = min(
                COMBAT_UP_MAX_LV_RICH if (bank >= 700 and self.combat_pressure >= 8.0) else COMBAT_UP_MAX_LV,
                max_lv,
            )
            for up in order:
                lv = self.level(up)
                if lv >= cap:
                    continue
                up_cost = self.upgrade_cost(lv + 1)
                if bank >= up_cost + COMBAT_UP_RESERVE:
                    chosen_upgrade = up
                    break

        sensor_lv = self.level("SENSOR")
        if (
            ENABLE_SENSOR_UPGRADE
            and chosen_upgrade is None
            and sensor_lv < 1
            and max_lv >= 1
            and frontier_count > 60
            and rem >= 120
            and drill_lv >= 1
        ):
            up_cost = self.upgrade_cost(sensor_lv + 1)
            if bank >= up_cost + 300:
                chosen_upgrade = "SENSOR"

        # 2. Spawns (strict payback check & congestion gate)
        chosen_spawn = None
        queued_near_home = sum(
            1 for r in self.my_rovers
            if r["cargo"] > 0 and abs(r["x"] - hx) + abs(r["y"] - hy) > dr and home_dist[r["idx"]] <= 7
        )
        if not spawn_blocked and n_rovers < max_rovers and queued_near_home < 6:
            max_useful = max(4, min(max_rovers, (total_ore + frontier_count * 28) // 140 + 2))

            def est_payback(cls_name):
                c_cost = self.cost(cls_name)
                if cls_name == "CARRIER":
                    far_miners = sum(
                        1 for r in self.my_rovers
                        if r["cls"] == "MINER" and 7 <= home_dist[r["idx"]] < INF
                    )
                    if far_miners < 3 or counts["CARRIER"] * 3 >= counts["MINER"] or counts["CARRIER"] >= 6 or far_ore < 420:
                        return -1.0
                    cap = self.cargo_cap("CARRIER")
                    cycle = max(15, median_ore_d * 2 + 4)
                    return max(0.0, (rem - 10) / cycle) * cap * 0.7 - c_cost

                rate = max(1, self.mine_rate(cls_name))
                cap = self.cargo_cap(cls_name)
                mine_turns = (cap + rate - 1) // rate
                travel = max(3, nearest_ore_d + n_rovers // 7)
                usable = rem - 3
                if usable <= travel + 4 or (total_ore < 110 and frontier_count == 0):
                    return -1.0
                exp = (usable / (2 * travel + mine_turns)) * cap * 0.85
                if cls_name == "SCOUT":
                    exp += (130.0 if (counts["SCOUT"] == 0 and rem >= 80) else 0.0) + nearby_coins * 0.5
                if cls_name == "STANDARD" and self.combat_pressure >= 3.5 and rem >= 55:
                    exp += 55.0
                return exp - c_cost

            candidates = []
            if counts["SCOUT"] == 0 and rem >= 85 and n_rovers < max_useful:
                candidates.append(("SCOUT", est_payback("SCOUT") + 150.0))
            elif counts["SCOUT"] < 2 and self.N >= 1100 and rem >= 130 and 6 <= n_rovers < max_useful:
                candidates.append(("SCOUT", est_payback("SCOUT") + 20.0))

            if n_rovers < max_useful:
                miner_sc = est_payback("MINER")
                std_sc = est_payback("STANDARD")
                carrier_sc = est_payback("CARRIER")
                desired_ratio = 2 if self.combat_pressure >= 5.5 else (3 if self.combat_pressure >= 3.0 else 4)
                if counts["STANDARD"] * desired_ratio < counts["MINER"] and (self.combat_pressure >= 1.5 or counts["MINER"] >= 4):
                    std_sc += 75.0 if self.combat_pressure >= 5.5 else 55.0
                if counts["MINER"] < 3:
                    miner_sc += 30.0
                candidates.append(("MINER", miner_sc))
                candidates.append(("STANDARD", std_sc))
                candidates.append(("CARRIER", carrier_sc))

            if 8 <= rem < 45 and nearby_coins >= 95:
                candidates.append(("SCOUT", nearby_coins - self.cost("SCOUT")))

            if candidates:
                candidates.sort(key=lambda item: item[1], reverse=True)
                best_cls, best_sc = candidates[0]
                min_margin = 20 if rem >= 70 else 45
                if best_sc >= min_margin and bank >= self.cost(best_cls):
                    chosen_spawn = best_cls

        if chosen_upgrade is not None:
            up_cost = self.upgrade_cost(self.level(chosen_upgrade) + 1)
            if chosen_spawn is not None and bank < up_cost + self.cost(chosen_spawn):
                if chosen_upgrade == "DRILL" and counts["MINER"] + counts["STANDARD"] >= 4:
                    chosen_spawn = None
                else:
                    chosen_upgrade = None
            if chosen_upgrade is not None:
                team_cmds.append(f"U {chosen_upgrade}")
                bank -= up_cost

        if chosen_spawn is not None and bank >= self.cost(chosen_spawn):
            team_cmds.append(f"S {chosen_spawn}")

        return team_cmds

    # ------------------------------------------------------------------ main decision
    def decide(self):
        t0 = time.monotonic()
        soft_budget = max(0.05, self.cfg.get("turn_ms", 250) / 1000.0 * 0.70)

        def past_budget():
            return (time.monotonic() - t0) > soft_budget

        cmds = []
        rem = self.max_turns - self.turn
        bank = self.players[self.me]["bank"]
        dr = self.cfg["deposit_range"]
        atk_range = self.cfg["attack_range"]
        xfer_range = self.cfg["transfer_range"]
        hx, hy = self.home

        in_turret = self.turret_mask()
        home_dist = self.compute_home_dist(in_turret)

        blocked_mask = [False] * self.N
        soft_friend = [False] * self.N
        for r in self.my_rovers:
            blocked_mask[r["idx"]] = True
            soft_friend[r["idx"]] = True
        for e in self.enemies:
            blocked_mask[e["idx"]] = True

        threat_at = [0] * self.N
        danger_mask = [False] * self.N
        for e in self.enemies:
            edmg = self.atk_dmg(e["cls"], e["owner"])
            ex, ey = e["x"], e["y"]
            for dy in range(-atk_range, atk_range + 1):
                ny = ey + dy
                if not (0 <= ny < self.H):
                    continue
                rem_dx = atk_range - abs(dy)
                for dx in range(-rem_dx, rem_dx + 1):
                    nx = ex + dx
                    if 0 <= nx < self.W:
                        ni = ny * self.W + nx
                        threat_at[ni] += edmg
                        if e["cls"] == "STANDARD":
                            danger_mask[ni] = True

        acted = set()
        moved_set = set()
        ore_reserved = [0] * self.N
        coin_reserved = [False] * self.N
        enemy_hp_left = {e["id"]: e["hp"] for e in self.enemies}

        coin_cells = []
        ore_cells = []
        frontier_cells = []
        cx, cy = self.center
        for i in range(self.N):
            if self.coins[i] > 0:
                coin_cells.append(i)
            t = self.tile[i]
            if t not in ("#", "H") and not in_turret[i]:
                if self.ore[i] > 0:
                    ore_cells.append(i)
                if t != "?":
                    unk = 0
                    for _, ni in self.adj4[i]:
                        if self.tile[ni] == "?":
                            unk += 1
                    if unk > 0:
                        ix, iy = i % self.W, i // self.W
                        frontier_cells.append((i, unk, abs(ix - cx) + abs(iy - cy)))

        def move_by_dir(r, dname):
            if r["stuck"] or dname not in DIRS:
                return False
            dx, dy = DIRS[dname]
            nx, ny = r["x"] + dx, r["y"] + dy
            if not (0 <= nx < self.W and 0 <= ny < self.H):
                return False
            pos_i = r["idx"]
            nxt_i = ny * self.W + nx
            if self.tile[nxt_i] in ("#", "H") or blocked_mask[nxt_i]:
                return False
            pe = self.portals.get(nxt_i)
            if pe is not None and blocked_mask[pe]:
                return False
            blocked_mask[pos_i] = False
            blocked_mask[nxt_i] = True
            if pe is not None:
                blocked_mask[pe] = True
            cmds.append(f"M {r['id']} {dname}")
            acted.add(r["id"])
            moved_set.add(r["id"])
            return True

        def go_home(r, field=None):
            if r["stuck"]:
                return False
            pos_i = r["idx"]
            if dist((r["x"], r["y"]), self.home) <= dr:
                return False
            best_d = None
            best_hd = home_dist[pos_i]
            for dname, ni in self.adj4[pos_i]:
                if self.tile[ni] in ("#", "H") or blocked_mask[ni] or in_turret[ni]:
                    continue
                pe = self.portals.get(ni)
                if pe is not None and (blocked_mask[pe] or in_turret[pe]):
                    continue
                land = pe if pe is not None else ni
                hd_n = home_dist[land]
                if hd_n < best_hd:
                    best_hd = hd_n
                    best_d = dname
            if best_d is not None:
                return move_by_dir(r, best_d)
            if past_budget():
                return False

            if field is None:
                field = self.path_field(pos_i, blocked_mask, in_turret)
            dist_arr, first_dir = field
            best_target = None
            best_c = INF
            for dy in range(-dr, dr + 1):
                ny = hy + dy
                if not (0 <= ny < self.H):
                    continue
                rem_dx = dr - abs(dy)
                for dx in range(-rem_dx, rem_dx + 1):
                    nx = hx + dx
                    if 0 <= nx < self.W:
                        ci = ny * self.W + nx
                        if dist_arr[ci] < best_c and first_dir[ci] is not None:
                            best_c = dist_arr[ci]
                            best_target = ci
            if best_target is not None:
                return move_by_dir(r, first_dir[best_target])
            return False

        def pick_from_scores(r, targets, field, reserve_ore=0, mark_coin=False):
            if r["stuck"] or not targets:
                return False
            dist_arr, first_dir = field
            best_target = None
            best_val = -INF
            for idx, score in targets:
                d = dist_arr[idx]
                fdir = first_dir[idx]
                if d >= INF or fdir is None:
                    continue
                val = score / (d + 2)
                if val > best_val:
                    best_val = val
                    best_target = idx
            if best_target is None:
                return False
            if reserve_ore > 0:
                ore_reserved[best_target] += reserve_ore
            if mark_coin:
                coin_reserved[best_target] = True
            return move_by_dir(r, first_dir[best_target])

        # ---- Phase 1: Coordinated Focus-Fire Combat
        def reach(e):
            ex, ey = e["x"], e["y"]
            return [
                r for r in self.my_rovers
                if r["id"] not in acted and abs(r["x"] - ex) + abs(r["y"] - ey) <= atk_range
            ]

        def fire_at(r, e):
            cmds.append(f"A {r['id']} {e['id']}")
            acted.add(r["id"])
            enemy_hp_left[e["id"]] -= self.atk_dmg(r["cls"])

        # Pass 1A: Guaranteed kills prioritized by cost + 2*cargo + proximity to home vault
        sorted_enemies = sorted(
            self.enemies,
            key=lambda e: -(self.cost(e["cls"]) + e["cargo"] * 2 + (120 if dist((e["x"], e["y"]), self.home) <= 6 else 0)),
        )
        for e in sorted_enemies:
            attackers = sorted(reach(e), key=lambda r: -self.atk_dmg(r["cls"]))
            ehp = enemy_hp_left[e["id"]]
            if sum(self.atk_dmg(r["cls"]) for r in attackers) < ehp:
                continue
            for r in attackers:
                if enemy_hp_left[e["id"]] <= 0:
                    break
                fire_at(r, e)

        # Pass 1B: Favorable chip damage by STANDARD rovers (skip already-dead targets)
        for e in sorted((x for x in self.enemies if enemy_hp_left[x["id"]] > 0), key=lambda x: enemy_hp_left[x["id"]]):
            retaliation = self.atk_dmg(e["cls"], e["owner"])
            near_home = dist((e["x"], e["y"]), self.home) <= 5
            for r in reach(e):
                if enemy_hp_left[e["id"]] <= 0:
                    break
                finishes = enemy_hp_left[e["id"]] <= self.atk_dmg(r["cls"])
                healthy = r["hp"] > retaliation * 2 or finishes
                if r["cls"] == "STANDARD" and healthy and (r["cargo"] <= 35 or near_home):
                    fire_at(r, e)

        # ---- Phase 2: Endgame forced return
        for r in sorted(self.my_rovers, key=lambda x: home_dist[x["idx"]]):
            if r["id"] in acted or r["cargo"] <= 0:
                continue
            hd = home_dist[r["idx"]]
            if hd < INF and (hd * 5 // 4) + 3 >= rem:
                go_home(r)

        # ---- Phase 3: Scouts
        sr = self.cfg["scan_radius"]
        scan_cost = self.cfg["scan_cost"]
        for r in self.my_rovers:
            if r["id"] in acted or r["cls"] != "SCOUT":
                continue
            cap = self.cargo_cap("SCOUT")
            room = cap - r["cargo"]
            if r["cargo"] >= cap - 4 and rem > 2 and go_home(r):
                continue

            if (
                self.turn - self.last_scan_turn >= 10
                and bank >= scan_cost + 70
                and rem >= 35
                and all(abs(r["x"] - sx) + abs(r["y"] - sy) > sr for sx, sy in self.scanned_at)
            ):
                unverified = 0
                for dy in range(-sr, sr + 1):
                    ny = r["y"] + dy
                    if not (0 <= ny < self.H):
                        continue
                    for dx in range(-sr, sr + 1):
                        nx = r["x"] + dx
                        if 0 <= nx < self.W and in_radius(dx, dy, sr):
                            pi = ny * self.W + nx
                            if not self.safe[pi] and self.tile[pi] not in ("#", "~", "P"):
                                unverified += 1
                if unverified >= 16:
                    cmds.append(f"R {r['id']}")
                    bank -= scan_cost
                    self.last_scan_turn = self.turn
                    self.scanned_at.append((r["x"], r["y"]))
                    for dy in range(-sr, sr + 1):
                        ny = r["y"] + dy
                        if not (0 <= ny < self.H):
                            continue
                        for dx in range(-sr, sr + 1):
                            nx = r["x"] + dx
                            if 0 <= nx < self.W and in_radius(dx, dy, sr):
                                pi = ny * self.W + nx
                                if self.tile[pi] != "H":
                                    self.safe[pi] = True
                    acted.add(r["id"])
                    continue

            if r["stuck"]:
                continue
            if past_budget():
                if r["cargo"] > 0 and go_home(r):
                    continue
                if room > 0 and self.ore[r["idx"]] > 0:
                    cmds.append(f"X {r['id']}")
                    acted.add(r["id"])
                continue

            pf = self.path_field(r["idx"], blocked_mask, in_turret, danger_mask, None)
            if room > 0 and coin_cells:
                coin_sc = [
                    (ci, min(self.coins[ci], room) * 4.5)
                    for ci in coin_cells
                    if not blocked_mask[ci] and not coin_reserved[ci] and not danger_mask[ci]
                    and dist((r["x"], r["y"]), self.xy(ci)) <= 11
                ]
                if pick_from_scores(r, coin_sc, pf, mark_coin=True):
                    continue

            if frontier_cells:
                exp_sc = [
                    (fi, 45.0 + unk * 16.0 - cd * 0.55)
                    for fi, unk, cd in frontier_cells
                    if not blocked_mask[fi] and not danger_mask[fi]
                ]
                if pick_from_scores(r, exp_sc, pf):
                    continue

            if room > 0 and self.ore[r["idx"]] > 0:
                cmds.append(f"X {r['id']}")
                acted.add(r["id"])
            elif room > 0 and ore_cells:
                scout_res = min(room, self.mine_rate("SCOUT") * 2)
                ore_sc = [
                    (oi, float(self.ore[oi] - ore_reserved[oi]))
                    for oi in ore_cells
                    if not blocked_mask[oi] and (self.ore[oi] - ore_reserved[oi]) > 0 and not danger_mask[oi]
                ]
                pick_from_scores(r, ore_sc, pf, reserve_ore=scout_res)

        # ---- Phase 4: Carriers
        for r in self.my_rovers:
            if r["id"] in acted or r["cls"] != "CARRIER":
                continue
            cap = self.cargo_cap("CARRIER")
            room = cap - r["cargo"]
            if (r["cargo"] >= cap * 7 // 10 or (r["cargo"] > 0 and rem <= 20)) and go_home(r):
                continue

            adj_loaded_miner = any(
                m["cls"] == "MINER" and m["cargo"] >= 18 and dist((r["x"], r["y"]), (m["x"], m["y"])) <= xfer_range
                for m in self.my_rovers
            )
            if adj_loaded_miner and room >= 18:
                acted.add(r["id"])
                continue
            if r["stuck"]:
                continue
            if past_budget():
                if r["cargo"] > 0:
                    go_home(r)
                continue

            pf = self.path_field(r["idx"], blocked_mask, in_turret, danger_mask, None)
            if room > 0 and coin_cells:
                coin_sc = [
                    (ci, min(self.coins[ci], room) * 4.0)
                    for ci in coin_cells
                    if self.coins[ci] >= 12 and not blocked_mask[ci] and not coin_reserved[ci] and not danger_mask[ci]
                    and dist((r["x"], r["y"]), self.xy(ci)) <= 9
                ]
                if pick_from_scores(r, coin_sc, pf, mark_coin=True):
                    continue

            miner_targets = {}
            for m in self.my_rovers:
                if m["cls"] == "MINER" and m["cargo"] > 0:
                    for _, ni in self.adj4[m["idx"]]:
                        if self.tile[ni] not in ("#", "H") and not blocked_mask[ni] and not in_turret[ni] and not danger_mask[ni]:
                            val = float(m["cargo"]) + 25.0
                            if val > miner_targets.get(ni, 0.0):
                                miner_targets[ni] = val
            if miner_targets and pick_from_scores(r, list(miner_targets.items()), pf):
                continue

            if r["cargo"] > 0:
                go_home(r, pf)

        # ---- Phase 5: Miners & Standard Rovers
        stationary_carriers = [
            c for c in self.my_rovers
            if c["cls"] == "CARRIER" and c["id"] not in moved_set and c["cargo"] < self.cargo_cap("CARRIER")
        ]
        workers = sorted(
            (r for r in self.my_rovers if r["id"] not in acted),
            key=lambda r: (0 if r["cargo"] >= self.cargo_cap(r["cls"]) else 1, home_dist[r["idx"]], -r["cargo"]),
        )
        for r in workers:
            if r["id"] in acted:
                continue
            ri = r["idx"]
            cls = r["cls"]
            cap = self.cargo_cap(cls)
            rate = self.mine_rate(cls)
            room = cap - r["cargo"]

            # Survival retreat for non-STANDARD and battered STANDARD units
            local_threat = threat_at[ri]
            low_hp_std = cls == "STANDARD" and r["hp"] < r["max_hp"] * LOW_HP_FRAC and r["hp"] <= local_threat * 2
            if local_threat > 0 and (
                low_hp_std or (cls != "STANDARD" and (r["hp"] <= local_threat * 2 or r["cargo"] >= 18 or local_threat >= 20))
            ):
                if go_home(r):
                    continue
                for dname, ni in self.adj4[ri]:
                    if self.tile[ni] not in ("#", "H") and not blocked_mask[ni] and not in_turret[ni] and threat_at[ni] < local_threat:
                        move_by_dir(r, dname)
                        break
                if r["id"] in acted:
                    continue

            # Hand off cargo to stationary Carrier
            if cls == "MINER" and r["cargo"] >= min(cap, max(20, rate * 2)):
                buddy = next(
                    (
                        c for c in stationary_carriers
                        if dist((r["x"], r["y"]), (c["x"], c["y"])) <= xfer_range
                        and self.cargo_cap("CARRIER") - c["cargo"] >= min(20, r["cargo"])
                    ),
                    None,
                )
                if buddy is not None:
                    cmds.append(f"T {r['id']} {buddy['id']}")
                    acted.add(r["id"])
                    continue

            if r["cargo"] >= cap or (r["cargo"] > 0 and room < max(3, int(rate * 0.55))):
                if go_home(r):
                    continue

            if past_budget():
                if not r["stuck"] and r["cargo"] > 0 and go_home(r):
                    continue
                if rate > 0 and room > 0 and self.ore[ri] > 0:
                    cmds.append(f"X {r['id']}")
                    acted.add(r["id"])
                continue

            avoid_d = danger_mask if cls != "STANDARD" else None
            pf = self.path_field(ri, blocked_mask, in_turret, avoid_d, None)

            if not r["stuck"] and room > 0 and coin_cells:
                coin_sc = [
                    (ci, min(self.coins[ci], room) * 5.0)
                    for ci in coin_cells
                    if not blocked_mask[ci] and not coin_reserved[ci]
                    and (avoid_d is None or not avoid_d[ci])
                    and dist((r["x"], r["y"]), self.xy(ci)) <= 12
                ]
                if pick_from_scores(r, coin_sc, pf, mark_coin=True):
                    continue

            here_ore = self.ore[ri]
            if rate > 0 and room > 0 and here_ore > 0 and (self.tile[ri] != "~" or here_ore >= rate):
                cmds.append(f"X {r['id']}")
                acted.add(r["id"])
                continue

            if r["stuck"]:
                continue

            if rate > 0 and room > 0 and ore_cells:
                ore_sc = []
                for oi in ore_cells:
                    if blocked_mask[oi] or (avoid_d is not None and avoid_d[oi]):
                        continue
                    avail = self.ore[oi] - ore_reserved[oi]
                    if avail <= 0:
                        continue
                    oil_pen = 0.52 if self.tile[oi] == "~" else 1.0
                    hd = home_dist[oi] if home_dist[oi] < INF else 25
                    sc = (min(avail, room + rate * 2) * 1.5 + avail * 0.25) * oil_pen / (1.0 + 0.035 * hd)
                    ore_sc.append((oi, sc))
                if pick_from_scores(r, ore_sc, pf, reserve_ore=min(room, rate * 2)):
                    continue

            if r["cargo"] > 0 and go_home(r, pf):
                continue

            # Active STANDARD interception for loaded or nearby threats before general exploration
            if cls == "STANDARD" and self.enemies and r["hp"] >= r["max_hp"] * 0.35:
                hunt_sc = []
                for e in self.enemies:
                    if in_turret[e["idx"]]:
                        continue
                    if e["cargo"] < 15 and dist((e["x"], e["y"]), self.home) > 12:
                        continue
                    for _, ni in self.adj4[e["idx"]]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni]:
                            hunt_sc.append((ni, 95.0 + e["cargo"] * 2.0))
                            break
                if hunt_sc and pick_from_scores(r, hunt_sc, pf):
                    continue

            if frontier_cells:
                exp_sc = [
                    (fi, 28.0 + unk * 9.0 - cd * 0.45)
                    for fi, unk, cd in frontier_cells
                    if not blocked_mask[fi] and (avoid_d is None or not avoid_d[fi])
                ]
                if pick_from_scores(r, exp_sc, pf):
                    continue

            if cls == "STANDARD" and self.enemies and r["hp"] >= r["max_hp"] * 0.35:
                hunt_sc = []
                for e in self.enemies:
                    if in_turret[e["idx"]]:
                        continue
                    if r["hp"] < r["max_hp"] * 0.6 and e["cargo"] < 15 and dist((e["x"], e["y"]), self.home) > 12:
                        continue
                    for _, ni in self.adj4[e["idx"]]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni]:
                            hunt_sc.append((ni, 80.0 + e["cargo"] * 2.0))
                            break
                if hunt_sc and pick_from_scores(r, hunt_sc, pf):
                    continue

        # ---- Phase 5.5: Vault deadlock, cycle rotation & spawn clearing
        for r in self.my_rovers:
            if r["id"] in acted or r["stuck"] or r["cargo"] != 0:
                continue
            if dist((r["x"], r["y"]), self.home) <= dr + 1:
                ri = r["idx"]
                if ri == self.home_idx or home_dist[ri] <= 1:
                    for dname, ni in self.adj4[ri]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni] and home_dist[ni] > home_dist[ri]:
                            move_by_dir(r, dname)
                            break

        enemy_only_mask = [False] * self.N
        for e in self.enemies:
            enemy_only_mask[e["idx"]] = True
        pos_to_stationary = {r["idx"]: r for r in self.my_rovers if r["id"] not in moved_set}

        desired = {}
        for r in self.my_rovers:
            if r["id"] in acted or r["stuck"] or past_budget():
                continue
            cap = self.cargo_cap(r["cls"])
            if r["cargo"] >= int(cap * 0.8):
                pf = self.path_field(r["idx"], enemy_only_mask, in_turret, None, soft_friend)
                dist_arr, first_dir = pf
                best_target = None
                best_d = INF
                for dy in range(-dr, dr + 1):
                    ny = hy + dy
                    if not (0 <= ny < self.H):
                        continue
                    rem_dx = dr - abs(dy)
                    for dx in range(-rem_dx, rem_dx + 1):
                        nx = hx + dx
                        if 0 <= nx < self.W:
                            ci = ny * self.W + nx
                            if dist_arr[ci] < best_d and first_dir[ci] is not None:
                                best_d = dist_arr[ci]
                                best_target = ci
                if best_target is not None:
                    dname = first_dir[best_target]
                    dx, dy = DIRS[dname]
                    ni = (r["y"] + dy) * self.W + (r["x"] + dx)
                    if not blocked_mask[ni]:
                        move_by_dir(r, dname)
                    else:
                        desired[r["id"]] = (r, dname, ni)

        visited_cyc = set()
        for start_id in list(desired.keys()):
            if start_id in visited_cyc or start_id in acted:
                continue
            chain = []
            in_chain = {}
            cur_id = start_id
            while cur_id is not None and cur_id in desired and cur_id not in acted and cur_id not in visited_cyc:
                if cur_id in in_chain:
                    cyc = chain[in_chain[cur_id]:]
                    if len(cyc) >= 3:
                        for cid in cyc:
                            cr, cdname, _ = desired[cid]
                            blocked_mask[cr["idx"]] = False
                            cmds.append(f"M {cr['id']} {cdname}")
                            acted.add(cr["id"])
                            moved_set.add(cr["id"])
                        for cid in cyc:
                            _, _, cni = desired[cid]
                            blocked_mask[cni] = True
                    break
                in_chain[cur_id] = len(chain)
                chain.append(cur_id)
                nxt_r = pos_to_stationary.get(desired[cur_id][2])
                cur_id = nxt_r["id"] if nxt_r is not None else None
            visited_cyc.update(chain)

        vault_blocker = next((r for r in self.my_rovers if r["idx"] == self.home_idx), None)
        if vault_blocker is not None and vault_blocker["id"] not in acted and not vault_blocker["stuck"]:
            for dname, ni in self.adj4[self.home_idx]:
                if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni]:
                    move_by_dir(vault_blocker, dname)
                    break

        spawn_blocked = blocked_mask[self.home_idx]
        cmds.extend(
            self.choose_team_actions(spawn_blocked, home_dist, in_turret, ore_cells, coin_cells, len(frontier_cells))
        )
        return cmds


def main():
    bot = Bot()
    print("READY", flush=True)
    log(f"I am player {bot.me} of {bot.P}, vault at {bot.home}, map {bot.W}x{bot.H}")
    while True:
        bot.read_turn()
        try:
            cmds = bot.decide()
        except Exception as e:
            log(f"[turn {bot.turn}] error: {e!r}")
            cmds = []
        print(f"{bot.turn};" + ";".join(cmds), flush=True)


if __name__ == "__main__":
    main()
`;

export const BOT_CMD_SOURCE = "python3 bot.py\n";

export interface StrategySection {
  id: string;
  title: string;
  summary: string;
  details: string[];
}

export const BOT_STRATEGY_SECTIONS: StrategySection[] = [
  {
    id: "memory",
    title: "Persistent Fog-of-War & Safety Map",
    summary: "Retains terrain, ore, coins, known mines, portal exits, and sensor-verified safe cells across turns.",
    details: [
      "Marks every cell stepped onto without detonation, sensed inside sensor radius, or cleared by R scans as verified safe.",
      "Precomputes flat-array 4-neighbor adjacency tables and adaptive turn_ms budget guards with deterministic fallback."
    ]
  },
  {
    id: "pathing",
    title: "Portal-Exact, Oil & Turret Pathfinding",
    summary: "Bucketed Dijkstra shortest-time routing matching exact engine portal warps, oil delays, and turret exclusions.",
    details: [
      "Resolves portal entry -> partner warp landings atomically without false standing-portal firstDir bugs.",
      "Expands enemy threat masks over configurable attack_range for Miners, Carriers, and Scouts."
    ]
  },
  {
    id: "roles",
    title: "Specialized Fleet & Ore Reservation",
    summary: "Coordinates Miners, Carriers, Scouts, and Standard escorts with partial ore reservation and post-move transfers.",
    details: [
      "Subtracts expected mining yield per assigned rover so multiple miners naturally split across rich ore clusters.",
      "Scouts explore fog frontiers, scan unverified sectors with R, and scoop high-value dropped coins."
    ]
  },
  {
    id: "combat",
    title: "Focus-Fire Kills & Survival Retreat",
    summary: "Two-pass focus-fire combat guarantees lethal takedowns first, then chips safely without overkill.",
    details: [
      "Pass 1A coordinates multi-rover lethal damage prioritized by target cost, carried cargo, and home proximity.",
      "Pass 1B applies STANDARD chip damage safely with dead-target early exit; battered units below 40% HP fall back."
    ]
  },
  {
    id: "deadlock",
    title: "Cycle Rotation & Vault Unclogging",
    summary: "Resolves 3+ rover cyclic jams, vault spawn blocks, and corridor congestion around deposit rings.",
    details: [
      "Detects directed cycles of length >= 3 around the home vault and executes synchronous multi-rover rotation.",
      "Yields empty vault/ring tiles to inbound full haulers and keeps the home vault tile clear for spawning."
    ]
  },
  {
    id: "economy",
    title: "ROI Spawns & Loss-Reactive Armor/Weapon",
    summary: "Invests in rovers and DRILL/CARGO upgrades only when payback clears before max_turns, plus attrition-gated combat upgrades.",
    details: [
      "Tracks disappeared rovers (losses) and combat pressure to prioritize ARMOR before WEAPON when under fire.",
      "Reserves 220 rebuild coins after combat upgrades and enforces an endgame return cutoff."
    ]
  }
];
