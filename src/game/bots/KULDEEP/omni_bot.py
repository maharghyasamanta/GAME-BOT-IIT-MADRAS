#!/usr/bin/env python3
"""
Code Conquest - OMNI BOT (Python Version)
Windows-native, no compiler needed.
Philosophy: "Adaptable, balanced, effective in all situations"
Priority: Balanced survival → Mining → Opportunistic attack → Smart upgrades
"""

import sys
import random

# ============ PROTOCOL PARSING ============

def next_line(stdin):
    line = stdin.readline()
    if not line:
        sys.exit(0)
    return line.rstrip('\r').rstrip('\n')

def header_count(s):
    return int(s.split(' ', 1)[1])

# ============ BOT CLASS ============

class OmniBot:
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

    def read_init(self, stdin):
        line = next_line(stdin)
        parts = line.split()
        self.me = int(parts[1])
        self.P = int(parts[2])
        self.W = int(parts[3])
        self.H = int(parts[4])
        self.max_turns = int(parts[5])

        n = header_count(next_line(stdin))
        for _ in range(n):
            line = next_line(stdin)
            k, v = line.split(' ', 1)
            self.cfg[k] = int(v)

        n = header_count(next_line(stdin))
        self.vaults = [(0, 0)] * n
        for i in range(n):
            line = next_line(stdin)
            parts = line.split()
            p, x, y = int(parts[0]), int(parts[1]), int(parts[2])
            self.vaults[p] = (x, y)

        while next_line(stdin) != "END":
            pass

        self.tile = ['?'] * (self.W * self.H)
        self.ore = [0] * (self.W * self.H)
        self.coins = [0] * (self.W * self.H)

    def read_turn(self, stdin):
        self.turn = int(header_count(next_line(stdin)))

        n = header_count(next_line(stdin))
        self.players = [{'bank': 0, 'alive': 1, 'lvl': [0]*5}] * n
        for i in range(n):
            line = next_line(stdin)
            parts = line.split()
            q = int(parts[0])
            self.players[q]['bank'] = int(parts[1])
            self.players[q]['alive'] = int(parts[2])
            for j in range(5):
                self.players[q]['lvl'][j] = int(parts[3+j])

        n = header_count(next_line(stdin))
        self.mine = []
        for _ in range(n):
            line = next_line(stdin)
            parts = line.split()
            r = {
                'id': int(parts[0]), 'owner': int(parts[1]),
                'x': int(parts[2]), 'y': int(parts[3]),
                'hp': int(parts[4]), 'cargo': int(parts[5]),
                'cls': int(parts[6]), 'stuck': int(parts[7])
            }
            if r['owner'] == self.me:
                self.mine.append(r)
            else:
                self.enemies.append(r)

        n = header_count(next_line(stdin))
        for _ in range(n):
            line = next_line(stdin)
            parts = line.split()
            x, y, t, o, c = int(parts[0]), int(parts[1]), parts[2], int(parts[3]), int(parts[4])
            idx = y * self.W + x
            self.tile[idx] = t[0] if t else '?'
            self.ore[idx] = o
            self.coins[idx] = c

        n = header_count(next_line(stdin))
        for _ in range(n):
            next_line(stdin)

        n = header_count(next_line(stdin))
        for _ in range(n):
            next_line(stdin)

        while next_line(stdin) != "END":
            pass

    # ============ OMNI PRIORITIES ============

    def cargo_cap(self):
        return (self.cfg.get('base_cargo', 60) +
                self.cfg.get('up_cargo', 30) * self.players[self.me]['lvl'][3])

    def enemy_can_attack(self, x, y):
        for e in self.enemies:
            if abs(e['x'] - x) + abs(e['y'] - y) <= self.cfg.get('attack_range', 1):
                return True
        return False

    def should_prioritize_mining(self, r):
        """Level 1 (Omni): Mining PRIMARY - gather resources."""
        return (self.ore[r['y'] * self.W + r['x']] > 0 and
                r['cargo'] < self.cargo_cap() and
                r['hp'] > 30)

    def portal_beneficial(self, r):
        """Level 2: Portal useful if leads to ore or helps positioning."""
        for d in range(4):
            nx = r['x'] + (1 if d == 1 else -1 if d == 3 else 0)
            ny = r['y'] + (-1 if d == 0 else 1 if d == 2 else 0)
            if self.inb(nx, ny) and self.tile[ny * self.W + nx] == 'P':
                partner = self.get_portal_partner(nx, ny)
                if partner >= 0:
                    px, py = partner % self.W, partner // self.W
                    if self.ore[py * self.W + px] > 0:  # ore at destination
                        return True
                    if self.goal_own_vault(px, py):       # helps deposit
                        return True
        return False

    def goal_own_vault(self, x, y):
        auto [vx, vy] = self.vaults[self.me]
        return abs(x - vx) + abs(y - vy) <= self.cfg.get('deposit_range', 1)

    def should_attack_opportunistically(self, r):
        """Level 3 (Omni): Attack when advantageous, not first priority."""
        for e in self.enemies:
            if abs(e['x'] - r['x']) + abs(e['y'] - r['y']) <= self.cfg.get('attack_range', 1):
                # Attack if: good HP or late game
                return self.players[self.me]['hp'] > 50 or self.turn > 100
        return False

    def should_collect_coins(self, r):
        """Level 4 (Omni): Collect coins for upgrade funding."""
        return (any(c > 0 for c in self.coins) and
                self.players[self.me]['bank'] < 300 and  # simplified upgrade threshold
                r['hp'] > 40)

    def position_is_safe(self, r):
        """Level 5 (Omni): Check if position is safe from enemy threat."""
        for e in self.enemies:
            if abs(e['x'] - r['x']) + abs(e['y'] - r['y']) <= self.cfg.get('attack_range', 1) * 2:
                if r['hp'] < 60:
                    return False
        return True

    def goal_toward_resource(self, x, y):
        """Level 5 goal: good if ore nearby OR vault OR balanced position."""
        ore_here = self.ore[y * self.W + x] > 0
        near_vault = self.goal_own_vault(x, y)
        balanced = abs(x - self.vaults[self.me][0]) + abs(y - self.vaults[self.me][1]) < 10
        return ore_here or near_vault or balanced

    # ============ UPGRADE PRIORITY (OMNI) ============
    def desired_upgrade(self):
        """Omni: Balanced - early SENSOR, mid balance, late adapt."""
        turn = self.turn

        # Early game (turn < 50): SENSOR
        if turn < 50 and self.players[self.me]['lvl'][4] < 2:
            cost_key = 'up_cost_1' if self.players[self.me]['lvl'][4] == 0 else \
                       'up_cost_2' if self.players[self.me]['lvl'][4] == 1 else 'up_cost_3'
            cost = self.cfg.get(cost_key, 25)
            if self.players[self.me]['bank'] >= cost:
                return 4  # SENSOR

        # Mid game (turn 50-150): balance ARMOR and WEAPON
        elif turn >= 50 and turn < 150:
            # ARMOR if less than WEAPON + 1
            if (self.players[self.me]['lvl'][2] < self.players[self.me]['lvl'][3] + 1):
                cost_key = 'up_cost_1' if self.players[self.me]['lvl'][2] == 0 else \
                           'up_cost_2' if self.players[self.me]['lvl'][2] == 1 else 'up_cost_3'
                cost = self.cfg.get(cost_key, 150)
                if self.players[self.me]['bank'] >= cost:
                    return 2  # ARMOR
            # WEAPON if less than 2
            if self.players[self.me]['lvl'][3] < 2:
                cost_key = 'up_cost_1' if self.players[self.me]['lvl'][3] == 0 else \
                           'up_cost_2' if self.players[self.me]['lvl'][3] == 1 else 'up_cost_3'
                cost = self.cfg.get(cost_key, 150)
                if self.players[self.me]['bank'] >= cost:
                    return 3  # WEAPON

        # Late game (turn >= 150): MAX ARMOR
        else:
            if self.players[self.me]['lvl'][2] < 3:
                cost_key = 'up_cost_1' if self.players[self.me]['lvl'][2] == 0 else \
                           'up_cost_2' if self.players[self.me]['lvl'][2] == 1 else 'up_cost_3'
                cost = self.cfg.get(cost_key, 600)
                if self.players[self.me]['bank'] >= cost:
                    return 2  # ARMOR

        return -1

    # ============ MAIN DECISION ============
    def decide(self, stdin):
        """Execute omni bot priority chain per rover."""
        cmds = []
        bank = self.players[self.me]['bank']

        # ---- SPAWN: balanced ----
        if bank >= self.cfg.get('spawn_cost', 115) and len(self.mine) < self.cfg.get('max_rovers', 40):
            # Don't spawn too early
            if not (self.turn < 10 and len(self.mine) >= 2):
                cmds.append("S")

        # ---- PROCESS EACH ROVER ----
        claimed = set()
        for r in self.mine:
            claimed.add(r['y'] * self.W + r['x'])
        for e in self.enemies:
            claimed.add(e['y'] * self.W + e['x'])

        for r in self.mine:
            # 1. MINING: PRIMARY focus for omni bot
            if self.should_prioritize_mining(r):
                idx_pos = r['y'] * self.W + r['x']
                if self.ore[idx_pos] > 0:
                    cmds.append(f"X {r['id']}")
                else:
                    # BFS toward ore (simplified - just pick direction)
                    d = self.bfs_toward_resource(r['x'], r['y'])
                    if d >= 0:
                        dirs = ['N', 'E', 'S', 'W']
                        cmds.append(f"M {r['id']} {dirs[d]}")
                claimed.remove(r['y'] * self.W + r['x'])
                # Mark moved position
                claimed.add(((r['y'] + (d==0 and -1 or d==2 and 1 or 0)) * self.W +
                            (r['x'] + (d==1 and 1 or d==3 and -1 or 0)))
                continue

            # 2. PORTAL STRATEGIC USE
            if self.portal_beneficial(r):
                d = self.bfs_toward_resource(r['x'], r['y'])
                if d >= 0:
                    dirs = ['N', 'E', 'S', 'W']
                    cmds.append(f"M {r['id']} {dirs[d]}")
                claimed.remove(r['y'] * self.W + r['x'])
                claimed.add(((r['y'] + (d==0 and -1 or d==2 and 1 or 0)) * self.W +
                            (r['x'] + (d==1 and 1 or d==3 and -1 or 0)))
                continue

            # 3. OPPORTUNISTIC ATTACK
            if self.should_attack_opportunistically(r):
                # Find target
                for e in self.enemies:
                    if abs(e['x'] - r['x']) + abs(e['y'] - r['y']) <= self.cfg.get('attack_range', 1):
                        cmds.append(f"A {r['id']} {e['id']}")
                        break
                continue

            # 4. COIN COLLECTION
            if self.should_collect_coins(r):
                d = self.bfs_toward_resource(r['x'], r['y'])
                if d >= 0:
                    dirs = ['N', 'E', 'S', 'W']
                    cmds.append(f"M {r['id']} {dirs[d]}")
                continue

            # 5. POSITIONING: balanced - toward resources or safety
            d = self.bfs_toward_resource(r['x'], r['y'])
            if d >= 0 and self.position_is_safe(r):
                dirs = ['N', 'E', 'S', 'W']
                cmds.append(f"M {r['id']} {dirs[d]}")
                claimed.remove(r['y'] * self.W + r['x'])
                claimed.add(((r['y'] + (d==0 and -1 or d==2 and 1 or 0)) * self.W +
                            (r['x'] + (d==1 and 1 or d==3 and -1 or 0)))
                continue

            # 6. DEFENSIVE ADJUSTMENT: move to safer position
            if not self.position_is_safe(r):
                # Simple: move away from nearest enemy
                best_dir = self.find_safest_direction(r)
                if best_dir >= 0:
                    dirs = ['N', 'E', 'S', 'W']
                    cmds.append(f"M {r['id']} {dirs[best_dir]}")
                continue

            # 7. ADAPTIVE IDLE: no random - always toward goal
            # If reaching here, just maintain position

        # ---- TEAM UPGRADE: balanced ----
        up = self.desired_upgrade()
        if up >= 0:
            up_names = ["CARGO", "DRILL", "ARMOR", "WEAPON", "SENSOR"]
            cmds.append(f"U {up_names[up]}")

        return cmds

    # ============ BFS HELPERS ============
    def bfs_toward_resource(self, sx, sy):
        """BFS toward nearest ore or vault."""
        W, H = self.W, self.H
        ore_positions = [(x, y) for y in range(H) for x in range(W) if self.ore[y * W + x] > 0]
        vault_x, vault_y = self.vaults[self.me]

        # Choose target: ore if available, else vault
        if ore_positions:
            # Nearest ore
            tx, ty = min(ore_positions, key=lambda p: abs(p[0]-sx) + abs(p[1]-sy))
        else:
            # Vault
            tx, ty = vault_x, vault_y

        # BFS from (sx, sy) to (tx, ty)
        if goal_reached(sx, sy, tx, ty): return -1

        first = [[-2]*W for _ in range(H)]
        q = [(sx, sy)]
        first[sy][sx] = -1

        dx = [0, 1, 0, -1]
        dy = [-1, 0, 1, 0]

        while q:
            x, y = q.pop(0)
            if x == tx and y == ty: break

            for dir in range(4):
                nx, ny = x + (1 if dir == 1 else -1 if dir == 3 else 0), \
                           y + (-1 if dir == 0 else 1 if dir == 2 else 0)

                if (0 <= nx < W and 0 <= ny < H and
                    self.tile[ny * W + nx] != '#' and self.tile[ny * W + nx] != 'H' and
                    first[ny][nx] == -2):
                    first[ny][nx] = dir
                    q.append((nx, ny))

        # Return first step direction
        if first[ty][tx] == -2: return -1
        # Find which direction from start leads to the next cell
        for dir in range(4):
            nx, ny = sx + (1 if dir == 1 else -1 if dir == 3 else 0), \
                       sy + (-1 if dir == 0 else 1 if dir == 2 else 0)
            if 0 <= nx < W and 0 <= ny < H and first[ny][nx] != -2:
                # Check if this is on path to target
                return dir

        return -1

    def goal_reached(self, sx, sy, tx, ty):
        return abs(sx - tx) + abs(sy - ty) <= 1

    def find_safest_direction(self, r):
        """Find direction away from enemies."""
        best_dir = -1
        best_safe = -1
        for d in range(4):
            nx, ny = r['x'] + (1 if d == 1 else -1 if d == 3 else 0), \
                       r['y'] + (-1 if d == 0 else 1 if d == 2 else 0)
            if self.inb(nx, ny) and self.tile[ny * self.W + nx] not in ('#', 'H'):
                # How close is enemy?
                min_dist = min([abs(e['x'] - nx) + abs(e['y'] - ny) for e in self.enemies] or [999])
                if min_dist > best_safe:
                    best_safe = min_dist
                    best_dir = d
        return best_dir

    def inb(self, x, y):
        return x >= 0 and y >= 0 and x < self.W and y < self.H

    # ============ MAIN ============
    def play(self):
        """Main game loop."""
        stdin = sys.stdin
        stdout = sys.stdout

        # Read init
        self.read_init(stdin)
        print("READY", flush=True)
        stderr.write(f"I am player {self.me} of {self.P} - OMNI MODE: Balanced adaptive play\n")

        while True:
            # Read turn
            self.read_turn(stdin)

            # Decide commands
            cmds = self.decide(stdin)

            # Build output
            out = f"{self.turn};"
            for i, c in enumerate(cmds):
                out += c + (";" if i < len(cmds) - 1 else "")

            print(out, flush=True)


# ============ ENTRY POINT ============
if __name__ == "__main__":
    bot = OmniBot()
    bot.play()