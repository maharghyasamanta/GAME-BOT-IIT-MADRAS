#!/usr/bin/env python3
"""
Code Conquest - KILLER BOT 2.0 "LION"
Philosophy: a lion hunts, but a lion that doesn't eat dies.
  * Economy first-class: smart ore/coin scoring, deposits cargo at the vault
  * Team fights: focus fire, fight near allies, flee when outnumbered
  * Hunters ambush enemy rovers (and loiter near enemy vaults) when no ore is close
  * Map analysis: contested-tile scoring using distance to our vault vs enemy vaults
  * Learns walls by watching failed moves
"""

import sys
import traceback
from collections import deque

# ============ TUNABLES ============
DIRS = ['N', 'E', 'S', 'W']
DX = [0, 1, 0, -1]
DY = [-1, 0, 1, 0]

WALL_CHARS = {'#'}          # tile chars that can never be walked on (extend if needed)
DEPOSIT_COMMAND = None      # e.g. "D" if your game needs an explicit deposit; None = auto on vault
COIN_WEIGHT = 2.0           # coins are worth more than 1 cargo unit
FULL_RATIO = 0.85           # go bank when cargo >= this fraction of capacity
SOFT_ROVER_CAP = 14         # don't flood the map (traffic jams hurt)
EARLY_ROVERS = 6            # spawn-first until we have this many rovers
HUNTER_RATIO_CALM = 0.30
HUNTER_RATIO_WAR = 0.45
CHASE_RADIUS = 14           # hunters only chase enemies within this path distance
UPGRADE_PLAN = [            # (name, index in lvl[], target level)
    ("DRILL", 1, 1), ("WEAPON", 3, 1), ("CARGO", 0, 1), ("SENSOR", 4, 1),
    ("ARMOR", 2, 1), ("DRILL", 1, 2), ("WEAPON", 3, 2), ("CARGO", 0, 2),
    ("ARMOR", 2, 2), ("WEAPON", 3, 3), ("DRILL", 1, 3), ("CARGO", 0, 3),
    ("ARMOR", 2, 3), ("SENSOR", 4, 2),
]
MAX_LEVEL = 3


# ============ PROTOCOL PARSING ============

def next_line(stdin):
    line = stdin.readline()
    if not line:
        sys.exit(0)
    return line.rstrip('\r').rstrip('\n')


def header_count(s):
    return int(s.split(' ', 1)[1])


# ============ BOT ============

class KillerBot2:
    def __init__(self):
        self.me = 0
        self.P = 0
        self.W = 0
        self.H = 0
        self.max_turns = 0
        self.cfg = {}
        self.vaults = []
        self.tile = []
        self.ore = []
        self.coins = []
        self.players = []
        self.mine = []
        self.enemies = []
        self.turn = 0
        # learned / persistent state
        self.walls = set()
        self.fail_count = {}
        self.last_move = {}
        self.target = {}
        self.max_hp = 100

    # ---------- helpers ----------
    def c(self, key, default):
        return self.cfg.get(key, default)

    def inb(self, x, y):
        return 0 <= x < self.W and 0 <= y < self.H

    def is_wall(self, p):
        return p in self.walls or self.tile[p] in WALL_CHARS

    @staticmethod
    def md(ax, ay, bx, by):
        return abs(ax - bx) + abs(ay - by)

    # ---------- init / turn reading ----------
    def read_init(self, stdin):
        parts = next_line(stdin).split()
        self.me = int(parts[1])
        self.P = int(parts[2])
        self.W = int(parts[3])
        self.H = int(parts[4])
        self.max_turns = int(parts[5])

        n = header_count(next_line(stdin))
        for _ in range(n):
            k, v = next_line(stdin).split(' ', 1)
            self.cfg[k] = int(v)

        n = header_count(next_line(stdin))
        self.vaults = [(0, 0)] * max(n, self.P)
        for _ in range(n):
            p = next_line(stdin).split()
            self.vaults[int(p[0])] = (int(p[1]), int(p[2]))

        while next_line(stdin) != "END":
            pass

        size = self.W * self.H
        self.tile = ['?'] * size
        self.ore = [0] * size
        self.coins = [0] * size

    def read_turn(self, stdin):
        self.turn = int(header_count(next_line(stdin)))

        n = header_count(next_line(stdin))
        self.players = [{'bank': 0, 'alive': 1, 'lvl': [0] * 5}
                        for _ in range(max(n, self.P))]
        for _ in range(n):
            parts = next_line(stdin).split()
            q = int(parts[0])
            self.players[q]['bank'] = int(parts[1])
            self.players[q]['alive'] = int(parts[2])
            for j in range(5):
                self.players[q]['lvl'][j] = int(parts[3 + j])

        n = header_count(next_line(stdin))
        self.mine = []
        self.enemies = []
        for _ in range(n):
            parts = next_line(stdin).split()
            r = {
                'id': int(parts[0]), 'owner': int(parts[1]),
                'x': int(parts[2]), 'y': int(parts[3]),
                'hp': int(parts[4]), 'cargo': int(parts[5]),
                'cls': int(parts[6]), 'stuck': int(parts[7]),
            }
            self.max_hp = max(self.max_hp, r['hp'])
            if r['owner'] == self.me:
                self.mine.append(r)
            else:
                self.enemies.append(r)

        n = header_count(next_line(stdin))
        for _ in range(n):
            parts = next_line(stdin).split()
            x, y, t, o, cn = int(parts[0]), int(parts[1]), parts[2], int(parts[3]), int(parts[4])
            if not self.inb(x, y):
                continue
            idx = y * self.W + x
            self.tile[idx] = t[0] if t else '?'
            self.ore[idx] = o
            self.coins[idx] = cn

        n = header_count(next_line(stdin))      # portals (unused)
        for _ in range(n):
            next_line(stdin)

        n = header_count(next_line(stdin))      # warnings (unused)
        for _ in range(n):
            next_line(stdin)

        while next_line(stdin) != "END":
            pass

    # ---------- wall learning ----------
    def learn_walls(self):
        for r in self.mine:
            lm = self.last_move.get(r['id'])
            if not lm:
                continue
            x, y, d, t = lm
            if t != self.turn - 1:
                continue
            if (r['x'], r['y']) == (x, y) and r['stuck'] == 0:
                nx, ny = x + DX[d], y + DY[d]
                if not self.inb(nx, ny):
                    continue
                p = ny * self.W + nx
                if (nx, ny) == self.vaults[self.me]:
                    continue
                self.fail_count[p] = self.fail_count.get(p, 0) + 1
                if self.fail_count[p] >= 3:
                    self.walls.add(p)

    # ---------- BFS ----------
    def bfs_map(self, sx, sy, blocked, avoid=None):
        """Full BFS. Returns (dist, first_step_dir) lists indexed by y*W+x."""
        W, H = self.W, self.H
        n = W * H
        dist = [-1] * n
        first = [-1] * n
        s = sy * W + sx
        dist[s] = 0
        q = deque([s])
        while q:
            cur = q.popleft()
            x, y = cur % W, cur // W
            for d in range(4):
                nx, ny = x + DX[d], y + DY[d]
                if nx < 0 or ny < 0 or nx >= W or ny >= H:
                    continue
                p = ny * W + nx
                if dist[p] != -1 or self.is_wall(p) or p in blocked:
                    continue
                if avoid and p in avoid:
                    continue
                dist[p] = dist[cur] + 1
                first[p] = d if cur == s else first[cur]
                q.append(p)
        return dist, first

    # ---------- combat helpers ----------
    def enemies_in_range(self, x, y):
        rng = self.c('attack_range', 1)
        return [e for e in self.enemies if self.md(e['x'], e['y'], x, y) <= rng]

    def count_near(self, group, x, y, radius, exclude_id=None):
        return sum(1 for g in group
                   if g['id'] != exclude_id and self.md(g['x'], g['y'], x, y) <= radius)

    def cargo_cap(self):
        return self.c('base_cargo', 60) + self.c('up_cargo', 30) * self.players[self.me]['lvl'][0]

    # ---------- economy: spawn + upgrade ----------
    def next_upgrade(self):
        lvl = self.players[self.me]['lvl']
        for name, idx, target in UPGRADE_PLAN:
            if lvl[idx] < target and lvl[idx] < MAX_LEVEL:
                cost = self.c('up_cost_%d' % (lvl[idx] + 1), 150)
                return name, cost
        return None

    def economy(self):
        """Returns (spawn: bool, upgrade_name or None). Keeps bank accounting honest."""
        bank = self.players[self.me]['bank']
        n = len(self.mine)
        tl = self.max_turns - self.turn
        scost = self.c('spawn_cost', 115)
        cap = min(self.c('max_rovers', 40), SOFT_ROVER_CAP)
        nxt = self.next_upgrade()

        spawn = False
        upgrade = None

        def can_up(b):
            return nxt is not None and tl > 20 and b >= nxt[1]

        def can_sp(b):
            return n < cap and tl > 30 and b >= scost

        if n < EARLY_ROVERS:
            if can_sp(bank):
                spawn = True
                bank -= scost
            if n >= 4 and can_up(bank):
                upgrade = nxt[0]
        else:
            if can_up(bank):
                upgrade = nxt[0]
                bank -= nxt[1]
            reserve = int(nxt[1] * 0.5) if nxt else 0
            if can_sp(bank - reserve):
                spawn = True
        return spawn, upgrade

    # ---------- movement bookkeeping ----------
    def do_move(self, r, d, claimed, cmds):
        cmds.append("M %d %s" % (r['id'], DIRS[d]))
        old = r['y'] * self.W + r['x']
        new = (r['y'] + DY[d]) * self.W + (r['x'] + DX[d])
        claimed.discard(old)
        claimed.add(new)
        self.last_move[r['id']] = (r['x'], r['y'], d, self.turn)

    # ---------- per-turn analysis ----------
    def analyse_map(self):
        vx, vy = self.vaults[self.me]
        self.dist_v, _ = self.bfs_map(vx, vy, set())
        n = self.W * self.H
        self.enemy_vdist = [-1] * n
        self.enemy_vaults = []
        for p in range(len(self.vaults)):
            if p == self.me:
                continue
            if p < len(self.players) and not self.players[p]['alive']:
                continue
            ex, ey = self.vaults[p]
            self.enemy_vaults.append((ex, ey))
            d, _ = self.bfs_map(ex, ey, set())
            for i in range(n):
                if d[i] != -1 and (self.enemy_vdist[i] == -1 or d[i] < self.enemy_vdist[i]):
                    self.enemy_vdist[i] = d[i]
        # danger zone: tiles enemies can hit next turn
        self.danger = set()
        reach = self.c('attack_range', 1) + 1
        for e in self.enemies:
            for dy in range(-reach, reach + 1):
                for dx in range(-(reach - abs(dy)), reach - abs(dy) + 1):
                    nx, ny = e['x'] + dx, e['y'] + dy
                    if self.inb(nx, ny):
                        self.danger.add(ny * self.W + nx)
        # resource tiles
        self.resources = [i for i in range(n) if self.ore[i] > 0 or self.coins[i] > 0]

    def resource_score(self, idx, dist, space):
        d = dist[idx]
        if d < 0:
            return -1.0
        ore_val = min(self.ore[idx], max(space, 0))
        val = ore_val + self.coins[idx] * COIN_WEIGHT
        if val <= 0:
            return -1.0
        dv = self.dist_v[idx] if self.dist_v[idx] >= 0 else 30
        score = val / (d + 1.0 + 0.5 * dv + 2.0)
        ev = self.enemy_vdist[idx]
        if ev >= 0:
            if ev + 3 < dv:
                score *= 0.7      # deep in enemy territory
            elif dv + 3 < ev:
                score *= 1.15     # ours by right
        return score

    # ---------- rover behaviours ----------
    def try_flee(self, r, claimed, cmds):
        vx, vy = self.vaults[self.me]
        if (r['x'], r['y']) == (vx, vy):
            return False
        blocked = set(claimed)
        blocked.discard(vy * self.W + vx)
        dist, first = self.bfs_map(r['x'], r['y'], blocked)
        vi = vy * self.W + vx
        if dist[vi] > 0:
            self.do_move(r, first[vi], claimed, cmds)
            return True
        # otherwise step away from enemies
        best_d, best_val = -1, min(
            [self.md(e['x'], e['y'], r['x'], r['y']) for e in self.enemies] or [99])
        for d in range(4):
            nx, ny = r['x'] + DX[d], r['y'] + DY[d]
            if not self.inb(nx, ny):
                continue
            p = ny * self.W + nx
            if self.is_wall(p) or p in claimed:
                continue
            val = min([self.md(e['x'], e['y'], nx, ny) for e in self.enemies] or [99])
            if val > best_val:
                best_d, best_val = d, val
        if best_d >= 0:
            self.do_move(r, best_d, claimed, cmds)
            return True
        return False

    def go_bank(self, r, claimed, cmds, use_avoid):
        vx, vy = self.vaults[self.me]
        vi = vy * self.W + vx
        blocked = set(claimed)
        blocked.discard(vi)
        avoid = None
        if use_avoid and self.danger:
            avoid = set(self.danger)
            avoid.discard(r['y'] * self.W + r['x'])
        dist, first = self.bfs_map(r['x'], r['y'], blocked, avoid)
        if dist[vi] <= 0 and avoid:
            dist, first = self.bfs_map(r['x'], r['y'], blocked)
        if dist[vi] > 0:
            self.do_move(r, first[vi], claimed, cmds)
            return True
        return False

    def go_collect(self, r, claimed, reserved, cmds, hunter):
        """Mine under feet, or walk to the best resource. True if a command was issued."""
        pos = r['y'] * self.W + r['x']
        cap = self.cargo_cap()
        space = cap - r['cargo']

        if self.ore[pos] > 0 and space > 0:
            cmds.append("X %d" % r['id'])
            reserved[pos] = r['id']
            return True

        avoid = None
        if self.enemies and not hunter:
            avoid = set(self.danger)
            avoid.discard(pos)

        for attempt in range(2):
            dist, first = self.bfs_map(r['x'], r['y'], claimed, avoid)
            best, best_s = -1, 0.0
            for idx in self.resources:
                if idx == pos:
                    continue
                owner = reserved.get(idx)
                if owner is not None and owner != r['id']:
                    continue
                s = self.resource_score(idx, dist, space)
                if s <= 0:
                    continue
                if self.target.get(r['id']) == idx:
                    s *= 1.3      # stickiness, avoids dithering
                if s > best_s:
                    best, best_s = idx, s
            if best >= 0 and dist[best] > 0:
                reserved[best] = r['id']
                self.target[r['id']] = best
                self.do_move(r, first[best], claimed, cmds)
                return True
            if avoid is None:
                break
            avoid = None      # nothing safe: take the risk
        return False

    def go_chase(self, r, claimed, cmds):
        """Hunter: approach the juiciest reachable enemy."""
        if not self.enemies:
            return False
        dist, first = self.bfs_map(r['x'], r['y'], claimed)
        rng = self.c('attack_range', 1)
        allies = self.count_near(self.mine, r['x'], r['y'], 5, r['id'])
        best_dir, best_score = -1, 1e9
        for e in self.enemies:
            # don't dive into a mob
            mob = self.count_near(self.enemies, e['x'], e['y'], 3)
            if mob > allies + 2:
                continue
            bp, bd = -1, 10 ** 9
            for dy in range(-rng, rng + 1):
                for dx in range(-(rng - abs(dy)), rng - abs(dy) + 1):
                    nx, ny = e['x'] + dx, e['y'] + dy
                    if not self.inb(nx, ny):
                        continue
                    p = ny * self.W + nx
                    if dist[p] > 0 and dist[p] < bd:
                        bp, bd = p, dist[p]
            if bp < 0 or bd > CHASE_RADIUS:
                continue
            score = bd - (4 if e['cargo'] >= 30 else 0) - (3 if e['hp'] < self.max_hp * 0.5 else 0)
            if score < best_score:
                best_score, best_dir = score, first[bp]
        if best_dir >= 0:
            self.do_move(r, best_dir, claimed, cmds)
            return True
        return False

    def go_patrol(self, r, claimed, cmds, hunter):
        """Nothing to collect: explore unknown tiles; hunters lurk near enemy vaults."""
        dist, first = self.bfs_map(r['x'], r['y'], claimed)
        n = self.W * self.H
        if hunter and self.enemy_vaults:
            # ambush spot: ~3 tiles from the nearest enemy vault
            best, bd = -1, 10 ** 9
            for (ex, ey) in self.enemy_vaults:
                for i in range(n):
                    if dist[i] > 0 and dist[i] < bd and self.md(i % self.W, i // self.W, ex, ey) == 3:
                        best, bd = i, dist[i]
            if best >= 0:
                self.do_move(r, first[best], claimed, cmds)
                return True
            return False
        best, bd = -1, 10 ** 9
        for i in range(n):
            if self.tile[i] == '?' and dist[i] > 0 and dist[i] < bd:
                best, bd = i, dist[i]
        if best >= 0:
            self.do_move(r, first[best], claimed, cmds)
            return True
        return False

    # ---------- main decision ----------
    def decide(self):
        cmds = []
        if not self.players or self.me >= len(self.players):
            return cmds

        spawn, upgrade = self.economy()
        if spawn:
            cmds.append("S")

        self.analyse_map()
        tl = self.max_turns - self.turn
        cap = self.cargo_cap()
        vx, vy = self.vaults[self.me]
        vi = vy * self.W + vx

        claimed = set()
        for r in self.mine:
            claimed.add(r['y'] * self.W + r['x'])
        for e in self.enemies:
            claimed.add(e['y'] * self.W + e['x'])

        # reserve ore tiles already being mined
        reserved = {}
        for r in self.mine:
            p = r['y'] * self.W + r['x']
            if self.ore[p] > 0:
                reserved[p] = r['id']

        # roles
        n = len(self.mine)
        ratio = HUNTER_RATIO_WAR if self.enemies else HUNTER_RATIO_CALM
        k = int(round(n * ratio)) if n >= 3 else 0
        hunters = set(r['id'] for r in sorted(self.mine, key=lambda z: z['id'])[:k])

        for r in sorted(self.mine, key=lambda z: z['id']):
            x, y = r['x'], r['y']
            pos = y * self.W + x
            hunter = r['id'] in hunters
            at_vault = (pos == vi)

            # ---- 1. COMBAT: fight smart, flee when outmatched ----
            targets = self.enemies_in_range(x, y)
            if targets:
                allies = self.count_near(self.mine, x, y, 3, r['id'])
                foes = self.count_near(self.enemies, x, y, 3)
                low = r['hp'] < self.max_hp * 0.3
                loaded = r['cargo'] >= cap * 0.7
                outnumbered = foes > allies + 1
                if (low and foes > allies) or (loaded and outnumbered):
                    if self.try_flee(r, claimed, cmds):
                        continue
                tgt = min(targets, key=lambda e: (e['hp'], self.md(e['x'], e['y'], x, y)))
                cmds.append("A %d %d" % (r['id'], tgt['id']))
                continue

            # ---- 2. BANK: full, endgame, or in danger with loot ----
            cargo = r['cargo']
            if cargo > 0 and not at_vault:
                dv = self.dist_v[pos]
                endgame = dv >= 0 and tl <= dv + 4
                full = cargo >= cap * FULL_RATIO
                scared = cargo >= cap * 0.4 and pos in self.danger
                if full or endgame or scared:
                    if self.go_bank(r, claimed, cmds, use_avoid=not endgame):
                        continue
            if at_vault and cargo > 0 and DEPOSIT_COMMAND:
                cmds.append("%s %d" % (DEPOSIT_COMMAND, r['id']))
                continue

            # ---- 3. HUNTER: stalk enemies when they're around ----
            if hunter and cargo < cap * 0.6 and tl > 8:
                if self.go_chase(r, claimed, cmds):
                    continue

            # ---- 4. ECONOMY: best ore/coins on the map ----
            if tl > 2 and self.go_collect(r, claimed, reserved, cmds, hunter):
                continue

            # ---- 5. leftover cargo -> bank ----
            if cargo > 0 and not at_vault:
                if self.go_bank(r, claimed, cmds, use_avoid=True):
                    continue

            # ---- 6. explore / ambush ----
            self.go_patrol(r, claimed, cmds, hunter)

        if upgrade:
            cmds.append("U %s" % upgrade)
        return cmds

    # ---------- main loop ----------
    def play(self):
        stdin = sys.stdin
        self.read_init(stdin)
        print("READY", flush=True)
        sys.stderr.write("KILLER 2.0 LION: player %d of %d on %dx%d map\n"
                         % (self.me, self.P, self.W, self.H))
        while True:
            self.read_turn(stdin)
            try:
                self.learn_walls()
                cmds = self.decide()
            except Exception:
                sys.stderr.write(traceback.format_exc())
                cmds = []
            print("%d;%s" % (self.turn, ";".join(cmds)), flush=True)


if __name__ == "__main__":
    KillerBot2().play()
