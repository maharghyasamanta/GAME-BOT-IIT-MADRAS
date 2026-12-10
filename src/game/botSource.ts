export const BOT_PY_SOURCE = String.raw`#!/usr/bin/env python3
"""Code Conquest — Legend Eliminator Pure-Python bot (standard library only)."""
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
    nature = "ELIMINATOR"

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
        self.last_seen_turn = [-1] * self.N
        for vx, vy in self.vaults.values():
            self.safe[vy * self.W + vx] = True
        self.portals = {}
        self.scanned_at = []

        # Combat, attrition & Eliminator target tracking
        self.prev_ids = set()
        self.losses = 0
        self.enemy_turns = 0
        self.combat_pressure = 0.0
        self.last_scan_turn = -99
        self.enemy_sightings = {}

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

        visible_now = set()
        for _ in range(int(next(it).split()[1])):
            x, y, t, o, c = next(it).split()
            i = int(y) * self.W + int(x)
            visible_now.add(i)
            self.last_seen_turn[i] = self.turn
            self.tile[i] = t
            self.ore[i] = int(o)
            self.coins[i] = int(c)
            if t in ("#", "~", "P"):
                self.safe[i] = True
            elif t == "H":
                self.safe[i] = False

        # Maintain sighting memory for fleeing/hidden enemy rovers
        visible_enemy_ids = {e["id"] for e in self.enemies}
        for eid in list(self.enemy_sightings.keys()):
            sx, sy, s_owner, _, _, turn_seen = self.enemy_sightings[eid]
            si = sy * self.W + sx
            if (
                self.players.get(s_owner, {}).get("alive", 0) != 1
                or self.turn - turn_seen > 12
                or (si in visible_now and eid not in visible_enemy_ids)
            ):
                del self.enemy_sightings[eid]
        for e in self.enemies:
            self.enemy_sightings[e["id"]] = (
                e["x"],
                e["y"],
                e["owner"],
                e["cls"],
                e["cargo"],
                self.turn,
            )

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
    def alive_enemy_vaults(self, skip_player=None):
        return [
            v for p, v in self.vaults.items()
            if p != self.me and p != skip_player and self.players.get(p, {}).get("alive", 0) == 1
        ]

    def turret_mask(self, skip_player=None):
        mask = [False] * self.N
        tr = self.cfg["turret_range"]
        for vx, vy in self.alive_enemy_vaults(skip_player):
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
                    if soft_mask is not None and soft_mask[land]:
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
    def choose_team_actions(
        self,
        spawn_blocked,
        home_dist,
        in_turret,
        ore_cells,
        coin_cells,
        frontier_count,
        prey_idx,
        prey_bank,
        prey_armor_lv,
        prey_weapon_lv,
        drainable,
        bank=None,
    ):
        team_cmds = []
        rem = self.max_turns - self.turn
        if bank is None:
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

        # 1. Upgrades (DRILL 1 -> WEAPON/ARMOR Eliminator edge -> CARGO/DRILL scaling)
        chosen_upgrade = None
        max_lv = self.cfg["max_level"]
        drill_lv = self.level("DRILL")
        cargo_lv = self.level("CARGO")
        armor_lv = self.level("ARMOR")
        weapon_lv = self.level("WEAPON")

        combat_up_stage = (
            prey_idx >= 0
            and counts["MINER"] >= 3
            and drill_lv >= 1
            and rem >= 60
            and (weapon_lv < 2 or armor_lv < 2)
            and (counts["STANDARD"] >= 3 or self.enemy_turns >= 2 or prey_bank < 900)
        )

        if drill_lv < max_lv and rem >= 50 and (not combat_up_stage or drill_lv == 0):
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

        under_pressure = self.enemy_turns >= 3 and (self.combat_pressure >= 4.0 or self.losses >= 2)
        if (
            chosen_upgrade is None
            and (under_pressure or combat_up_stage)
            and counts["STANDARD"] >= 2
            and n_rovers >= 4
            and (total_ore > 300 or prey_bank < 700)
            and rem >= 55
        ):
            want_armor = armor_lv <= weapon_lv if self.losses >= 2 else armor_lv < weapon_lv
            order = ("ARMOR", "WEAPON") if want_armor else ("WEAPON", "ARMOR")
            enemy_has_combat_tech = (
                prey_armor_lv >= 2
                or prey_weapon_lv >= 2
                or (self.losses >= 3 and (prey_armor_lv >= 1 or prey_weapon_lv >= 1))
            )
            cap = min(
                COMBAT_UP_MAX_LV_RICH if (enemy_has_combat_tech and bank >= 700 and self.combat_pressure >= 8.0) else COMBAT_UP_MAX_LV,
                max_lv,
            )
            for up in order:
                lv = self.level(up)
                if lv >= cap:
                    continue
                up_cost = self.upgrade_cost(lv + 1)
                reserve = 120 if combat_up_stage else COMBAT_UP_RESERVE
                if bank >= up_cost + reserve:
                    chosen_upgrade = up
                    break

        if chosen_upgrade is None and cargo_lv < max_lv and rem >= 60 and drill_lv >= 1:
            up_cost = self.upgrade_cost(cargo_lv + 1)
            if bank >= up_cost and n_rovers >= 5 and median_ore_d >= 6:
                est_cargo = (
                    counts["MINER"] * 44 + counts["STANDARD"] * 32 + counts["CARRIER"] * 95
                ) * max(1.0, (rem / 28.0) * 0.36)
                if est_cargo > up_cost * 1.45 and total_ore > up_cost * 1.9:
                    chosen_upgrade = "CARGO"

        if chosen_upgrade is None and drill_lv < max_lv and rem >= 50:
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

        # 2. Spawns (3 MINER core first, then Hunter-Raider STANDARD surge)
        chosen_spawn = None
        queued_near_home = sum(
            1 for r in self.my_rovers
            if r["cargo"] > 0 and abs(r["x"] - hx) + abs(r["y"] - hy) > dr and home_dist[r["idx"]] <= 7
        )
        if not spawn_blocked and n_rovers < max_rovers and queued_near_home < 6:
            max_useful = max(
                4,
                min(max_rovers, (total_ore + frontier_count * 28) // 140 + 2 + (6 if prey_idx >= 0 else 0)),
            )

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
                std_allowed_on_depleted = cls_name == "STANDARD" and prey_idx >= 0 and rem >= 55 and bank >= 220
                if usable <= travel + 4 or (total_ore < 110 and frontier_count == 0 and not std_allowed_on_depleted):
                    return -1.0
                exp = (usable / (2 * travel + mine_turns)) * cap * 0.85
                if cls_name == "SCOUT":
                    exp += (130.0 if (counts["SCOUT"] == 0 and rem >= 80) else 0.0) + nearby_coins * 0.5
                if cls_name == "STANDARD" and prey_idx >= 0 and rem >= 45 and counts["MINER"] >= 3 and (total_ore >= 140 or bank >= 220):
                    exp += 65.0 + (65.0 if drainable else 0.0)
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
                if counts["MINER"] < 3:
                    miner_sc += 120.0
                else:
                    eco_surge = drill_lv >= 2 and (weapon_lv >= 1 or bank >= 600)
                    target_army = (
                        (min(18, 9 + weapon_lv * 3 + armor_lv * 2) if eco_surge else min(12, 6 + armor_lv * 2))
                        if (prey_idx >= 0 and rem >= 45)
                        else 2
                    )
                    keep_late_floor = rem < 65 and counts["STANDARD"] >= 6 and bank < 240
                    if counts["STANDARD"] < target_army and not keep_late_floor and (total_ore >= 120 or bank >= 220):
                        std_sc += (180.0 if prey_bank < 400 else (150.0 if eco_surge else 120.0)) + (30.0 if self.combat_pressure >= 4.0 else 0.0)
                    if counts["MINER"] >= (6 if eco_surge else 5) and prey_idx >= 0:
                        miner_sc -= 45.0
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
                if (chosen_upgrade == "DRILL" and counts["MINER"] + counts["STANDARD"] >= 4) or (
                    combat_up_stage and chosen_upgrade == "WEAPON"
                ):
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
        turret_dmg = self.cfg.get("turret_damage", 10)
        raid_rate = self.cfg.get("raid_rate", 25)
        min_spawn = min(self.cost(c) for c in ("STANDARD", "MINER", "CARRIER", "SCOUT"))
        hx, hy = self.home

        # Select primary opponent to eliminate from the game
        prey_idx = -1
        prey_score = INF
        for q, pl in self.players.items():
            if q == self.me or pl.get("alive", 0) != 1:
                continue
            vx, vy = self.vaults[q]
            lvs = pl["levels"]
            sc = pl["bank"] + lvs.get("ARMOR", 0) * 160 + lvs.get("WEAPON", 0) * 180 + dist((hx, hy), (vx, vy)) * 2
            if sc < prey_score:
                prey_score = sc
                prey_idx = q

        prey_bank = self.players[prey_idx]["bank"] if prey_idx >= 0 else INF
        evx, evy = self.vaults[prey_idx] if prey_idx >= 0 else (-1, -1)
        ev_idx = evy * self.W + evx if prey_idx >= 0 else -1
        prey_armor_lv = self.level("ARMOR", prey_idx) if prey_idx >= 0 else 0
        prey_weapon_lv = self.level("WEAPON", prey_idx) if prey_idx >= 0 else 0

        in_turret = self.turret_mask()
        in_other_turret = self.turret_mask(prey_idx) if prey_idx >= 0 else in_turret
        prey_turret_zone = [False] * self.N
        if prey_idx >= 0:
            tr = self.cfg["turret_range"]
            for dy in range(-tr, tr + 1):
                ny = evy + dy
                if not (0 <= ny < self.H):
                    continue
                rem_dx = tr - abs(dy)
                for dx in range(-rem_dx, rem_dx + 1):
                    nx = evx + dx
                    if 0 <= nx < self.W:
                        prey_turret_zone[ny * self.W + nx] = True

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

        counts = {"STANDARD": 0, "MINER": 0, "CARRIER": 0, "SCOUT": 0}
        for r in self.my_rovers:
            counts[r["cls"]] += 1
        n_rovers = len(self.my_rovers)
        armor_lv = self.level("ARMOR")
        weapon_lv = self.level("WEAPON")

        prey_threatening = any(abs(e["x"] - hx) + abs(e["y"] - hy) <= 10 for e in self.enemies)
        core_eco_ready = counts["MINER"] >= 3 or (self.turn >= 45 and n_rovers >= 5)
        hunt_ready = prey_idx >= 0 and (core_eco_ready or (prey_bank < min_spawn and self.turn >= 30 and counts["STANDARD"] >= 3))
        healthy_std_count = sum(
            1 for r in self.my_rovers if r["cls"] == "STANDARD" and r["hp"] > turret_dmg * 3 + 12
        )
        drainable = prey_bank <= max(700, rem * raid_rate * 1.4)
        siege_ready = (
            prey_idx >= 0
            and core_eco_ready
            and (
                (healthy_std_count >= 4 and (weapon_lv >= 1 or counts["STANDARD"] >= 5))
                or (prey_bank < 200 and healthy_std_count >= 2 and self.turn >= 30)
                or (healthy_std_count >= 3 and (weapon_lv > prey_weapon_lv or armor_lv > prey_armor_lv) and self.turn >= 35)
            )
        )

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

        # Pass 1A: Guaranteed kills sorted by cost + cargo + prey + proximity to home vault
        sorted_enemies = sorted(
            self.enemies,
            key=lambda e: -(
                self.cost(e["cls"])
                + e["cargo"] * 2
                + (50 if e["owner"] == prey_idx else 0)
                + (120 if dist((e["x"], e["y"]), self.home) <= 6 else 0)
            ),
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

        # Pass 1B: Aggressive chip fire by STANDARD (safe or finishing)
        for e in sorted((x for x in self.enemies if enemy_hp_left[x["id"]] > 0), key=lambda x: enemy_hp_left[x["id"]]):
            retaliation = self.atk_dmg(e["cls"], e["owner"])
            near_home_or_prey = (
                dist((e["x"], e["y"]), self.home) <= 5
                or (evx >= 0 and dist((e["x"], e["y"]), (evx, evy)) <= 3)
            )
            for r in reach(e):
                if enemy_hp_left[e["id"]] <= 0:
                    break
                my_dmg = self.atk_dmg(r["cls"])
                ehp_rem = enemy_hp_left[e["id"]]
                finishes = ehp_rem <= my_dmg
                healthy = r["hp"] > retaliation * 2 or finishes or (e["cls"] != "STANDARD" and r["hp"] > retaliation)
                if r["cls"] == "STANDARD" and healthy and (r["cargo"] <= 45 or near_home_or_prey or ehp_rem <= my_dmg * 2):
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

        # ---- Phase 5: Miners & Elimination Hunter-Raiders (STANDARD)
        stationary_carriers = [
            c for c in self.my_rovers
            if c["cls"] == "CARRIER" and c["id"] not in moved_set and c["cargo"] < self.cargo_cap("CARRIER")
        ]
        carrier_room_left = {c["id"]: self.cargo_cap("CARRIER") - c["cargo"] for c in stationary_carriers}
        workers = sorted(
            (r for r in self.my_rovers if r["id"] not in acted),
            key=lambda r: (0 if r["cargo"] >= self.cargo_cap(r["cls"]) else 1, home_dist[r["idx"]], -r["cargo"]),
        )

        # Designate up to 2 healthy Raiders closest to prey vault to break defense & hold (evx, evy)
        designated_raider_ids = set()
        patrol_reserved = [False] * self.N
        raider_assigned = ev_idx >= 0 and any(mr["cls"] == "STANDARD" and mr["idx"] == ev_idx for mr in self.my_rovers)
        if siege_ready and ev_idx >= 0:
            raider_cands = []
            std_cap = self.cargo_cap("STANDARD")
            for mr in self.my_rovers:
                if mr["id"] in acted or mr["stuck"] or mr["cls"] != "STANDARD":
                    continue
                if mr["hp"] <= turret_dmg * 3 + 12 or mr["cargo"] >= std_cap:
                    continue
                if prey_bank >= min_spawn and std_cap - mr["cargo"] < min(20, raid_rate):
                    continue
                raider_cands.append((abs(mr["x"] - evx) + abs(mr["y"] - evy), mr["id"]))
            raider_cands.sort()
            slots = 1 if raider_assigned else 2
            for _, rid in raider_cands[:slots]:
                designated_raider_ids.add(rid)

        for r in workers:
            if r["id"] in acted:
                continue
            ri = r["idx"]
            cls = r["cls"]
            cap = self.cargo_cap(cls)
            rate = self.mine_rate(cls)
            room = cap - r["cargo"]

            # Survival retreat for battered rovers & raiders under turret/combat fire
            local_threat = threat_at[ri] + (turret_dmg if prey_turret_zone[ri] else 0)
            low_hp_std = (
                cls == "STANDARD"
                and (r["hp"] < r["max_hp"] * LOW_HP_FRAC or (prey_turret_zone[ri] and r["hp"] <= turret_dmg * 2 + 10))
                and r["hp"] <= local_threat * 2
            )
            if local_threat > 0 and (
                low_hp_std or (cls != "STANDARD" and (r["hp"] <= local_threat * 2 or r["cargo"] >= 18 or local_threat >= 20))
            ):
                if go_home(r):
                    continue
                for dname, ni in self.adj4[ri]:
                    if self.tile[ni] not in ("#", "H") and not blocked_mask[ni] and not in_turret[ni] and threat_at[ni] < threat_at[ri]:
                        move_by_dir(r, dname)
                        break
                if r["id"] in acted:
                    continue

            # Park on prey's vault to steal raid_rate and block opponent spawns
            if (
                cls == "STANDARD"
                and ri == ev_idx
                and prey_idx >= 0
                and r["hp"] > turret_dmg * 2 + 10
                and ((prey_bank > 0 and room > 0) or prey_bank < min_spawn or threat_at[ri] == 0)
            ):
                if not (room <= 0 and prey_bank >= min_spawn):
                    acted.add(r["id"])
                    raider_assigned = True
                    continue

            # Hand off cargo to stationary Carrier
            if cls == "MINER" and r["cargo"] >= min(cap, max(20, rate * 2)):
                buddy = next(
                    (
                        c for c in stationary_carriers
                        if dist((r["x"], r["y"]), (c["x"], c["y"])) <= xfer_range
                        and carrier_room_left.get(c["id"], 0) >= min(20, r["cargo"])
                    ),
                    None,
                )
                if buddy is not None:
                    cmds.append(f"T {r['id']} {buddy['id']}")
                    carrier_room_left[buddy["id"]] = max(0, carrier_room_left.get(buddy["id"], 0) - r["cargo"])
                    acted.add(r["id"])
                    continue

            is_designated_raider = r["id"] in designated_raider_ids
            if r["cargo"] >= cap or (not is_designated_raider and r["cargo"] > 0 and room < max(3, int(rate * 0.55))):
                if go_home(r):
                    continue

            avoid_d = danger_mask if cls != "STANDARD" else None
            can_enter_prey_turret = (
                cls == "STANDARD"
                and siege_ready
                and r["hp"] > turret_dmg * 3 + 12
                and ((room > 0 or prey_bank < min_spawn) if is_designated_raider else r["cargo"] < int(cap * 0.85))
            )
            unit_turret_mask = in_other_turret if can_enter_prey_turret else in_turret
            soft_turret = prey_turret_zone if can_enter_prey_turret else None

            if past_budget():
                if not r["stuck"] and r["cargo"] > 0 and go_home(r):
                    continue
                if rate > 0 and room > 0 and self.ore[ri] > 0:
                    cmds.append(f"X {r['id']}")
                    acted.add(r["id"])
                continue

            pf = self.path_field(ri, blocked_mask, unit_turret_mask, avoid_d, soft_turret)

            # Vanguard Raiders drive straight onto prey's vault (or clear blockers on ev_idx)
            if not r["stuck"] and is_designated_raider and ev_idx >= 0 and can_enter_prey_turret:
                if not raider_assigned and not blocked_mask[ev_idx] and self.tile[ev_idx] not in ("#", "H"):
                    if pick_from_scores(r, [(ev_idx, 340.0)], pf):
                        raider_assigned = True
                        continue
                elif blocked_mask[ev_idx]:
                    adj_vault = [
                        (ni, 310.0)
                        for _, ni in self.adj4[ev_idx]
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not unit_turret_mask[ni]
                    ]
                    if adj_vault and pick_from_scores(r, adj_vault, pf):
                        continue

            if not r["stuck"] and room > 0 and coin_cells:
                c_rad = 4 if (cls == "STANDARD" and hunt_ready) else 12
                coin_sc = [
                    (ci, min(self.coins[ci], room) * 5.0)
                    for ci in coin_cells
                    if not blocked_mask[ci] and not coin_reserved[ci]
                    and (avoid_d is None or not avoid_d[ci])
                    and dist((r["x"], r["y"]), self.xy(ci)) <= c_rad
                ]
                if pick_from_scores(r, coin_sc, pf, mark_coin=True):
                    continue

            # Local base defense even before full hunt_ready
            if not r["stuck"] and cls == "STANDARD" and prey_threatening and r["cargo"] < int(cap * 0.75) and r["hp"] >= r["max_hp"] * LOW_HP_FRAC:
                def_sc = []
                for e in self.enemies:
                    if abs(e["x"] - hx) + abs(e["y"] - hy) > 10:
                        continue
                    for _, ni in self.adj4[e["idx"]]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni]:
                            def_sc.append((ni, 180.0 + e["cargo"] * 2.0))
                if def_sc and pick_from_scores(r, def_sc, pf):
                    continue

            # Elimination Nature: hunt visible prey, track sightings, seize vault, sweep survivors
            if not r["stuck"] and cls == "STANDARD" and hunt_ready and r["cargo"] < int(cap * 0.85) and r["hp"] >= r["max_hp"] * LOW_HP_FRAC:
                hunt_sc = []
                for e in self.enemies:
                    if unit_turret_mask[e["idx"]]:
                        continue
                    is_prey = 1 if e["owner"] == prey_idx else 0
                    cls_val = 90 if e["cls"] == "MINER" else (65 if e["cls"] == "CARRIER" else 35)
                    base_hunt = float(165 + is_prey * 75 + cls_val + e["cargo"] * 3 + max(0, e["max_hp"] - e["hp"]))
                    for _, ni in self.adj4[e["idx"]]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not unit_turret_mask[ni]:
                            hunt_sc.append((ni, base_hunt))
                if hunt_sc and pick_from_scores(r, hunt_sc, pf):
                    continue

                if self.enemy_sightings:
                    sight_sc = []
                    for sx, sy, _, _, s_cargo, t_seen in self.enemy_sightings.values():
                        si = sy * self.W + sx
                        if not blocked_mask[si] and self.tile[si] not in ("#", "H") and not unit_turret_mask[si]:
                            sight_sc.append((si, float(135 + s_cargo * 2 - (self.turn - t_seen) * 6)))
                    if sight_sc and pick_from_scores(r, sight_sc, pf):
                        continue

                if (
                    can_enter_prey_turret
                    and not raider_assigned
                    and ev_idx >= 0
                    and not blocked_mask[ev_idx]
                    and self.tile[ev_idx] not in ("#", "H")
                    and (prey_bank > 0 or not self.enemies)
                ):
                    if pick_from_scores(r, [(ev_idx, 260.0)], pf):
                        raider_assigned = True
                        continue

                if raider_assigned or prey_bank < min_spawn or siege_ready:
                    if frontier_cells:
                        dist_arr, first_dir = pf
                        best_f_idx = None
                        best_f_val = -INF
                        for fi, unk, _ in frontier_cells:
                            if blocked_mask[fi] or unit_turret_mask[fi] or patrol_reserved[fi]:
                                continue
                            d = dist_arr[fi]
                            if d >= INF or first_dir[fi] is None:
                                continue
                            fx, fy = fi % self.W, fi // self.W
                            near_enemy_side = max(0, 40 - (abs(fx - evx) + abs(fy - evy))) if evx >= 0 else 0
                            v = (65.0 + unk * 10.0 + near_enemy_side) / (d + 2)
                            if v > best_f_val:
                                best_f_val = v
                                best_f_idx = fi
                        if best_f_idx is not None:
                            patrol_reserved[best_f_idx] = True
                            if move_by_dir(r, first_dir[best_f_idx]):
                                continue

                    dist_arr, first_dir = pf
                    best_s_idx = None
                    best_s_val = -INF
                    for ci in range(self.N):
                        if blocked_mask[ci] or patrol_reserved[ci] or unit_turret_mask[ci]:
                            continue
                        t = self.tile[ci]
                        if t in ("#", "H", "?") or dist_arr[ci] >= INF or first_dir[ci] is None:
                            continue
                        age = self.turn - self.last_seen_turn[ci]
                        if age < 6:
                            continue
                        x, y = ci % self.W, ci // self.W
                        near_enemy_side = max(0, 30 - (abs(x - evx) + abs(y - evy))) if evx >= 0 else 0
                        sc = age * 3.5 + near_enemy_side + (15.0 if self.ore[ci] > 0 else 0.0)
                        v = sc / (dist_arr[ci] + 2)
                        if v > best_s_val:
                            best_s_val = v
                            best_s_idx = ci
                    if best_s_idx is not None and best_s_val > 0:
                        patrol_reserved[best_s_idx] = True
                        if move_by_dir(r, first_dir[best_s_idx]):
                            continue

                if ev_idx >= 0:
                    siege_ring = []
                    for dy in range(-4, 5):
                        ny = evy + dy
                        if not (0 <= ny < self.H):
                            continue
                        for dx in range(-4, 5):
                            nx = evx + dx
                            md = abs(dx) + abs(dy)
                            if 0 <= nx < self.W and 0 < md <= 4:
                                ci = ny * self.W + nx
                                if not blocked_mask[ci] and self.tile[ci] not in ("#", "H") and not unit_turret_mask[ci]:
                                    siege_ring.append((ci, float(140 - md * 12)))
                    if siege_ring and pick_from_scores(r, siege_ring, pf):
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

            if frontier_cells:
                exp_sc = [
                    (fi, 28.0 + unk * 9.0 - cd * 0.45)
                    for fi, unk, cd in frontier_cells
                    if not blocked_mask[fi] and (avoid_d is None or not avoid_d[fi])
                ]
                if pick_from_scores(r, exp_sc, pf):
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
                    pe = self.portals.get(ni)
                    if not blocked_mask[ni] and (pe is None or not blocked_mask[pe]):
                        move_by_dir(r, dname)
                    elif pe is None:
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
            self.choose_team_actions(
                spawn_blocked,
                home_dist,
                in_turret,
                ore_cells,
                coin_cells,
                len(frontier_cells),
                prey_idx,
                prey_bank,
                prey_armor_lv,
                prey_weapon_lv,
                drainable,
                bank=bank,
            )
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
    title: "Persistent Fog-of-War & Sighting Tracker",
    summary: "Retains terrain, ore, coins, known mines, portal exits, tile freshness, and fleeing enemy sightings across turns.",
    details: [
      "Marks every stepped cell, sensor radius, and R-scan sweep as verified safe while logging last_seen_turn per tile.",
      "Caches last-seen enemy positions up to 12 turns so hunters pursue retreating targets into fog-of-war."
    ]
  },
  {
    id: "pathing",
    title: "Portal-Exact, Oil & Siege Pathfinding",
    summary: "Bucketed Dijkstra shortest-time routing matching exact engine portal warps, oil delays, and selective turret entry.",
    details: [
      "Resolves portal entry -> partner warp landings atomically without false standing-portal firstDir bugs.",
      "Enables healthy STANDARD Vanguard Raiders to bypass prey vault turret masks while all workers avoid turret zones."
    ]
  },
  {
    id: "eliminator",
    title: "Eliminator Nature: Vault Siege & Raid",
    summary: "Targets the weakest alive rival (prey_idx) to drain their bank (25/turn), block respawns, and sweep survivors.",
    details: [
      "Dispatches up to 2 healthy STANDARD Raiders onto the enemy vault tile to siphon coins and deny Step-10 spawns.",
      "Sweeps unseen frontier and stale cells once siege_ready so lone hidden enemy rovers cannot escape elimination."
    ]
  },
  {
    id: "combat",
    title: "Focus-Fire Kills & Survival Retreat",
    summary: "Two-pass focus-fire combat guarantees lethal takedowns first, then chips safely without overkill.",
    details: [
      "Pass 1A coordinates multi-rover lethal damage prioritized by cost, carried cargo, prey ownership, and vault proximity.",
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
    title: "Miner Core -> Weapon/Armor Surge",
    summary: "Builds a 3-5 MINER + DRILL 1 eco engine, then accelerates WEAPON/ARMOR upgrades and STANDARD hunter squads.",
    details: [
      "Tracks disappeared rovers (losses) and enemy combat levels to cap Lv3 combat upgrades strictly when contested.",
      "Enforces a strict endgame return cutoff and bank-floor safeguard on depleted maps."
    ]
  }
];

export const IGRIS_PY_SOURCE = String.raw`#!/usr/bin/env python3
"""Code Conquest — Igris (70% Armor Lv.3 Vanguard) Pure-Python bot (stdlib only)."""
import sys
import time
from collections import deque

DIRS = {"N": (0, -1), "E": (1, 0), "S": (0, 1), "W": (-1, 0)}
DIR_LIST = [("N", 0, -1), ("E", 1, 0), ("S", 0, 1), ("W", -1, 0)]
UPGRADES = ["CARGO", "DRILL", "ARMOR", "WEAPON", "SENSOR"]
INF = 10**9

# Igris signature tuning: 70% Armor Lv.3 focus & 70% armored STANDARD vanguard
ARMOR_TARGET_SHARE = 0.70
ARMOR_MAX_LV = 3
LOW_HP_FRAC = 0.30          # tank up to 70% of armored HP before falling back
ARMOR_SAVE_RESERVE = 60
COMBAT_UP_RESERVE = 110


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


class IgrisBot:
    nature = "ELIMINATOR"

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
        self.last_seen_turn = [-1] * self.N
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
        self.enemy_sightings = {}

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

        visible_now = set()
        for _ in range(int(next(it).split()[1])):
            x, y, t, o, c = next(it).split()
            i = int(y) * self.W + int(x)
            visible_now.add(i)
            self.last_seen_turn[i] = self.turn
            self.tile[i] = t
            self.ore[i] = int(o)
            self.coins[i] = int(c)
            if t in ("#", "~", "P"):
                self.safe[i] = True
            elif t == "H":
                self.safe[i] = False

        visible_enemy_ids = {e["id"] for e in self.enemies}
        for eid in list(self.enemy_sightings.keys()):
            sx, sy, s_owner, _, _, turn_seen = self.enemy_sightings[eid]
            si = sy * self.W + sx
            if (
                self.players.get(s_owner, {}).get("alive", 0) != 1
                or self.turn - turn_seen > 12
                or (si in visible_now and eid not in visible_enemy_ids)
            ):
                del self.enemy_sightings[eid]
        for e in self.enemies:
            self.enemy_sightings[e["id"]] = (
                e["x"],
                e["y"],
                e["owner"],
                e["cls"],
                e["cargo"],
                self.turn,
            )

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
    def alive_enemy_vaults(self, skip_player=None):
        return [
            v for p, v in self.vaults.items()
            if p != self.me and p != skip_player and self.players.get(p, {}).get("alive", 0) == 1
        ]

    def turret_mask(self, skip_player=None):
        mask = [False] * self.N
        tr = self.cfg["turret_range"]
        for vx, vy in self.alive_enemy_vaults(skip_player):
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
                    if soft_mask is not None and soft_mask[land]:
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

    # ------------------------------------------------------------------ 70% ARMOR + 30% win-required utility
    def choose_team_actions(
        self,
        spawn_blocked,
        home_dist,
        in_turret,
        ore_cells,
        coin_cells,
        frontier_count,
        prey_idx,
        prey_bank,
        prey_armor_lv,
        prey_weapon_lv,
        drainable,
        bank=None,
        hunt_ready=False,
        siege_ready=False,
    ):
        team_cmds = []
        rem = self.max_turns - self.turn
        if bank is None:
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

        # 1. Upgrades: 70% ARMOR core + 30% adaptive CARGO/DRILL/WEAPON/SENSOR (pick whichever is required to win)
        chosen_upgrade = None
        max_lv = self.cfg["max_level"]
        drill_lv = self.level("DRILL")
        cargo_lv = self.level("CARGO")
        armor_lv = self.level("ARMOR")
        weapon_lv = self.level("WEAPON")
        sensor_lv = self.level("SENSOR")
        armor_cap = min(ARMOR_MAX_LV, max_lv)

        enemy_max_armor_lv = 0
        enemy_max_weapon_lv = 0
        enemy_max_drill_lv = 0
        enemy_max_cargo_lv = 0
        enemy_max_sensor_lv = 0
        for q, pl in self.players.items():
            if q == self.me or pl.get("alive", 0) != 1:
                continue
            lvs = pl["levels"]
            if lvs.get("ARMOR", 0) > enemy_max_armor_lv:
                enemy_max_armor_lv = lvs.get("ARMOR", 0)
            if lvs.get("WEAPON", 0) > enemy_max_weapon_lv:
                enemy_max_weapon_lv = lvs.get("WEAPON", 0)
            if lvs.get("DRILL", 0) > enemy_max_drill_lv:
                enemy_max_drill_lv = lvs.get("DRILL", 0)
            if lvs.get("CARGO", 0) > enemy_max_cargo_lv:
                enemy_max_cargo_lv = lvs.get("CARGO", 0)
            if lvs.get("SENSOR", 0) > enemy_max_sensor_lv:
                enemy_max_sensor_lv = lvs.get("SENSOR", 0)

        known_hazards = sum(1 for t in self.tile if t == "H")

        def spent_up_cost(lv):
            return sum(self.upgrade_cost(k) for k in range(1, lv + 1))

        util_spent = (
            spent_up_cost(cargo_lv)
            + spent_up_cost(drill_lv)
            + spent_up_cost(weapon_lv)
            + spent_up_cost(sensor_lv)
        )
        armor_target_total_spend = spent_up_cost(armor_cap)
        util_budget_30 = max(
            300,
            round(armor_target_total_spend * (1.0 - ARMOR_TARGET_SHARE) / ARMOR_TARGET_SHARE),
        )

        def score_utility():
            out = []
            if rem < 35:
                return out

            # DRILL: income acceleration required to out-mine or fund armored army
            if drill_lv < max_lv:
                up_cost = self.upgrade_cost(drill_lv + 1)
                mine_bonus = (
                    counts["MINER"] * (self.cfg["up_mine"] * self.stat("MINER", "mine") / 100.0)
                    + counts["STANDARD"] * (self.cfg["up_mine"] * self.stat("STANDARD", "mine") / 100.0)
                    + counts["SCOUT"] * (self.cfg["up_mine"] * self.stat("SCOUT", "mine") / 100.0)
                )
                est_gain = rem * 0.40 * mine_bonus
                if (est_gain > up_cost * 1.2 or (drill_lv == 0 and (counts["MINER"] >= 2 or n_rovers >= 4))) and (
                    total_ore >= up_cost * 1.2 or rem >= 110
                ):
                    sc = (
                        (est_gain / max(1, up_cost)) * 95.0
                        + (150.0 if (drill_lv == 0 and counts["MINER"] >= 2) else 0.0)
                        + max(0, enemy_max_drill_lv - drill_lv) * 75.0
                        + (50.0 if (total_ore >= 1800 and counts["MINER"] >= 3) else 0.0)
                        + (25.0 if (median_ore_d <= 7 and total_ore >= 1200) else 0.0)
                    )
                    out.append(("DRILL", sc, up_cost))

            # CARGO: hauling capacity required on long routes, eco races, or vault raids
            if cargo_lv < max_lv and rem >= 45 and n_rovers >= 4:
                up_cost = self.upgrade_cost(cargo_lv + 1)
                trip_rate = max(1.0, (rem / max(12, median_ore_d * 2 + 4)) * 0.78)
                est_cargo = (
                    counts["MINER"] * (self.cfg["up_cargo"] * self.stat("MINER", "cargo") / 100.0)
                    + counts["STANDARD"] * (self.cfg["up_cargo"] * self.stat("STANDARD", "cargo") / 100.0)
                    + counts["CARRIER"] * (self.cfg["up_cargo"] * self.stat("CARRIER", "cargo") / 100.0)
                ) * trip_rate
                if (
                    est_cargo > up_cost * 1.25
                    and (total_ore >= up_cost * 1.3 or prey_bank >= 400)
                    and (median_ore_d >= 5 or enemy_max_cargo_lv > cargo_lv or armor_lv >= armor_cap)
                ):
                    sc = (
                        (est_cargo / max(1, up_cost)) * 85.0
                        + ((60.0 + min(60, (median_ore_d - 5) * 12)) if median_ore_d >= 6 else 0.0)
                        + max(0, enemy_max_cargo_lv - cargo_lv) * 70.0
                        + (40.0 if (siege_ready and prey_bank >= 400) else 0.0)
                    )
                    out.append(("CARGO", sc, up_cost))

            # WEAPON: lethal focus-fire edge when fighting or matching enemy combat tech
            if weapon_lv < max_lv and rem >= 38 and (counts["STANDARD"] >= 2 or self.combat_pressure >= 3.0):
                up_cost = self.upgrade_cost(weapon_lv + 1)
                if (
                    self.combat_pressure >= 2.0
                    or enemy_max_weapon_lv > weapon_lv
                    or enemy_max_armor_lv >= 1
                    or armor_lv >= 2
                    or siege_ready
                    or self.losses >= 1
                ):
                    sc = (
                        counts["STANDARD"] * 13.0
                        + self.combat_pressure * 18.0
                        + self.losses * 20.0
                        + max(0, enemy_max_weapon_lv - weapon_lv) * 100.0
                        + max(0, enemy_max_armor_lv - weapon_lv) * 55.0
                        + (50.0 if (siege_ready or hunt_ready) else 0.0)
                        - up_cost * 0.10
                    )
                    out.append(("WEAPON", sc, up_cost))

            # SENSOR: vision + mine detection when fog, hazards, or hidden prey block victory
            sensor_cap = min(2, max_lv) if self.N >= 900 else min(1, max_lv)
            if sensor_lv < sensor_cap and rem >= 65 and n_rovers >= 4:
                up_cost = self.upgrade_cost(sensor_lv + 1)
                if sensor_lv == 0:
                    if (
                        frontier_count >= 16
                        or enemy_max_sensor_lv > 0
                        or known_hazards >= 2
                        or self.cfg.get("hazard_pct", 0) >= 3
                        or (prey_idx >= 0 and not self.enemies and self.turn >= 35)
                    ):
                        sc = (
                            min(100.0, frontier_count * 1.4)
                            + (45.0 if self.cfg.get("hazard_pct", 0) >= 3 else 0.0)
                            + known_hazards * 10.0
                            + (80.0 if enemy_max_sensor_lv > 0 else 0.0)
                            + (55.0 if (prey_idx >= 0 and not self.enemies and self.turn >= 35) else 0.0)
                            - up_cost * 0.14
                        )
                        out.append(("SENSOR", sc, up_cost))
                elif (
                    self.N >= 900
                    and armor_lv >= armor_cap
                    and bank >= up_cost + 400
                    and (enemy_max_sensor_lv >= 2 or frontier_count >= 24)
                ):
                    sc = 40.0 + (75.0 if enemy_max_sensor_lv >= 2 else 0.0) + min(50.0, float(frontier_count)) - up_cost * 0.15
                    out.append(("SENSOR", sc, up_cost))

            out.sort(key=lambda item: item[1], reverse=True)
            return out

        util_candidates = score_utility()
        best_util = util_candidates[0] if util_candidates else None
        best_lv1_util = next((u for u in util_candidates if self.level(u[0]) == 0), None)

        # Step 1: Early DRILL Lv1 seed so miners rapidly fund 70% ARMOR Lv3
        if (
            drill_lv == 0
            and max_lv >= 1
            and rem >= 55
            and (counts["MINER"] >= 2 or counts["MINER"] + counts["STANDARD"] >= 4)
            and self.combat_pressure < 6.0
        ):
            up_cost = self.upgrade_cost(1)
            if bank >= up_cost:
                chosen_upgrade = "DRILL"

        # Step 2: 70% ARMOR Lv1->Lv2->Lv3 core with 30% adaptive win-required Lv1 utility window
        if (
            chosen_upgrade is None
            and armor_lv < armor_cap
            and rem >= 35
            and (counts["MINER"] >= 2 or n_rovers >= 3 or self.combat_pressure >= 3.0)
        ):
            armor_cost = self.upgrade_cost(armor_lv + 1)
            armor_reserve = 0 if rem < 65 else (35 if counts["MINER"] >= 3 else ARMOR_SAVE_RESERVE)
            picked_util = best_lv1_util if best_lv1_util is not None else best_util
            picked_lv = self.level(picked_util[0]) if picked_util is not None else 99
            can_use_30_util = (
                picked_util is not None
                and (picked_lv == 0 or picked_util[1] >= 165.0)
                and util_spent + picked_util[2] <= util_budget_30
                and bank >= picked_util[2] + 45
            )
            want_emergency_weapon_before_armor2 = (
                can_use_30_util
                and armor_lv == 1
                and picked_util[0] == "WEAPON"
                and weapon_lv == 0
                and enemy_max_weapon_lv >= 1
                and counts["STANDARD"] >= 3
            )

            if bank >= armor_cost + armor_reserve and not want_emergency_weapon_before_armor2:
                chosen_upgrade = "ARMOR"
            elif (
                can_use_30_util
                and picked_util[1] >= 115.0
                and not (armor_lv == 2 and bank >= int(armor_cost * 0.78))
            ):
                chosen_upgrade = picked_util[0]
            elif want_emergency_weapon_before_armor2:
                chosen_upgrade = "WEAPON"

        # Step 3: Post-ARMOR Lv3 — invest in whichever of CARGO/DRILL/WEAPON/SENSOR is required to win
        if chosen_upgrade is None and armor_lv >= armor_cap and best_util is not None and best_util[1] > 20.0:
            reserve = 95 if best_util[0] == "WEAPON" else (240 if best_util[0] == "SENSOR" else 75)
            if bank >= best_util[2] + reserve:
                chosen_upgrade = best_util[0]

        # 2. Spawns: Adaptive 3-4 MINER + 1 SCOUT core, then ~70% armored STANDARD vanguard
        chosen_spawn = None
        queued_near_home = sum(
            1 for r in self.my_rovers
            if r["cargo"] > 0 and abs(r["x"] - hx) + abs(r["y"] - hy) > dr and home_dist[r["idx"]] <= 7
        )
        target_miners = 4 if (total_ore >= 3000 and counts["STANDARD"] >= 4) else 3
        if not spawn_blocked and n_rovers < max_rovers and queued_near_home < 6:
            max_useful = max(
                4,
                min(max_rovers, (total_ore + frontier_count * 28) // 140 + 3 + (6 if prey_idx >= 0 else 0)),
            )

            def est_payback(cls_name):
                c_cost = self.cost(cls_name)
                if cls_name == "CARRIER":
                    far_miners = sum(
                        1 for r in self.my_rovers
                        if r["cls"] == "MINER" and 7 <= home_dist[r["idx"]] < INF
                    )
                    if far_miners < 3 or counts["CARRIER"] * 3 >= counts["MINER"] or counts["CARRIER"] >= 4 or far_ore < 450:
                        return -1.0
                    cap = self.cargo_cap("CARRIER")
                    cycle = max(15, median_ore_d * 2 + 4)
                    return max(0.0, (rem - 10) / cycle) * cap * 0.7 - c_cost

                rate = max(1, self.mine_rate(cls_name))
                cap = self.cargo_cap(cls_name)
                mine_turns = (cap + rate - 1) // rate
                travel = max(3, nearest_ore_d + n_rovers // 7)
                usable = rem - 3
                std_allowed_on_depleted = cls_name == "STANDARD" and prey_idx >= 0 and rem >= 50 and bank >= 160
                if usable <= travel + 4 or (total_ore < 110 and frontier_count == 0 and not std_allowed_on_depleted):
                    return -1.0
                exp = (usable / (2 * travel + mine_turns)) * cap * 0.85
                if cls_name == "SCOUT":
                    exp += (135.0 if (counts["SCOUT"] == 0 and rem >= 80) else 0.0) + nearby_coins * 0.5
                if cls_name == "STANDARD" and rem >= 40 and counts["MINER"] >= 2 and (total_ore >= 120 or bank >= 180):
                    exp += 85.0 + armor_lv * 22.0 + (65.0 if drainable else 0.0)
                return exp - c_cost

            candidates = []
            if counts["SCOUT"] == 0 and rem >= 85 and n_rovers < max_useful:
                candidates.append(("SCOUT", est_payback("SCOUT") + 145.0))

            if n_rovers < max_useful:
                miner_sc = est_payback("MINER")
                std_sc = est_payback("STANDARD")
                carrier_sc = est_payback("CARRIER")
                if counts["MINER"] < target_miners:
                    miner_sc += 130.0
                else:
                    # Target ~70% of post-core fleet as heavy-armored STANDARD knights
                    eco_units = counts["MINER"] + counts["CARRIER"] + counts["SCOUT"]
                    desired_std_70 = max(6, round(eco_units * (ARMOR_TARGET_SHARE / (1.0 - ARMOR_TARGET_SHARE))))
                    target_army = min(18, desired_std_70 + armor_lv)
                    keep_late_floor = rem < 60 and counts["STANDARD"] >= 6 and bank < 220
                    if counts["STANDARD"] < target_army and not keep_late_floor and (total_ore >= 110 or bank >= 180):
                        std_sc += 165.0 + armor_lv * 25.0 + (35.0 if self.combat_pressure >= 3.0 else 0.0)
                    if counts["MINER"] >= 4:
                        miner_sc -= 50.0
                candidates.append(("MINER", miner_sc))
                candidates.append(("STANDARD", std_sc))
                candidates.append(("CARRIER", carrier_sc))

            if 8 <= rem < 45 and nearby_coins >= 95:
                candidates.append(("SCOUT", nearby_coins - self.cost("SCOUT")))

            if candidates:
                candidates.sort(key=lambda item: item[1], reverse=True)
                best_cls, best_sc = candidates[0]
                min_margin = 20 if rem >= 65 else 45
                if best_sc >= min_margin and bank >= self.cost(best_cls):
                    chosen_spawn = best_cls

        # Reserve funds to snap-buy ARMOR Lv2 / Lv3 once eco core + 2 knights exist
        if (
            chosen_upgrade is None
            and chosen_spawn is not None
            and chosen_spawn != "MINER"
            and armor_lv < armor_cap
            and counts["MINER"] >= target_miners
            and counts["STANDARD"] >= 2
            and rem >= 45
        ):
            needed_armor_cost = self.upgrade_cost(armor_lv + 1)
            if bank >= int(needed_armor_cost * 0.65) and bank < needed_armor_cost + 50:
                chosen_spawn = None

        if chosen_upgrade is not None:
            up_cost = self.upgrade_cost(self.level(chosen_upgrade) + 1)
            if chosen_spawn is not None and bank < up_cost + self.cost(chosen_spawn):
                if chosen_upgrade == "ARMOR" or (chosen_upgrade == "DRILL" and counts["MINER"] + counts["STANDARD"] >= 3):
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
        turret_dmg = self.cfg.get("turret_damage", 10)
        raid_rate = self.cfg.get("raid_rate", 25)
        min_spawn = min(self.cost(c) for c in ("STANDARD", "MINER", "CARRIER", "SCOUT"))
        hx, hy = self.home

        prey_idx = -1
        prey_score = INF
        for q, pl in self.players.items():
            if q == self.me or pl.get("alive", 0) != 1:
                continue
            vx, vy = self.vaults[q]
            lvs = pl["levels"]
            sc = pl["bank"] + lvs.get("ARMOR", 0) * 150 + lvs.get("WEAPON", 0) * 170 + dist((hx, hy), (vx, vy)) * 2
            if sc < prey_score:
                prey_score = sc
                prey_idx = q

        prey_bank = self.players[prey_idx]["bank"] if prey_idx >= 0 else INF
        evx, evy = self.vaults[prey_idx] if prey_idx >= 0 else (-1, -1)
        ev_idx = evy * self.W + evx if prey_idx >= 0 else -1
        prey_armor_lv = self.level("ARMOR", prey_idx) if prey_idx >= 0 else 0
        prey_weapon_lv = self.level("WEAPON", prey_idx) if prey_idx >= 0 else 0

        in_turret = self.turret_mask()
        in_other_turret = self.turret_mask(prey_idx) if prey_idx >= 0 else in_turret
        prey_turret_zone = [False] * self.N
        if prey_idx >= 0:
            tr = self.cfg["turret_range"]
            for dy in range(-tr, tr + 1):
                ny = evy + dy
                if not (0 <= ny < self.H):
                    continue
                rem_dx = tr - abs(dy)
                for dx in range(-rem_dx, rem_dx + 1):
                    nx = evx + dx
                    if 0 <= nx < self.W:
                        prey_turret_zone[ny * self.W + nx] = True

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

        counts = {"STANDARD": 0, "MINER": 0, "CARRIER": 0, "SCOUT": 0}
        for r in self.my_rovers:
            counts[r["cls"]] += 1
        n_rovers = len(self.my_rovers)
        armor_lv = self.level("ARMOR")
        weapon_lv = self.level("WEAPON")

        prey_threatening = any(abs(e["x"] - hx) + abs(e["y"] - hy) <= 10 for e in self.enemies)
        core_eco_ready = counts["MINER"] >= 3 or (self.turn >= 45 and n_rovers >= 5)
        hunt_ready = prey_idx >= 0 and (core_eco_ready or (prey_bank < min_spawn and self.turn >= 30 and counts["STANDARD"] >= 3))
        healthy_std_count = sum(
            1 for r in self.my_rovers if r["cls"] == "STANDARD" and r["hp"] > turret_dmg * 3 + 12
        )
        drainable = prey_bank <= max(700, rem * raid_rate * 1.4)
        siege_ready = (
            prey_idx >= 0
            and core_eco_ready
            and (
                (healthy_std_count >= 3 and (armor_lv >= 2 or weapon_lv >= 1 or counts["STANDARD"] >= 5))
                or (prey_bank < 200 and healthy_std_count >= 2 and self.turn >= 30)
                or (healthy_std_count >= 3 and (armor_lv > prey_armor_lv or weapon_lv > prey_weapon_lv) and self.turn >= 35)
            )
        )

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

        sorted_enemies = sorted(
            self.enemies,
            key=lambda e: -(
                self.cost(e["cls"])
                + e["cargo"] * 2
                + (50 if e["owner"] == prey_idx else 0)
                + (120 if dist((e["x"], e["y"]), self.home) <= 6 else 0)
            ),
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

        # Pass 1B: Armor-backed aggressive trades
        for e in sorted((x for x in self.enemies if enemy_hp_left[x["id"]] > 0), key=lambda x: enemy_hp_left[x["id"]]):
            retaliation = self.atk_dmg(e["cls"], e["owner"])
            near_home_or_prey = (
                dist((e["x"], e["y"]), self.home) <= 5
                or (evx >= 0 and dist((e["x"], e["y"]), (evx, evy)) <= 3)
            )
            for r in reach(e):
                if enemy_hp_left[e["id"]] <= 0:
                    break
                my_dmg = self.atk_dmg(r["cls"])
                ehp_rem = enemy_hp_left[e["id"]]
                finishes = ehp_rem <= my_dmg
                not_critically_low = r["hp"] >= r["max_hp"] * LOW_HP_FRAC or retaliation == 0
                healthy = finishes or (
                    not_critically_low
                    and (r["hp"] > retaliation * 1.5 or (e["cls"] != "STANDARD" and r["hp"] > retaliation))
                )
                if r["cls"] == "STANDARD" and healthy and (r["cargo"] <= 45 or near_home_or_prey or ehp_rem <= my_dmg * 2):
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

        # ---- Phase 5: Miners & Armored Vanguard Raiders (STANDARD)
        stationary_carriers = [
            c for c in self.my_rovers
            if c["cls"] == "CARRIER" and c["id"] not in moved_set and c["cargo"] < self.cargo_cap("CARRIER")
        ]
        carrier_room_left = {c["id"]: self.cargo_cap("CARRIER") - c["cargo"] for c in stationary_carriers}
        def worker_sort_key(r):
            cap = self.cargo_cap(r["cls"])
            tier = 0 if r["cargo"] >= cap else (1 if r["cargo"] >= int(cap * 0.7) else 2)
            return (tier, home_dist[r["idx"]], -r["cargo"])

        workers = sorted(
            (r for r in self.my_rovers if r["id"] not in acted),
            key=worker_sort_key,
        )

        designated_raider_ids = set()
        patrol_reserved = [False] * self.N
        raider_assigned = ev_idx >= 0 and any(mr["cls"] == "STANDARD" and mr["idx"] == ev_idx for mr in self.my_rovers)
        if siege_ready and ev_idx >= 0:
            raider_cands = []
            std_cap = self.cargo_cap("STANDARD")
            for mr in self.my_rovers:
                if mr["id"] in acted or mr["stuck"] or mr["cls"] != "STANDARD":
                    continue
                if mr["hp"] <= turret_dmg * 3 + 12 or mr["cargo"] >= std_cap:
                    continue
                if prey_bank >= min_spawn and std_cap - mr["cargo"] < min(20, raid_rate):
                    continue
                raider_cands.append((abs(mr["x"] - evx) + abs(mr["y"] - evy), mr["id"]))
            raider_cands.sort()
            slots = 1 if raider_assigned else 2
            for _, rid in raider_cands[:slots]:
                designated_raider_ids.add(rid)

        for r in workers:
            if r["id"] in acted:
                continue
            ri = r["idx"]
            cls = r["cls"]
            cap = self.cargo_cap(cls)
            rate = self.mine_rate(cls)
            room = cap - r["cargo"]

            local_threat = threat_at[ri] + (turret_dmg if prey_turret_zone[ri] else 0)
            low_hp_std = (
                cls == "STANDARD"
                and (
                    r["hp"] < r["max_hp"] * LOW_HP_FRAC
                    or (prey_turret_zone[ri] and r["hp"] <= turret_dmg * 2 + 10 and r["hp"] <= local_threat * 2)
                )
            )
            if local_threat > 0 and (
                low_hp_std or (cls != "STANDARD" and (r["hp"] <= local_threat * 2 or r["cargo"] >= 18 or local_threat >= 20))
            ):
                if go_home(r):
                    continue
                for dname, ni in self.adj4[ri]:
                    if self.tile[ni] not in ("#", "H") and not blocked_mask[ni] and not in_turret[ni] and threat_at[ni] < threat_at[ri]:
                        move_by_dir(r, dname)
                        break
                if r["id"] in acted:
                    continue

            if (
                cls == "STANDARD"
                and ri == ev_idx
                and prey_idx >= 0
                and r["hp"] > turret_dmg * 2 + 10
                and ((prey_bank > 0 and room > 0) or prey_bank < min_spawn or threat_at[ri] == 0)
            ):
                if not (room <= 0 and prey_bank >= min_spawn):
                    acted.add(r["id"])
                    raider_assigned = True
                    continue

            if cls == "MINER" and r["cargo"] >= min(cap, max(20, rate * 2)):
                buddy = next(
                    (
                        c for c in stationary_carriers
                        if dist((r["x"], r["y"]), (c["x"], c["y"])) <= xfer_range
                        and carrier_room_left.get(c["id"], 0) >= min(20, r["cargo"])
                    ),
                    None,
                )
                if buddy is not None:
                    cmds.append(f"T {r['id']} {buddy['id']}")
                    carrier_room_left[buddy["id"]] = max(0, carrier_room_left.get(buddy["id"], 0) - r["cargo"])
                    acted.add(r["id"])
                    continue

            is_designated_raider = r["id"] in designated_raider_ids
            if r["cargo"] >= cap or (not is_designated_raider and r["cargo"] > 0 and room < max(3, int(rate * 0.55))):
                if go_home(r):
                    continue

            avoid_d = danger_mask if cls != "STANDARD" else None
            can_enter_prey_turret = (
                cls == "STANDARD"
                and siege_ready
                and r["hp"] > turret_dmg * 3 + 12
                and (room > 0 or prey_bank < min_spawn if is_designated_raider else r["cargo"] < int(cap * 0.85))
            )
            unit_turret_mask = in_other_turret if can_enter_prey_turret else in_turret
            soft_turret = prey_turret_zone if can_enter_prey_turret else None

            if past_budget():
                if not r["stuck"] and r["cargo"] > 0 and go_home(r):
                    continue
                if rate > 0 and room > 0 and self.ore[ri] > 0:
                    cmds.append(f"X {r['id']}")
                    acted.add(r["id"])
                continue

            pf = self.path_field(ri, blocked_mask, unit_turret_mask, avoid_d, soft_turret)

            if not r["stuck"] and is_designated_raider and ev_idx >= 0 and can_enter_prey_turret:
                if not raider_assigned and not blocked_mask[ev_idx] and self.tile[ev_idx] not in ("#", "H"):
                    if pick_from_scores(r, [(ev_idx, 340.0)], pf):
                        raider_assigned = True
                        continue
                elif blocked_mask[ev_idx]:
                    adj_vault = [
                        (ny * self.W + nx, 310.0)
                        for _, ni in self.adj4[ev_idx]
                        for nx, ny in [self.xy(ni)]
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not unit_turret_mask[ni]
                    ]
                    if adj_vault and pick_from_scores(r, adj_vault, pf):
                        continue

            if not r["stuck"] and room > 0 and coin_cells:
                max_coin_d = 4 if (cls == "STANDARD" and hunt_ready) else 12
                coin_sc = [
                    (ci, min(self.coins[ci], room) * 5.0)
                    for ci in coin_cells
                    if not blocked_mask[ci] and not coin_reserved[ci]
                    and (avoid_d is None or not avoid_d[ci])
                    and dist((r["x"], r["y"]), self.xy(ci)) <= max_coin_d
                ]
                if pick_from_scores(r, coin_sc, pf, mark_coin=True):
                    continue

            if not r["stuck"] and cls == "STANDARD" and prey_threatening and r["cargo"] < int(cap * 0.75) and r["hp"] >= r["max_hp"] * LOW_HP_FRAC:
                def_sc = []
                for e in self.enemies:
                    if abs(e["x"] - hx) + abs(e["y"] - hy) > 10:
                        continue
                    for _, ni in self.adj4[e["idx"]]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni]:
                            def_sc.append((ni, 180.0 + e["cargo"] * 2.0))
                if def_sc and pick_from_scores(r, def_sc, pf):
                    continue

            if not r["stuck"] and cls == "STANDARD" and hunt_ready and r["cargo"] < int(cap * 0.85) and r["hp"] >= r["max_hp"] * LOW_HP_FRAC:
                hunt_sc = []
                for e in self.enemies:
                    ei = e["idx"]
                    if unit_turret_mask[ei]:
                        continue
                    is_prey = e["owner"] == prey_idx
                    base_hunt = (
                        165.0
                        + (75.0 if is_prey else 0.0)
                        + (90.0 if e["cls"] == "MINER" else (65.0 if e["cls"] == "CARRIER" else 35.0))
                        + e["cargo"] * 3.0
                        + max(0, e["max_hp"] - e["hp"])
                    )
                    for _, ni in self.adj4[ei]:
                        if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not unit_turret_mask[ni]:
                            hunt_sc.append((ni, base_hunt))
                if hunt_sc and pick_from_scores(r, hunt_sc, pf):
                    continue

                if self.enemy_sightings:
                    sight_sc = []
                    for sx, sy, _, _, scargo, turn_seen in self.enemy_sightings.values():
                        si = sy * self.W + sx
                        if not blocked_mask[si] and self.tile[si] not in ("#", "H") and not unit_turret_mask[si]:
                            sight_sc.append((si, 135.0 + scargo * 2.0 - (self.turn - turn_seen) * 6.0))
                    if sight_sc and pick_from_scores(r, sight_sc, pf):
                        continue

                if (
                    can_enter_prey_turret
                    and not raider_assigned
                    and ev_idx >= 0
                    and not blocked_mask[ev_idx]
                    and self.tile[ev_idx] not in ("#", "H")
                    and (prey_bank > 0 or not self.enemies)
                ):
                    if pick_from_scores(r, [(ev_idx, 260.0)], pf):
                        raider_assigned = True
                        continue

                if raider_assigned or prey_bank < min_spawn or siege_ready:
                    if frontier_cells:
                        sweep_f = []
                        for fi, unk, _ in frontier_cells:
                            if not blocked_mask[fi] and not unit_turret_mask[fi] and not patrol_reserved[fi]:
                                fx, fy = fi % self.W, fi // self.W
                                near_e = max(0, 40 - (abs(fx - evx) + abs(fy - evy))) if evx >= 0 else 0
                                sweep_f.append((fi, 65.0 + unk * 10.0 + near_e))
                        if sweep_f:
                            best_f = max(sweep_f, key=lambda item: item[1] / (pf[0][item[0]] + 2))
                            if pf[0][best_f[0]] < INF and pf[1][best_f[0]] is not None:
                                patrol_reserved[best_f[0]] = True
                                if move_by_dir(r, pf[1][best_f[0]]):
                                    continue

                    best_s = None
                    best_sv = -INF
                    for ci in range(self.N):
                        if blocked_mask[ci] or patrol_reserved[ci] or unit_turret_mask[ci]:
                            continue
                        t = self.tile[ci]
                        if t in ("#", "H", "?") or pf[0][ci] >= INF or pf[1][ci] is None:
                            continue
                        age = self.turn - self.last_seen_turn[ci]
                        if age < 6:
                            continue
                        x, y = ci % self.W, ci // self.W
                        near_e = max(0, 30 - (abs(x - evx) + abs(y - evy))) if evx >= 0 else 0
                        sc = age * 3.5 + near_e + (15.0 if self.ore[ci] > 0 else 0.0)
                        v = sc / (pf[0][ci] + 2)
                        if v > best_sv:
                            best_sv = v
                            best_s = ci
                    if best_s is not None and best_sv > 0:
                        patrol_reserved[best_s] = True
                        if move_by_dir(r, pf[1][best_s]):
                            continue

                if ev_idx >= 0:
                    siege_ring = []
                    for dy in range(-4, 5):
                        ny = evy + dy
                        if not (0 <= ny < self.H):
                            continue
                        for dx in range(-4, 5):
                            nx = evx + dx
                            md = abs(dx) + abs(dy)
                            if 0 <= nx < self.W and 0 < md <= 4:
                                ci = ny * self.W + nx
                                if not blocked_mask[ci] and self.tile[ci] not in ("#", "H") and not unit_turret_mask[ci]:
                                    siege_ring.append((ci, 140.0 - md * 12.0))
                    if siege_ring and pick_from_scores(r, siege_ring, pf):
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

            if frontier_cells:
                exp_sc = [
                    (fi, 28.0 + unk * 9.0 - cd * 0.45)
                    for fi, unk, cd in frontier_cells
                    if not blocked_mask[fi] and (avoid_d is None or not avoid_d[fi])
                ]
                if pick_from_scores(r, exp_sc, pf):
                    continue

        # ---- Phase 5.5: Vault deadlock & cycle rotation
        for r in self.my_rovers:
            if r["id"] in acted or r["stuck"] or r["cargo"] != 0:
                continue
            if dist((r["x"], r["y"]), self.home) <= dr + 1 and (r["idx"] == self.home_idx or home_dist[r["idx"]] <= 1):
                for dname, ni in self.adj4[r["idx"]]:
                    if not blocked_mask[ni] and self.tile[ni] not in ("#", "H") and not in_turret[ni] and home_dist[ni] > home_dist[r["idx"]]:
                        move_by_dir(r, dname)
                        break

        enemy_only = [False] * self.N
        for e in self.enemies:
            enemy_only[e["idx"]] = True
        pos_to_stationary = {r["idx"]: r for r in self.my_rovers if r["id"] not in moved_set}
        desired = {}
        for r in self.my_rovers:
            if r["id"] in acted or r["stuck"] or past_budget():
                continue
            cap = self.cargo_cap(r["cls"])
            if r["cargo"] >= int(cap * 0.8):
                pf = self.path_field(r["idx"], enemy_only, in_turret, None, soft_friend)
                best_t = None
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
                            if pf[0][ci] < best_d and pf[1][ci] is not None:
                                best_d = pf[0][ci]
                                best_t = ci
                if best_t is not None:
                    dname = pf[1][best_t]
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
            self.choose_team_actions(
                spawn_blocked,
                home_dist,
                in_turret,
                ore_cells,
                coin_cells,
                len(frontier_cells),
                prey_idx,
                prey_bank,
                prey_armor_lv,
                prey_weapon_lv,
                drainable,
                bank=bank,
                hunt_ready=hunt_ready,
                siege_ready=siege_ready,
            )
        )
        return cmds


def main():
    bot = IgrisBot()
    print("READY", flush=True)
    log(f"Igris initialized as player {bot.me} of {bot.P}, vault at {bot.home}, map {bot.W}x{bot.H}")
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

export const STARTER_PYTHON_PY_SOURCE = String.raw`#!/usr/bin/env python3
"""Code Conquest — Starter Python bot (pure Python standard library)."""
import sys
from collections import deque

DIRS = {"N": (0, -1), "E": (1, 0), "S": (0, 1), "W": (-1, 0)}
DIR_LIST = [("N", 0, -1), ("E", 1, 0), ("S", 0, 1), ("W", -1, 0)]
UPGRADES = ["CARGO", "DRILL", "ARMOR", "WEAPON", "SENSOR"]
PY_CYCLE = ["MINER", "CARRIER", "STANDARD", "MINER", "SCOUT", "STANDARD"]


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


def manhattan(x1, y1, x2, y2):
    return abs(x1 - x2) + abs(y1 - y2)


class StarterPythonBot:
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

        # Persistent world memory across turns
        self.tile = ["?"] * self.N
        self.ore = [0] * self.N
        self.coins = [0] * self.N
        self.portals = {}
        self.spawned_count = 0
        self.last_scan = -99

        self.turn = 0
        self.players = {}
        self.my_rovers = []
        self.enemies = []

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
            r = {
                "id": int(rid),
                "owner": int(owner),
                "x": int(x),
                "y": int(y),
                "hp": int(hp),
                "cargo": int(cargo),
                "cls": cls,
                "stuck": stuck == "1",
            }
            (self.my_rovers if r["owner"] == self.me else self.enemies).append(r)

        for _ in range(int(next(it).split()[1])):
            x, y, t, o, c = next(it).split()
            idx = int(y) * self.W + int(x)
            self.tile[idx] = t
            self.ore[idx] = int(o)
            self.coins[idx] = int(c)

        for _ in range(int(next(it).split()[1])):
            ax, ay, bx, by = map(int, next(it).split())
            ia, ib = ay * self.W + ax, by * self.W + bx
            self.portals[ia] = ib
            self.portals[ib] = ia

        for _ in range(int(next(it).split()[1])):
            log(f"[turn {self.turn}] engine warning: {next(it)}")

        for r in self.my_rovers:
            idx = r["y"] * self.W + r["x"]
            if self.tile[idx] == "H":
                self.tile[idx] = "."
        for e in self.enemies:
            idx = e["y"] * self.W + e["x"]
            if self.tile[idx] == "H":
                self.tile[idx] = "."

    def level(self, name):
        return self.players[self.me]["levels"][name]

    def stat(self, cls, key):
        if cls == "STANDARD":
            return 100 if key in ("hp", "cargo", "mine", "attack") else 0
        return self.cfg[f"{cls.lower()}_{key}"]

    def cost(self, cls):
        return self.cfg["spawn_cost"] if cls == "STANDARD" else self.cfg[f"{cls.lower()}_cost"]

    def upgrade_cost(self, next_level):
        if next_level == 1:
            return self.cfg["up_cost_1"]
        if next_level == 2:
            return self.cfg["up_cost_2"]
        if next_level == 3:
            return self.cfg["up_cost_3"]
        return self.cfg["up_cost_3"] * (1 << (next_level - 3))

    def cargo_cap(self, cls):
        return (self.cfg["base_cargo"] + self.cfg["up_cargo"] * self.level("CARGO")) * self.stat(cls, "cargo") // 100

    def bfs_step(self, sx, sy, is_goal, blocked):
        if is_goal(sx, sy):
            return None
        first = [None] * self.N
        start_idx = sy * self.W + sx
        first[start_idx] = ""
        q = deque([start_idx])
        while q:
            c = q.popleft()
            x = c % self.W
            y = c // self.W
            for dname, dx, dy in DIR_LIST:
                nx, ny = x + dx, y + dy
                if nx < 0 or ny < 0 or nx >= self.W or ny >= self.H:
                    continue
                ni = ny * self.W + nx
                if self.tile[ni] in ("#", "H") or ni in blocked or first[ni] is not None:
                    continue
                first[ni] = dname if first[c] == "" else first[c]
                if is_goal(nx, ny):
                    return first[ni]
                q.append(ni)
        return None

    def decide(self):
        cmds = []
        bank = self.players[self.me]["bank"]

        want = PY_CYCLE[self.spawned_count % len(PY_CYCLE)]
        want_cost = self.cost(want)
        if bank >= want_cost and len(self.my_rovers) < self.cfg["max_rovers"]:
            cmds.append(f"S {want}")
            bank -= want_cost
            self.spawned_count += 1

        drill_lv = self.level("DRILL")
        if drill_lv < self.cfg["max_level"] and bank >= 2 * self.upgrade_cost(drill_lv + 1):
            cmds.append("U DRILL")

        claimed = {r["y"] * self.W + r["x"] for r in self.my_rovers}
        for e in self.enemies:
            claimed.add(e["y"] * self.W + e["x"])

        hx, hy = self.home
        carrier_cap = self.cargo_cap("CARRIER")
        carriers = [
            r for r in self.my_rovers
            if r["cls"] == "CARRIER" and r["cargo"] < (carrier_cap * 2) // 3
        ]

        def go(r, goal):
            if r["stuck"]:
                return False
            pos_idx = r["y"] * self.W + r["x"]
            blocked = set(claimed)
            blocked.discard(pos_idx)
            dname = self.bfs_step(r["x"], r["y"], goal, blocked)
            if dname is None:
                return False
            dx, dy = DIRS[dname]
            claimed.discard(pos_idx)
            claimed.add((r["y"] + dy) * self.W + (r["x"] + dx))
            cmds.append(f"M {r['id']} {dname}")
            return True

        for r in self.my_rovers:
            cap = self.cargo_cap(r["cls"])
            room = cap - r["cargo"]
            pos_idx = r["y"] * self.W + r["x"]

            adj_enemy = next(
                (e for e in self.enemies if manhattan(e["x"], e["y"], r["x"], r["y"]) <= self.cfg["attack_range"]),
                None,
            )
            if adj_enemy is not None and r["cls"] == "STANDARD":
                cmds.append(f"A {r['id']} {adj_enemy['id']}")
                continue

            if room > 0:
                has_near_coin = any(
                    self.coins[i] > 0 and manhattan(i % self.W, i // self.W, r["x"], r["y"]) <= 6
                    for i in range(self.N)
                )
                if has_near_coin and go(
                    r,
                    lambda x, y, p=pos_idx: self.coins[y * self.W + x] > 0
                    and ((y * self.W + x) not in claimed or (y * self.W + x) == p),
                ):
                    continue

            if r["cls"] == "SCOUT":
                if self.turn - self.last_scan >= 20 and bank >= self.cfg["scan_cost"] + 100:
                    cmds.append(f"R {r['id']}")
                    bank -= self.cfg["scan_cost"]
                    self.last_scan = self.turn
                    continue
                go(
                    r,
                    lambda x, y: any(
                        0 <= x + dx < self.W
                        and 0 <= y + dy < self.H
                        and self.tile[(y + dy) * self.W + (x + dx)] == "?"
                        for _, dx, dy in DIR_LIST
                    ),
                )
                continue

            if r["cls"] == "CARRIER":
                if r["cargo"] >= (cap * 2) // 3:
                    go(r, lambda x, y: manhattan(x, y, hx, hy) <= self.cfg["deposit_range"])
                else:
                    miners = [m for m in self.my_rovers if m["cls"] == "MINER" and m["cargo"] > 0]
                    go(
                        r,
                        lambda x, y, ms=miners: any(
                            manhattan(x, y, m["x"], m["y"]) <= self.cfg["transfer_range"] for m in ms
                        ),
                    )
                continue

            if r["cargo"] > 0 and r["cls"] == "MINER":
                buddy = next(
                    (
                        c for c in carriers
                        if manhattan(c["x"], c["y"], r["x"], r["y"]) <= self.cfg["transfer_range"]
                        and carrier_cap > c["cargo"]
                    ),
                    None,
                )
                if buddy is not None:
                    cmds.append(f"T {r['id']} {buddy['id']}")
                    continue

            if room <= 0:
                go(r, lambda x, y: manhattan(x, y, hx, hy) <= self.cfg["deposit_range"])
            elif self.ore[pos_idx] > 0:
                cmds.append(f"X {r['id']}")
            else:
                go(
                    r,
                    lambda x, y: self.ore[y * self.W + x] > 0
                    and (y * self.W + x) not in claimed
                    and self.tile[y * self.W + x] != "~",
                )

        return cmds


def main():
    bot = StarterPythonBot()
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

export const UNO_V5_PY_SOURCE = String.raw`#!/usr/bin/env python3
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
`;


