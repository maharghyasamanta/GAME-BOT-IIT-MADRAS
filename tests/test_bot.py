#!/usr/bin/env python3
"""Self-contained verification suite for the Pure-Python Legend bot in src/game/botSource.ts."""
import ast
import importlib.util
import io
import os
import re
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BOT_SOURCE_TS = os.path.join(ROOT, "src", "game", "botSource.ts")


def extract_bot_py() -> str:
    with open(BOT_SOURCE_TS, "r", encoding="utf-8") as f:
        ts_code = f.read()
    m = re.search(r"export const BOT_PY_SOURCE = String\.raw`(.*?)`;\s*\n", ts_code, re.S)
    if not m:
        raise AssertionError("Could not extract BOT_PY_SOURCE from src/game/botSource.ts")
    return m.group(1)


def load_bot_module(tmp_dir: str):
    bot_path = os.path.join(tmp_dir, "bot.py")
    code = extract_bot_py()
    with open(bot_path, "w", encoding="utf-8") as f:
        f.write(code)
    spec = importlib.util.spec_from_file_location("legend_py_bot", bot_path)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod, bot_path, code


def build_init_frame(me=0, players=2, w=12, h=12, max_turns=300, extra_cfg=None):
    cfg = {
        "width": w,
        "height": h,
        "max_turns": max_turns,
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
        "hazard_damage": 60,
        "scan_cost": 25,
        "scan_radius": 6,
        "turret_damage": 10,
        "turret_range": 2,
        "bounty_pct": 60,
        "deposit_range": 1,
        "turn_ms": 250,
    }
    if extra_cfg:
        cfg.update(extra_cfg)
    lines = [
        f"INIT {me} {players} {w} {h} {max_turns}",
        f"CONFIG {len(cfg)}",
    ]
    for k, v in cfg.items():
        lines.append(f"{k} {v}")
    lines.append(f"VAULTS {players}")
    lines.append("0 1 1")
    lines.append(f"1 {w - 2} {h - 2}")
    if players == 4:
        lines.append(f"2 {w - 2} 1")
        lines.append(f"3 1 {h - 2}")
    lines.append("END")
    return "\n".join(lines) + "\n"


def build_turn_frame(turn, players, rovers, cells, portals=()):
    lines = [f"TURN {turn}", f"PLAYERS {len(players)}"]
    for q, bank, alive, lv in players:
        lines.append(f"{q} {bank} {alive} " + " ".join(str(x) for x in lv))
    lines.append(f"ROVERS {len(rovers)}")
    for rid, owner, x, y, hp, cargo, cls, stuck in rovers:
        lines.append(f"{rid} {owner} {x} {y} {hp} {cargo} {cls} {stuck}")
    lines.append(f"CELLS {len(cells)}")
    for x, y, t, ore, coins in cells:
        lines.append(f"{x} {y} {t} {ore} {coins}")
    lines.append(f"PORTALS {len(portals)}")
    for ax, ay, bx, by in portals:
        lines.append(f"{ax} {ay} {bx} {by}")
    lines.append("WARNINGS 0")
    lines.append("END")
    return "\n".join(lines) + "\n"


class PurePythonBotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.mod, cls.bot_path, cls.code = load_bot_module(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_stdlib_only_no_ai_or_network(self):
        tree = ast.parse(self.code)
        forbidden = {"openai", "anthropic", "google", "urllib", "requests", "http", "socket", "httpx"}
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(imports <= {"sys", "time", "collections"}, f"Unexpected imports: {imports}")
        self.assertFalse(imports & forbidden)

    def test_focus_fire_no_overkill_and_legal_commands(self):
        init_txt = build_init_frame(w=12, h=12)
        cells = [(x, y, ".", 0, 0) for y in range(12) for x in range(12)]
        turn_txt = build_turn_frame(
            turn=5,
            players=[(0, 80, 1, [0, 0, 0, 0, 0]), (1, 100, 1, [0, 0, 0, 0, 0])],
            rovers=[
                (1, 0, 5, 6, 100, 0, "STANDARD", 0),
                (2, 0, 7, 6, 100, 0, "STANDARD", 0),
                (9, 1, 6, 6, 20, 10, "STANDARD", 0),
            ],
            cells=cells,
        )
        old_stdin = sys.stdin
        try:
            sys.stdin = io.StringIO(init_txt + turn_txt)
            bot = self.mod.Bot()
            bot.read_turn()
            cmds = bot.decide()
        finally:
            sys.stdin = old_stdin

        atk_cmds = [c for c in cmds if c.startswith("A ")]
        self.assertEqual(len(atk_cmds), 1, f"Expected 1 lethal attack without overkill, got {atk_cmds}")

    def test_standing_on_portal_and_hazard_rock_oil_safety(self):
        init_txt = build_init_frame(w=12, h=12)
        cells = []
        for y in range(12):
            for x in range(12):
                t = "."
                ore = 0
                if (x, y) in ((2, 1), (1, 2)):
                    t = "#"
                elif (x, y) == (3, 2):
                    t = "H"
                elif (x, y) == (2, 2):
                    t = "P"
                elif (x, y) == (9, 8):
                    ore = 150
                elif (x, y) == (2, 4):
                    ore = 80
                cells.append((x, y, t, ore, 0))

        # Rover 1 sits on portal (2,2); Rover 2 sits on oil (4,4) with stuck=1
        turn_txt = build_turn_frame(
            turn=12,
            players=[(0, 50, 1, [0, 0, 0, 0, 0]), (1, 100, 1, [0, 0, 0, 0, 0])],
            rovers=[
                (1, 0, 2, 2, 100, 0, "STANDARD", 0),
                (2, 0, 4, 4, 100, 0, "MINER", 1),
            ],
            cells=cells,
            portals=[(2, 2, 9, 9)],
        )
        old_stdin = sys.stdin
        try:
            sys.stdin = io.StringIO(init_txt + turn_txt)
            bot = self.mod.Bot()
            bot.read_turn()
            cmds = bot.decide()
        finally:
            sys.stdin = old_stdin

        # Only direction 'S' (2,3) is passable from (2,2); North/West are '#', East is 'H'
        self.assertIn("M 1 S", cmds, f"Rover on portal should safely step S avoiding rock/mine: {cmds}")
        self.assertFalse(any(c.startswith("M 2 ") for c in cmds), f"Stuck rover must never emit M: {cmds}")

    def test_loss_reactive_armor_upgrade_and_low_hp_retreat(self):
        init_txt = build_init_frame(w=16, h=16)
        cells = [
            (x, y, ".", 250 if (x, y) in ((8, 8), (9, 8)) else 0, 0)
            for y in range(16)
            for x in range(16)
        ]
        old_stdin = sys.stdin
        try:
            frames = [init_txt]
            # 3 turns with enemy visible and 2 friendly rovers disappearing to trigger losses >= 2
            rovers_t1 = [
                (1, 0, 3, 3, 100, 0, "STANDARD", 0),
                (2, 0, 4, 3, 100, 0, "STANDARD", 0),
                (3, 0, 5, 3, 100, 0, "STANDARD", 0),
                (4, 0, 2, 4, 100, 0, "MINER", 0),
                (5, 0, 3, 4, 100, 0, "MINER", 0),
                (6, 0, 4, 4, 100, 0, "MINER", 0),
                (7, 0, 5, 4, 100, 0, "MINER", 0),
                (90, 1, 10, 10, 100, 0, "STANDARD", 0),
            ]
            rovers_t3 = [
                (1, 0, 3, 3, 30, 0, "STANDARD", 0),  # low HP < 40%
                (2, 0, 4, 3, 100, 0, "STANDARD", 0),
                (3, 0, 5, 3, 100, 0, "STANDARD", 0),
                (4, 0, 2, 4, 100, 0, "MINER", 0),
                (5, 0, 3, 4, 100, 0, "MINER", 0),
                (90, 1, 3, 2, 100, 0, "STANDARD", 0),  # adjacent threat to rover 1
            ]
            # CARGO=3, DRILL=3 (maxed), ARMOR=0, WEAPON=0, SENSOR=0
            lv = [3, 3, 0, 0, 0]
            frames.append(build_turn_frame(1, [(0, 420, 1, lv), (1, 100, 1, [0, 0, 0, 0, 0])], rovers_t1, cells))
            frames.append(build_turn_frame(2, [(0, 420, 1, lv), (1, 100, 1, [0, 0, 0, 0, 0])], rovers_t1, cells))
            frames.append(build_turn_frame(3, [(0, 420, 1, lv), (1, 100, 1, [0, 0, 0, 0, 0])], rovers_t3, cells))
            sys.stdin = io.StringIO("".join(frames))
            bot = self.mod.Bot()
            bot.read_turn()
            bot.decide()
            bot.read_turn()
            bot.decide()
            bot.read_turn()
            cmds = bot.decide()
        finally:
            sys.stdin = old_stdin

        self.assertIn("U ARMOR", cmds, f"Expected loss-reactive ARMOR upgrade when losses>=2 and bank>=150+220: {cmds}")
        # Rover 1 has hp=30 (<40) and is threatened by enemy 90 at (3,2): should retreat S/W toward home (1,1), not stay or hunt
        r1_moves = [c for c in cmds if c.startswith("M 1 ")]
        self.assertTrue(r1_moves and r1_moves[0] in ("M 1 W", "M 1 S"), f"Low-HP STANDARD should retreat from adjacent enemy: {cmds}")

    def test_large_board_40_rovers_turn_under_250ms_and_clean_eof(self):
        init_txt = build_init_frame(w=48, h=32, extra_cfg={"turn_ms": 250})
        cells = [(x, y, ".", 100 if (x + y) % 5 == 0 else 0, 0) for y in range(32) for x in range(48)]
        rovers = [
            (i, 0, 2 + (i % 10), 2 + (i // 10) * 2, 100, 20 if i % 2 == 0 else 0, "MINER" if i % 3 else "STANDARD", 0)
            for i in range(40)
        ]
        turn_txt = build_turn_frame(50, [(0, 500, 1, [1, 1, 1, 1, 0]), (1, 500, 1, [0, 0, 0, 0, 0])], rovers, cells)

        t0 = time.monotonic()
        proc = subprocess.run(
            [sys.executable, self.bot_path],
            input=init_txt + turn_txt,
            text=True,
            capture_output=True,
            timeout=5,
        )
        elapsed_ms = (time.monotonic() - t0) * 1000
        self.assertEqual(proc.returncode, 0, f"Bot exited non-zero on EOF: stderr={proc.stderr}")
        out_lines = proc.stdout.strip().splitlines()
        self.assertEqual(out_lines[0], "READY")
        self.assertTrue(out_lines[1].startswith("50;"), f"Bad turn output line: {out_lines[1]}")
        self.assertLess(elapsed_ms, 500.0)

    def test_eliminator_nature_vault_raid_and_chase(self):
        init_txt = build_init_frame(w=12, h=12)
        cells = [(x, y, ".", 0, 0) for y in range(12) for x in range(12)]
        # 3 MINERs + 4 healthy STANDARDs with WEAPON=1, ARMOR=1; Rover 4 holds prey vault (10,10); Rover 5 approaches
        turn_txt = build_turn_frame(
            turn=55,
            players=[(0, 300, 1, [0, 1, 1, 1, 0]), (1, 60, 1, [0, 0, 0, 0, 0])],
            rovers=[
                (1, 0, 2, 2, 100, 0, "MINER", 0),
                (2, 0, 2, 3, 100, 0, "MINER", 0),
                (3, 0, 3, 2, 100, 0, "MINER", 0),
                (4, 0, 10, 10, 100, 10, "STANDARD", 0),
                (5, 0, 9, 9, 120, 0, "STANDARD", 0),
                (6, 0, 8, 8, 120, 0, "STANDARD", 0),
                (7, 0, 7, 9, 120, 0, "STANDARD", 0),
            ],
            cells=cells,
        )
        old_stdin = sys.stdin
        try:
            sys.stdin = io.StringIO(init_txt + turn_txt)
            bot = self.mod.Bot()
            self.assertEqual(getattr(bot, "nature", None), "ELIMINATOR")
            bot.read_turn()
            cmds = bot.decide()
        finally:
            sys.stdin = old_stdin

        # Raider 4 standing on prey vault (10,10) with hp=100 must hold position (no M 4) to drain & block spawn
        self.assertFalse(any(c.startswith("M 4 ") for c in cmds), f"Raider on enemy vault should hold position: {cmds}")
        # Vanguard/backup Raider should close in on (10,10) neighborhood (E or S), not retreat
        r5_moves = [c for c in cmds if c.startswith("M 5 ")]
        self.assertTrue(r5_moves and r5_moves[0] in ("M 5 E", "M 5 S"), f"Healthy STANDARD should advance toward enemy vault: {cmds}")

    def test_starter_python_source_stdlib_and_logic(self):
        with open(BOT_SOURCE_TS, "r", encoding="utf-8") as f:
            ts_code = f.read()
        m = re.search(r"export const STARTER_PYTHON_PY_SOURCE = String\.raw`(.*?)`;\s*\n", ts_code, re.S)
        self.assertIsNotNone(m, "Could not extract STARTER_PYTHON_PY_SOURCE from src/game/botSource.ts")
        starter_code = m.group(1)

        tree = ast.parse(starter_code)
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(imports <= {"sys", "collections"}, f"Unexpected imports in starter_python: {imports}")

        starter_path = os.path.join(self.tmp.name, "starter_python.py")
        with open(starter_path, "w", encoding="utf-8") as f:
            f.write(starter_code)

        init_txt = build_init_frame(w=12, h=12)
        cells = [(x, y, ".", 100 if (x, y) == (4, 4) else 0, 0) for y in range(12) for x in range(12)]
        turn_txt = build_turn_frame(
            turn=1,
            players=[(0, 200, 1, [0, 0, 0, 0, 0]), (1, 200, 1, [0, 0, 0, 0, 0])],
            rovers=[(1, 0, 2, 2, 100, 0, "STANDARD", 0)],
            cells=cells,
        )
        proc = subprocess.run(
            [sys.executable, starter_path],
            input=init_txt + turn_txt,
            text=True,
            capture_output=True,
            timeout=5,
        )
        self.assertEqual(proc.returncode, 0, f"Starter Python exited non-zero: stderr={proc.stderr}")
        out_lines = proc.stdout.strip().splitlines()
        self.assertEqual(out_lines[0], "READY")
        self.assertIn("S MINER", out_lines[1])

    def test_igris_python_armor_lv3_and_file_parity(self):
        with open(BOT_SOURCE_TS, "r", encoding="utf-8") as f:
            ts_code = f.read()
        m = re.search(r"export const IGRIS_PY_SOURCE = String\.raw`(.*?)`;\s*\n", ts_code, re.S)
        self.assertIsNotNone(m, "Could not extract IGRIS_PY_SOURCE from src/game/botSource.ts")
        igris_src = m.group(1)

        igris_disk_path = os.path.join(ROOT, "src", "game", "bots", "MAHARGHYA", "igris.py")
        with open(igris_disk_path, "r", encoding="utf-8") as f:
            disk_src = f.read()
        self.assertEqual(igris_src, disk_src, "IGRIS_PY_SOURCE in botSource.ts must match src/game/bots/MAHARGHYA/igris.py")

        tree = ast.parse(igris_src)
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(imports <= {"math", "sys", "time", "collections"}, f"Unexpected imports in igris.py: {imports}")

        spec = importlib.util.spec_from_file_location("igris_py_bot", igris_disk_path)
        mod = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(mod)

        init_txt = build_init_frame(
            w=12,
            h=12,
            extra_cfg={"symmetry": "rotational", "archetype": "tournament", "salvage_pct": 0},
        )
        cells = [(x, y, ".", 0, 0) for y in range(12) for x in range(12)]
        # ARMOR Lv.2 -> Lv.3 reactive upgrade when >=2 engaged injured rovers and nRovers >= 5
        lv = [0, 1, 2, 0, 0]
        turn_txt = build_turn_frame(
            turn=60,
            players=[(0, 700, 1, lv), (1, 300, 1, [0, 1, 1, 2, 0])],
            rovers=[
                (1, 0, 5, 5, 25, 0, "STANDARD", 0),
                (2, 0, 4, 3, 80, 0, "STANDARD", 0),
                (3, 0, 2, 2, 180, 0, "MINER", 0),
                (4, 0, 2, 3, 180, 0, "MINER", 0),
                (5, 0, 3, 2, 180, 0, "MINER", 0),
                (99, 1, 5, 4, 100, 0, "STANDARD", 0),
            ],
            cells=cells,
        )
        old_stdin = sys.stdin
        try:
            sys.stdin = io.StringIO(init_txt + turn_txt)
            bot = mod.IgrisBot()
            bot.read_turn()
            cmds = bot.decide()
        finally:
            sys.stdin = old_stdin

        self.assertIn("U ARMOR", cmds, f"Igris must upgrade ARMOR Lv.2 -> Lv.3 under combat pressure when funded: {cmds}")
        r1_moves = [c for c in cmds if c.startswith("M 1 ")]
        self.assertTrue(r1_moves and r1_moves[0] in ("M 1 W", "M 1 S"), f"Low-HP armored knight should retreat: {cmds}")

        proc = subprocess.run(
            [sys.executable, igris_disk_path],
            input=init_txt + turn_txt,
            text=True,
            capture_output=True,
            timeout=5,
        )
        self.assertEqual(proc.returncode, 0, f"igris.py exited non-zero on EOF: stderr={proc.stderr}")
        out_lines = proc.stdout.strip().splitlines()
        self.assertEqual(out_lines[0], "READY")
        self.assertIn("U ARMOR", out_lines[1])

    def test_igris_python_adaptive_tech_utilities(self):
        igris_disk_path = os.path.join(ROOT, "src", "game", "bots", "MAHARGHYA", "igris.py")
        spec = importlib.util.spec_from_file_location("igris_py_util_test", igris_disk_path)
        mod = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(mod)

        def run_once(init_txt, turn_txt):
            old_stdin = sys.stdin
            try:
                sys.stdin = io.StringIO(init_txt + turn_txt)
                bot = mod.IgrisBot()
                bot.read_turn()
                return bot.decide()
            finally:
                sys.stdin = old_stdin

        # 1) WEAPON upgrade during combat when ARMOR=1 & DRILL=1 and >= 6 rovers
        all_cells = [(x, y, ".", 0, 0) for y in range(12) for x in range(12)]
        cmds_w = run_once(
            build_init_frame(w=12, h=12),
            build_turn_frame(
                turn=40,
                players=[(0, 260, 1, [0, 1, 1, 0, 0]), (1, 200, 1, [0, 1, 2, 2, 0])],
                rovers=[
                    (1, 0, 2, 2, 100, 0, "MINER", 0),
                    (2, 0, 2, 3, 100, 0, "MINER", 0),
                    (3, 0, 3, 2, 100, 0, "MINER", 0),
                    (4, 0, 5, 5, 140, 0, "STANDARD", 0),
                    (5, 0, 5, 6, 140, 0, "STANDARD", 0),
                    (6, 0, 6, 5, 140, 0, "STANDARD", 0),
                ],
                cells=all_cells,
            ),
        )
        self.assertIn("U WEAPON", cmds_w, f"Igris should pick WEAPON when combat tech is next in fighting plan: {cmds_w}")

        # 2) SENSOR post-Combat Lv.3 when nRovers >= 9 and hazards/fog require vision
        vis_cells = [(x, y, ".", 0, 0) for y in range(5) for x in range(5)]
        cmds_s = run_once(
            build_init_frame(w=12, h=12, extra_cfg={"hazard_pct": 5}),
            build_turn_frame(
                turn=70,
                players=[(0, 500, 1, [3, 3, 3, 3, 0]), (1, 200, 1, [0, 0, 1, 0, 1])],
                rovers=[
                    (1, 0, 2, 2, 200, 0, "MINER", 0),
                    (2, 0, 2, 3, 200, 0, "MINER", 0),
                    (3, 0, 3, 2, 200, 0, "MINER", 0),
                    (4, 0, 3, 3, 220, 0, "STANDARD", 0),
                    (5, 0, 3, 4, 220, 0, "STANDARD", 0),
                    (6, 0, 4, 3, 220, 0, "STANDARD", 0),
                    (7, 0, 4, 4, 220, 0, "STANDARD", 0),
                    (8, 0, 1, 2, 220, 0, "STANDARD", 0),
                    (9, 0, 2, 1, 220, 0, "STANDARD", 0),
                ],
                cells=vis_cells,
            ),
        )
        self.assertIn("U SENSOR", cmds_s, f"Igris should pick SENSOR when nRovers>=9 & fog/hazards require vision: {cmds_s}")

        # 3) CARGO Lv.1 on peace-economy opener with rich ore and >= 6 rovers
        ore_cells = [
            (x, y, ".", 600 if (x, y) in ((8, 9), (9, 8), (9, 9)) else 0, 0)
            for y in range(12)
            for x in range(12)
        ]
        cmds_c = run_once(
            build_init_frame(w=24, h=24),
            build_turn_frame(
                turn=20,
                players=[(0, 400, 1, [0, 1, 0, 0, 0]), (1, 100, 1, [1, 0, 0, 0, 0])],
                rovers=[
                    (1, 0, 2, 2, 100, 0, "MINER", 0),
                    (2, 0, 2, 3, 100, 0, "MINER", 0),
                    (3, 0, 3, 2, 100, 0, "MINER", 0),
                    (4, 0, 3, 3, 100, 0, "STANDARD", 0),
                    (5, 0, 4, 3, 100, 0, "STANDARD", 0),
                    (6, 0, 3, 4, 100, 0, "STANDARD", 0),
                ],
                cells=ore_cells,
            ),
        )
        self.assertIn("U CARGO", cmds_c, f"Igris should pick CARGO Lv.1 on rich ore map with 6+ rovers: {cmds_c}")

    def test_legend3_python_source_parity_and_features(self):
        with open(BOT_SOURCE_TS, "r", encoding="utf-8") as f:
            ts_code = f.read()
        m = re.search(r"export const LEGEND3_PY_SOURCE = String\.raw`(.*?)`;\s*\n", ts_code, re.S)
        self.assertIsNotNone(m, "Could not extract LEGEND3_PY_SOURCE from src/game/botSource.ts")
        l3_src = m.group(1)

        l3_disk_path = os.path.join(ROOT, "src", "game", "bots", "MAHARGHYA", "legend3.py")
        with open(l3_disk_path, "r", encoding="utf-8") as f:
            disk_src = f.read()
        self.assertEqual(l3_src, disk_src, "LEGEND3_PY_SOURCE in botSource.ts must match src/game/bots/MAHARGHYA/legend3.py")

        tree = ast.parse(l3_src)
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(imports <= {"math", "sys", "time", "collections"}, f"Unexpected imports in legend3.py: {imports}")

        spec = importlib.util.spec_from_file_location("legend3_py_bot", l3_disk_path)
        mod = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(mod)

        # 1) WEAPON Parity Reflex + T <target> <amount> ore handoff
        init_txt = build_init_frame(
            w=12,
            h=12,
            extra_cfg={"symmetry": "rotational", "archetype": "tournament", "salvage_pct": 0},
        )
        cells = [(x, y, ".", 0, 0) for y in range(12) for x in range(12)]
        turn_txt = build_turn_frame(
            turn=35,
            players=[(0, 300, 1, [0, 1, 1, 0, 0]), (1, 150, 1, [0, 1, 1, 2, 0])],
            rovers=[
                (1, 0, 3, 3, 80, 90, "MINER", 0),
                (2, 0, 2, 3, 120, 10, "CARRIER", 0),
                (3, 0, 2, 2, 80, 0, "MINER", 0),
                (4, 0, 5, 5, 140, 0, "STANDARD", 0),
            ],
            cells=cells,
        )
        old_stdin = sys.stdin
        try:
            sys.stdin = io.StringIO(init_txt + turn_txt)
            bot = mod.Legend3Bot()
            bot.read_turn()
            cmds = bot.decide()
        finally:
            sys.stdin = old_stdin

        self.assertIn("U WEAPON", cmds, f"Legend 3.0 parity reflex must match enemy WEAPON lead: {cmds}")
        t_cmds = [c for c in cmds if c.startswith("T 1 2 ")]
        self.assertEqual(len(t_cmds), 1, f"Expected explicit T <id> <target> <amount> from Miner 1 to Carrier 2: {cmds}")
        self.assertEqual(len(t_cmds[0].split()), 4, f"Expected 4 tokens in T command: {t_cmds[0]}")

        # 2) Clean EOF + <250ms turn budget on 48x32 with 40 rovers
        init_48 = build_init_frame(w=48, h=32, extra_cfg={"turn_ms": 250, "symmetry": "rotational", "archetype": "tournament"})
        cells_48 = [(x, y, ".", 100 if (x + y) % 5 == 0 else 0, 0) for y in range(32) for x in range(48)]
        rovers_48 = [
            (i, 0, 2 + (i % 10), 2 + (i // 10) * 2, 100, 20 if i % 2 == 0 else 0, "MINER" if i % 3 else "STANDARD", 0)
            for i in range(40)
        ]
        turn_48 = build_turn_frame(50, [(0, 500, 1, [1, 1, 1, 1, 0]), (1, 500, 1, [0, 0, 0, 0, 0])], rovers_48, cells_48)
        t0 = time.monotonic()
        proc = subprocess.run(
            [sys.executable, l3_disk_path],
            input=init_48 + turn_48,
            text=True,
            capture_output=True,
            timeout=5,
        )
        elapsed_ms = (time.monotonic() - t0) * 1000
        self.assertEqual(proc.returncode, 0, f"legend3.py exited non-zero on EOF: stderr={proc.stderr}")
        out_lines = proc.stdout.strip().splitlines()
        self.assertEqual(out_lines[0], "READY")
        self.assertTrue(out_lines[1].startswith("50;"), f"Bad turn output line: {out_lines[1]}")
        self.assertLess(elapsed_ms, 500.0)

    def test_downloadable_pdfs_valid_structure(self):
        expectations = {
            os.path.join(ROOT, "public", "legend3_and_igris.pdf"): [b"Legend3Bot", b"IgrisBot"],
            os.path.join(ROOT, "public", "maps_and_changed_files.pdf"): [b"m20", b"x128"],
        }
        for pdf_path, markers in expectations.items():
            self.assertTrue(os.path.exists(pdf_path), f"Missing generated PDF: {pdf_path}")
            with open(pdf_path, "rb") as f:
                data = f.read()
            self.assertTrue(data.startswith(b"%PDF-1.4"), f"Invalid PDF header in {pdf_path}")
            self.assertIn(b"xref", data, f"Missing xref table in {pdf_path}")
            self.assertIn(b"trailer", data, f"Missing trailer in {pdf_path}")
            self.assertTrue(data.rstrip().endswith(b"%%EOF"), f"Missing %%EOF in {pdf_path}")
            for marker in markers:
                self.assertIn(marker, data, f"Missing expected marker {marker!r} in {pdf_path}")

    def test_uno_v5_python_stdlib_mapgen_and_cli(self):
        with open(BOT_SOURCE_TS, "r", encoding="utf-8") as f:
            ts_code = f.read()
        m = re.search(r"export const UNO_V5_PY_SOURCE = String\.raw`(.*?)`;\s*$", ts_code, re.S)
        self.assertIsNotNone(m, "Could not extract UNO_V5_PY_SOURCE from src/game/botSource.ts")
        uno_src = m.group(1)

        uno_disk_path = os.path.join(ROOT, "src", "game", "bots", "KULDEEP", "uno_v5.py")
        with open(uno_disk_path, "r", encoding="utf-8") as f:
            disk_src = f.read()
        self.assertEqual(uno_src, disk_src, "UNO_V5_PY_SOURCE in botSource.ts must match src/game/bots/KULDEEP/uno_v5.py")

        tree = ast.parse(uno_src)
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(imports <= {"math", "sys"}, f"Unexpected imports in uno_v5.py: {imports}")

        spec = importlib.util.spec_from_file_location("uno_v5_py_bot", uno_disk_path)
        mod = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(mod)

        # Verify SplitMix64 map generator inside uno_v5.py matches official m01 tournament metrics
        m01_cfg = {
            "width": 36,
            "height": 24,
            "rock_pct": 45,
            "hazard_pct": 4,
            "ore_clusters": 7,
            "ore_peak": 140,
            "oil_pct": 3,
            "portal_pairs": 1,
        }
        m01 = mod.generate_map(m01_cfg, 2, 11)
        self.assertEqual(sum(m01["ore"]), 32590)
        self.assertEqual(sum(m01["hazard"]), 30)
        self.assertEqual(sum(m01["oil"]), 40)

        init_txt = build_init_frame(w=12, h=12)
        cells = [(x, y, ".", 120 if (x, y) == (4, 4) else 0, 0) for y in range(12) for x in range(12)]
        turn_txt = build_turn_frame(
            turn=1,
            players=[(0, 200, 1, [0, 0, 0, 0, 0]), (1, 200, 1, [0, 0, 0, 0, 0])],
            rovers=[(1, 0, 2, 2, 100, 0, "STANDARD", 0)],
            cells=cells,
        )
        proc = subprocess.run(
            [sys.executable, uno_disk_path],
            input=init_txt + turn_txt,
            text=True,
            capture_output=True,
            timeout=5,
        )
        self.assertEqual(proc.returncode, 0, f"uno_v5.py exited non-zero on EOF: stderr={proc.stderr}")
        out_lines = proc.stdout.strip().splitlines()
        self.assertEqual(out_lines[0], "READY")
        self.assertTrue(out_lines[1].startswith("1;"), f"Bad turn output line: {out_lines[1]}")
        self.assertIn("S STANDARD", out_lines[1])


if __name__ == "__main__":
    unittest.main()


