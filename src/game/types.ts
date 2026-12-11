export type UpgradeType = 'CARGO' | 'DRILL' | 'ARMOR' | 'WEAPON' | 'SENSOR';
export const UPGRADE_NAMES: UpgradeType[] = ['CARGO', 'DRILL', 'ARMOR', 'WEAPON', 'SENSOR'];

export type RoverClass = 'STANDARD' | 'MINER' | 'CARRIER' | 'SCOUT';
export const ROVER_CLASSES: RoverClass[] = ['STANDARD', 'MINER', 'CARRIER', 'SCOUT'];

export type BotProfileId =
  | 'legend_3'
  | 'igris'
  | 'legend'
  | 'legend_2'
  | 'conquest_heuristic'
  | 'starter_python_plus'
  | 'starter_python'
  | 'starter_cpp'
  | 'omni_bot'
  | 'killer_bot'
  | 'killer_bot_2'
  | 'uno_v3'
  | 'uno_v4'
  | 'uno_v5'
  | 'apex_bot';

export type MapSymmetry =
  | 'rotational'
  | 'horizontal'
  | 'vertical'
  | 'diagonal'
  | 'quad'
  | 'asymmetric';

export type MapArchetype =
  | 'tournament'
  | 'standard'
  | 'open_plains'
  | 'labyrinth'
  | 'choke_bridge'
  | 'islands'
  | 'fortress'
  | 'central_king'
  | 'dual_lane'
  | 'diagonal_split'
  | 'oil_swamp'
  | 'minefield'
  | 'portal_nexus'
  | 'ore_rush'
  | 'ore_scarcity'
  | 'vault_brawl'
  | 'marathon'
  | 'asymmetric_siege'
  | 'asymmetric_rich_vs_close'
  | 'asymmetric_chaos'
  | 'crossroads'
  | 'spiral'
  | 'checker_pillars'
  | 'floating_portals';

export interface TournamentMapSpec {
  id: string;
  name?: string;
  category?: 'official' | 'symmetric' | 'asymmetric' | 'advance';
  symmetry?: MapSymmetry;
  archetype?: MapArchetype;
  width: number;
  height: number;
  seed: number;
  ore: number;
  rock_pct: number;
  mines: number;
  oil: number;
  configOverrides?: Partial<GameConfig>;
}

export interface GameConfig {
  width: number;
  height: number;
  max_turns: number;
  rock_pct: number;
  hazard_pct: number;
  ore_clusters: number;
  ore_peak: number;
  oil_pct: number;
  portal_pairs: number;
  symmetry?: MapSymmetry;
  archetype?: MapArchetype;

  start_bank: number;
  start_rovers: number;
  spawn_cost: number;
  max_rovers: number;

  base_hp: number;
  base_cargo: number;
  base_mine: number;
  base_attack: number;
  base_vision: number;
  base_sense: number;
  attack_range: number;
  transfer_range: number;

  miner_cost: number;
  miner_hp: number;
  miner_cargo: number;
  miner_mine: number;
  miner_attack: number;
  miner_vision: number;
  miner_sense: number;

  carrier_cost: number;
  carrier_hp: number;
  carrier_cargo: number;
  carrier_mine: number;
  carrier_attack: number;
  carrier_vision: number;
  carrier_sense: number;

  scout_cost: number;
  scout_hp: number;
  scout_cargo: number;
  scout_mine: number;
  scout_attack: number;
  scout_vision: number;
  scout_sense: number;

  max_level: number;
  up_cost_1: number;
  up_cost_2: number;
  up_cost_3: number;
  up_hp: number;
  up_cargo: number;
  up_mine: number;
  up_attack: number;
  up_vision: number;
  up_sense: number;

  hazard_damage: number;
  scan_cost: number;
  scan_radius: number;
  turret_damage: number;
  turret_range: number;
  salvage_pct: number;
  bounty_pct: number;
  raid_rate: number;
  deposit_range: number;
}

export interface GeneratedMap {
  width: number;
  height: number;
  seed: number;
  players: number;
  symmetry?: MapSymmetry;
  archetype?: MapArchetype;
  rock: Uint8Array;
  hazard: Uint8Array;
  oil: Uint8Array;
  ore: Int32Array;
  portalAt: Int32Array;
  portals: Array<[number, number]>;
  sites: Array<[number, number]>;
  totalOre: number;
  rockCount: number;
  rockPct: number;
  mineCount: number;
  oilCount: number;
}

export interface Rover {
  id: number;
  owner: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  cargo: number;
  maxCargo: number;
  cls: RoverClass;
  stuck: boolean;
}

export interface PlayerStats {
  index: number;
  name: string;
  botId: BotProfileId;
  bank: number;
  levels: Record<UpgradeType, number>;
  eliminated: boolean;
  elimTurn: number;
  mined: number;
  deposited: number;
  raided: number;
  raidedFrom: number;
  picked: number;
  transferred: number;
  kills: number;
  lost: number;
  spawned: number;
  scans: number;
}

export type TurnEvent =
  | { type: 'atk'; roverId: number; targetId: number; owner: number }
  | { type: 'die'; roverId: number; cause: string }
  | { type: 'up'; player: number; upgrade: UpgradeType; level: number }
  | { type: 'warp'; roverId: number; from: number; to: number }
  | { type: 'haz'; roverId: number; x: number; y: number }
  | { type: 'pick'; roverId: number; amount: number }
  | { type: 'scan'; roverId: number; player: number }
  | { type: 'xfer'; roverId: number; targetId: number; amount: number }
  | { type: 'turret'; vaultOwner: number; roverId: number }
  | { type: 'dep'; roverId: number; owner: number; amount: number }
  | { type: 'raid'; roverId: number; fromPlayer: number; amount: number }
  | { type: 'spawn'; roverId: number; owner: number; cls: RoverClass }
  | { type: 'elim'; player: number; reason: string };

export interface TurnSnapshot {
  turn: number;
  rovers: Rover[];
  ore: Int32Array;
  coins: Int32Array;
  hazard: Uint8Array;
  players: Array<{
    bank: number;
    alive: boolean;
    levels: Record<UpgradeType, number>;
    roverCount: number;
    cargoHeld: number;
    mined: number;
    deposited: number;
    kills: number;
    lost: number;
  }>;
  events: TurnEvent[];
  visibleMasks: Uint8Array[];
  sensedMasks: Uint8Array[];
  revealedMasks: Uint8Array[];
}

export interface MatchReplay {
  mapId: string;
  seed: number;
  width: number;
  height: number;
  numPlayers: number;
  config: GameConfig;
  initialMap: GeneratedMap;
  turns: TurnSnapshot[];
  finalPlayers: Array<PlayerStats & { rank: number; roversAlive: number }>;
  winner: number; // -1 for tie or 1P
  durationMs: number;
}

export type ActionKind = 'M' | 'X' | 'A' | 'T' | 'R';
export type DirChar = 'N' | 'E' | 'S' | 'W';

export interface RoverAction {
  kind: ActionKind;
  dir?: number; // 0:N, 1:E, 2:S, 3:W
  target?: number;
  amount?: number;
}

export interface TurnDecisions {
  acts: Map<number, RoverAction>;
  spawn: RoverClass | null;
  upgrade: UpgradeType | null;
}
