import { GameConfig, MapArchetype, MapSymmetry, TournamentMapSpec } from './types';

export const TOURNAMENT_MAPS: TournamentMapSpec[] = [
  { id: 'm01', width: 36, height: 24, seed: 11, ore: 32590, rock_pct: 16.0, mines: 30, oil: 40 },
  { id: 'm02', width: 36, height: 24, seed: 36, ore: 32094, rock_pct: 35.0, mines: 20, oil: 60 },
  { id: 'm03', width: 40, height: 24, seed: 173, ore: 36968, rock_pct: 16.0, mines: 26, oil: 66 },
  { id: 'm04', width: 24, height: 40, seed: 68, ore: 41070, rock_pct: 16.0, mines: 24, oil: 50 },
  { id: 'm05', width: 24, height: 40, seed: 213, ore: 40396, rock_pct: 21.5, mines: 24, oil: 58 },
  { id: 'm06', width: 40, height: 24, seed: 129, ore: 41810, rock_pct: 21.9, mines: 38, oil: 52 },
  { id: 'm07', width: 40, height: 24, seed: 50, ore: 42542, rock_pct: 35.8, mines: 28, oil: 32 },
  { id: 'm08', width: 24, height: 40, seed: 152, ore: 35718, rock_pct: 39.6, mines: 24, oil: 36 },
  { id: 'm09', width: 32, height: 32, seed: 25, ore: 38034, rock_pct: 16.0, mines: 36, oil: 66 },
  { id: 'm10', width: 32, height: 32, seed: 44, ore: 43166, rock_pct: 18.8, mines: 28, oil: 64 },
  { id: 'm11', width: 32, height: 32, seed: 128, ore: 37806, rock_pct: 21.3, mines: 24, oil: 72 },
  { id: 'm12', width: 32, height: 32, seed: 94, ore: 47092, rock_pct: 23.2, mines: 36, oil: 48 },
  { id: 'm13', width: 32, height: 32, seed: 34, ore: 34792, rock_pct: 26.4, mines: 26, oil: 52 },
  { id: 'm14', width: 32, height: 32, seed: 165, ore: 36018, rock_pct: 39.3, mines: 22, oil: 36 },
  { id: 'm15', width: 28, height: 40, seed: 16, ore: 42326, rock_pct: 16.1, mines: 30, oil: 44 },
  { id: 'm16', width: 28, height: 40, seed: 42, ore: 44436, rock_pct: 35.4, mines: 24, oil: 44 },
  { id: 'm17', width: 44, height: 28, seed: 132, ore: 41290, rock_pct: 16.2, mines: 22, oil: 82 },
  { id: 'm18', width: 44, height: 28, seed: 127, ore: 41386, rock_pct: 34.6, mines: 22, oil: 90 },
  { id: 'm19', width: 48, height: 32, seed: 82, ore: 43312, rock_pct: 16.4, mines: 38, oil: 76 },
  { id: 'm20', width: 48, height: 32, seed: 213, ore: 50304, rock_pct: 29.3, mines: 34, oil: 58 },
];

export const ARCHETYPE_LABELS: Record<MapArchetype, string> = {
  tournament: 'Official Cavern',
  standard: 'Classic Cavern',
  open_plains: 'Open Plains',
  labyrinth: 'Labyrinth Maze',
  choke_bridge: 'Choke Bridge',
  islands: 'Archipelago Islands',
  fortress: 'Twin Fortresses',
  central_king: 'King of the Hill',
  dual_lane: 'Dual Lane Highway',
  diagonal_split: 'Diagonal Ridge',
  oil_swamp: 'Oil Swamp',
  minefield: 'Minefield Gauntlet',
  portal_nexus: 'Portal Nexus',
  ore_rush: 'Ore Rush',
  ore_scarcity: 'Barren Scarcity',
  vault_brawl: 'Micro Brawl',
  marathon: 'Marathon Macro',
  asymmetric_siege: 'Asymmetric Siege',
  asymmetric_rich_vs_close: 'Rich vs Close',
  asymmetric_chaos: 'Asymmetric Chaos',
  crossroads: 'Crossroads',
  spiral: 'Spiral Arena',
  checker_pillars: 'Pillar Ruins',
  floating_portals: 'Floating Portals',
};

export const SYMMETRY_LABELS: Record<MapSymmetry, string> = {
  rotational: '180° Rotational',
  horizontal: 'Horizontal Mirror',
  vertical: 'Vertical Mirror',
  diagonal: 'Diagonal Mirror',
  quad: '4-Way Quad Mirror',
  asymmetric: 'Asymmetric',
};

interface ExtendedBlueprint {
  id: string;
  name: string;
  symmetry: MapSymmetry;
  archetype: MapArchetype;
  width: number;
  height: number;
  seed: number;
  overrides?: Partial<GameConfig>;
}

const BLUEPRINTS: ExtendedBlueprint[] = [
  // === 1. OPEN PLAINS (6) ===
  { id: 'x001', name: 'Dusty Steppe', symmetry: 'rotational', archetype: 'open_plains', width: 32, height: 24, seed: 1001, overrides: { rock_pct: 3, ore_clusters: 8 } },
  { id: 'x002', name: 'Mirror Flats', symmetry: 'horizontal', archetype: 'open_plains', width: 40, height: 24, seed: 1002, overrides: { rock_pct: 5, ore_clusters: 9 } },
  { id: 'x003', name: 'Horizon Meadow', symmetry: 'vertical', archetype: 'open_plains', width: 28, height: 36, seed: 1003, overrides: { rock_pct: 4, ore_clusters: 8 } },
  { id: 'x004', name: 'Sunburst Square', symmetry: 'diagonal', archetype: 'open_plains', width: 32, height: 32, seed: 1004, overrides: { rock_pct: 6, portal_pairs: 2 } },
  { id: 'x005', name: 'Quad Savanna', symmetry: 'quad', archetype: 'open_plains', width: 36, height: 36, seed: 1005, overrides: { rock_pct: 2, ore_clusters: 10 } },
  { id: 'x006', name: 'Zero-Cover Blitz', symmetry: 'rotational', archetype: 'open_plains', width: 28, height: 20, seed: 1006, overrides: { rock_pct: 0, hazard_pct: 2, oil_pct: 1 } },

  // === 2. LABYRINTH MAZE (6) ===
  { id: 'x007', name: 'Iron Labyrinth', symmetry: 'rotational', archetype: 'labyrinth', width: 33, height: 25, seed: 1011, overrides: { ore_clusters: 9, portal_pairs: 1 } },
  { id: 'x008', name: 'Catacomb Mirror', symmetry: 'horizontal', archetype: 'labyrinth', width: 37, height: 25, seed: 1012, overrides: { ore_clusters: 10, hazard_pct: 5 } },
  { id: 'x009', name: 'Vertical Vaults Maze', symmetry: 'vertical', archetype: 'labyrinth', width: 25, height: 37, seed: 1013, overrides: { ore_clusters: 10 } },
  { id: 'x010', name: 'Square Daedalus', symmetry: 'diagonal', archetype: 'labyrinth', width: 31, height: 31, seed: 1014, overrides: { ore_clusters: 8, portal_pairs: 2 } },
  { id: 'x011', name: 'Quad Hedge Maze', symmetry: 'quad', archetype: 'labyrinth', width: 35, height: 35, seed: 1015, overrides: { ore_clusters: 11 } },
  { id: 'x012', name: 'Grand Minotaur', symmetry: 'rotational', archetype: 'labyrinth', width: 45, height: 31, seed: 1016, overrides: { ore_clusters: 14, portal_pairs: 2 } },

  // === 3. CHOKE BRIDGE (6) ===
  { id: 'x013', name: 'Single Span', symmetry: 'horizontal', archetype: 'choke_bridge', width: 36, height: 24, seed: 1021, overrides: { rock_pct: 22, ore_clusters: 8 } },
  { id: 'x014', name: 'Twin Crossings', symmetry: 'rotational', archetype: 'choke_bridge', width: 40, height: 26, seed: 1022, overrides: { rock_pct: 20, ore_clusters: 9 } },
  { id: 'x015', name: 'North-South Causeway', symmetry: 'vertical', archetype: 'choke_bridge', width: 26, height: 40, seed: 1023, overrides: { rock_pct: 24, ore_clusters: 9 } },
  { id: 'x016', name: 'Quad Isthmus', symmetry: 'quad', archetype: 'choke_bridge', width: 36, height: 36, seed: 1024, overrides: { rock_pct: 18, portal_pairs: 1 } },
  { id: 'x017', name: 'Bottleneck Gorge', symmetry: 'horizontal', archetype: 'choke_bridge', width: 44, height: 24, seed: 1025, overrides: { rock_pct: 28, hazard_pct: 6 } },
  { id: 'x018', name: 'Bridge & Warp', symmetry: 'rotational', archetype: 'choke_bridge', width: 34, height: 28, seed: 1026, overrides: { rock_pct: 25, portal_pairs: 2 } },

  // === 4. ARCHIPELAGO ISLANDS (6) ===
  { id: 'x019', name: 'Coral Atolls', symmetry: 'rotational', archetype: 'islands', width: 36, height: 28, seed: 1031, overrides: { portal_pairs: 2, ore_clusters: 8 } },
  { id: 'x020', name: 'Twin Reefs', symmetry: 'horizontal', archetype: 'islands', width: 40, height: 28, seed: 1032, overrides: { portal_pairs: 3, ore_clusters: 9 } },
  { id: 'x021', name: 'Sky Archipelago', symmetry: 'vertical', archetype: 'islands', width: 28, height: 40, seed: 1033, overrides: { portal_pairs: 3, ore_clusters: 9 } },
  { id: 'x022', name: 'Diagonal Keys', symmetry: 'diagonal', archetype: 'islands', width: 34, height: 34, seed: 1034, overrides: { portal_pairs: 2, ore_clusters: 8 } },
  { id: 'x023', name: 'Quad Atoll Ring', symmetry: 'quad', archetype: 'islands', width: 36, height: 36, seed: 1035, overrides: { portal_pairs: 2, ore_clusters: 10 } },
  { id: 'x024', name: 'Shattered Sea', symmetry: 'rotational', archetype: 'islands', width: 46, height: 32, seed: 1036, overrides: { portal_pairs: 4, ore_clusters: 12 } },

  // === 5. TWIN FORTRESSES (6) ===
  { id: 'x025', name: 'Iron Bastions', symmetry: 'rotational', archetype: 'fortress', width: 36, height: 24, seed: 1041, overrides: { rock_pct: 16, ore_clusters: 8 } },
  { id: 'x026', name: 'Mirror Citadels', symmetry: 'horizontal', archetype: 'fortress', width: 42, height: 26, seed: 1042, overrides: { rock_pct: 18, ore_clusters: 9 } },
  { id: 'x027', name: 'North-South Keeps', symmetry: 'vertical', archetype: 'fortress', width: 26, height: 42, seed: 1043, overrides: { rock_pct: 18, ore_clusters: 9 } },
  { id: 'x028', name: 'Diagonal Strongholds', symmetry: 'diagonal', archetype: 'fortress', width: 34, height: 34, seed: 1044, overrides: { rock_pct: 20, portal_pairs: 2 } },
  { id: 'x029', name: 'Quad Bunkers', symmetry: 'quad', archetype: 'fortress', width: 38, height: 38, seed: 1045, overrides: { rock_pct: 15, ore_clusters: 10 } },
  { id: 'x030', name: 'Siege Grounds', symmetry: 'rotational', archetype: 'fortress', width: 44, height: 30, seed: 1046, overrides: { rock_pct: 22, hazard_pct: 6 } },

  // === 6. KING OF THE HILL / CENTRAL MOTHERLODE (6) ===
  { id: 'x031', name: 'Crown Caldera', symmetry: 'rotational', archetype: 'central_king', width: 32, height: 26, seed: 1051, overrides: { rock_pct: 32, ore_clusters: 3, ore_peak: 170 } },
  { id: 'x032', name: 'Center Magnet', symmetry: 'horizontal', archetype: 'central_king', width: 38, height: 24, seed: 1052, overrides: { rock_pct: 28, ore_clusters: 2, ore_peak: 180 } },
  { id: 'x033', name: 'Golden Spire', symmetry: 'vertical', archetype: 'central_king', width: 24, height: 38, seed: 1053, overrides: { rock_pct: 30, ore_clusters: 2, ore_peak: 180 } },
  { id: 'x034', name: 'Diamond Throne', symmetry: 'diagonal', archetype: 'central_king', width: 32, height: 32, seed: 1054, overrides: { rock_pct: 34, ore_clusters: 3, ore_peak: 190 } },
  { id: 'x035', name: 'Quad Crater', symmetry: 'quad', archetype: 'central_king', width: 36, height: 36, seed: 1055, overrides: { rock_pct: 26, ore_clusters: 3, ore_peak: 200 } },
  { id: 'x036', name: 'Center Bloodbath', symmetry: 'rotational', archetype: 'central_king', width: 28, height: 28, seed: 1056, overrides: { rock_pct: 20, ore_clusters: 1, ore_peak: 220 } },

  // === 7. DUAL LANE HIGHWAY (5) ===
  { id: 'x037', name: 'Twin Expressways', symmetry: 'rotational', archetype: 'dual_lane', width: 40, height: 24, seed: 1061, overrides: { rock_pct: 18, ore_clusters: 8 } },
  { id: 'x038', name: 'Parallel Fronts', symmetry: 'horizontal', archetype: 'dual_lane', width: 42, height: 26, seed: 1062, overrides: { rock_pct: 22, ore_clusters: 9 } },
  { id: 'x039', name: 'Vertical Twin Lanes', symmetry: 'vertical', archetype: 'dual_lane', width: 24, height: 42, seed: 1063, overrides: { rock_pct: 20, ore_clusters: 9 } },
  { id: 'x040', name: 'Divided Highway', symmetry: 'quad', archetype: 'dual_lane', width: 36, height: 28, seed: 1064, overrides: { rock_pct: 16, portal_pairs: 2 } },
  { id: 'x041', name: 'Spine Canyon', symmetry: 'rotational', archetype: 'dual_lane', width: 46, height: 28, seed: 1065, overrides: { rock_pct: 26, hazard_pct: 5 } },

  // === 8. DIAGONAL MOUNTAIN PASS (5) ===
  { id: 'x042', name: 'Alpine Ridge', symmetry: 'diagonal', archetype: 'diagonal_split', width: 32, height: 32, seed: 1071, overrides: { rock_pct: 22, ore_clusters: 8 } },
  { id: 'x043', name: 'Slash Divide', symmetry: 'rotational', archetype: 'diagonal_split', width: 36, height: 28, seed: 1072, overrides: { rock_pct: 20, ore_clusters: 8 } },
  { id: 'x044', name: 'Three Passes', symmetry: 'diagonal', archetype: 'diagonal_split', width: 36, height: 36, seed: 1073, overrides: { rock_pct: 25, portal_pairs: 2 } },
  { id: 'x045', name: 'Faultline Rift', symmetry: 'rotational', archetype: 'diagonal_split', width: 40, height: 30, seed: 1074, overrides: { rock_pct: 24, oil_pct: 5 } },
  { id: 'x046', name: 'Grand Cordillera', symmetry: 'diagonal', archetype: 'diagonal_split', width: 40, height: 40, seed: 1075, overrides: { rock_pct: 26, ore_clusters: 10 } },

  // === 9. OIL SWAMP (5) ===
  { id: 'x047', name: 'Tar Basin', symmetry: 'rotational', archetype: 'oil_swamp', width: 34, height: 24, seed: 1081, overrides: { rock_pct: 34, oil_pct: 16 } },
  { id: 'x048', name: 'Slick Marsh', symmetry: 'horizontal', archetype: 'oil_swamp', width: 38, height: 26, seed: 1082, overrides: { rock_pct: 30, oil_pct: 18 } },
  { id: 'x049', name: 'Black Mire', symmetry: 'vertical', archetype: 'oil_swamp', width: 26, height: 38, seed: 1083, overrides: { rock_pct: 32, oil_pct: 20 } },
  { id: 'x050', name: 'Sludge Square', symmetry: 'diagonal', archetype: 'oil_swamp', width: 32, height: 32, seed: 1084, overrides: { rock_pct: 28, oil_pct: 22, portal_pairs: 2 } },
  { id: 'x051', name: 'Quad Bog', symmetry: 'quad', archetype: 'oil_swamp', width: 36, height: 36, seed: 1085, overrides: { rock_pct: 36, oil_pct: 17 } },

  // === 10. MINEFIELD GAUNTLET (5) ===
  { id: 'x052', name: 'Blast Alley', symmetry: 'rotational', archetype: 'minefield', width: 34, height: 24, seed: 1091, overrides: { rock_pct: 34, hazard_pct: 12 } },
  { id: 'x053', name: 'Scout Country', symmetry: 'horizontal', archetype: 'minefield', width: 38, height: 26, seed: 1092, overrides: { rock_pct: 32, hazard_pct: 14 } },
  { id: 'x054', name: 'Tripwire Corridor', symmetry: 'vertical', archetype: 'minefield', width: 24, height: 38, seed: 1093, overrides: { rock_pct: 36, hazard_pct: 13 } },
  { id: 'x055', name: 'Detonation Square', symmetry: 'diagonal', archetype: 'minefield', width: 32, height: 32, seed: 1094, overrides: { rock_pct: 28, hazard_pct: 15 } },
  { id: 'x056', name: 'No Mans Land', symmetry: 'quad', archetype: 'minefield', width: 36, height: 36, seed: 1095, overrides: { rock_pct: 30, hazard_pct: 14, ore_peak: 180 } },

  // === 11. PORTAL NEXUS (5) ===
  { id: 'x057', name: 'Warp Crossroads', symmetry: 'rotational', archetype: 'portal_nexus', width: 36, height: 28, seed: 1101, overrides: { rock_pct: 46, portal_pairs: 4 } },
  { id: 'x058', name: 'Rift Mirror', symmetry: 'horizontal', archetype: 'portal_nexus', width: 40, height: 26, seed: 1102, overrides: { rock_pct: 44, portal_pairs: 4 } },
  { id: 'x059', name: 'Wormhole Spire', symmetry: 'vertical', archetype: 'portal_nexus', width: 28, height: 40, seed: 1103, overrides: { rock_pct: 45, portal_pairs: 4 } },
  { id: 'x060', name: 'Stargate Matrix', symmetry: 'diagonal', archetype: 'portal_nexus', width: 34, height: 34, seed: 1104, overrides: { rock_pct: 42, portal_pairs: 5 } },
  { id: 'x061', name: 'Hyperlink Vaults', symmetry: 'quad', archetype: 'portal_nexus', width: 40, height: 40, seed: 1105, overrides: { rock_pct: 48, portal_pairs: 3 } },

  // === 12. ORE RUSH (5) ===
  { id: 'x062', name: 'El Dorado', symmetry: 'rotational', archetype: 'ore_rush', width: 36, height: 26, seed: 1111, overrides: { rock_pct: 38, ore_clusters: 14, ore_peak: 240 } },
  { id: 'x063', name: 'Crystal Bonanza', symmetry: 'horizontal', archetype: 'ore_rush', width: 40, height: 28, seed: 1112, overrides: { rock_pct: 36, ore_clusters: 15, ore_peak: 260 } },
  { id: 'x064', name: 'Gold Vein Canyon', symmetry: 'vertical', archetype: 'ore_rush', width: 28, height: 40, seed: 1113, overrides: { rock_pct: 40, ore_clusters: 15, ore_peak: 250 } },
  { id: 'x065', name: 'Motherlode Square', symmetry: 'diagonal', archetype: 'ore_rush', width: 36, height: 36, seed: 1114, overrides: { rock_pct: 35, ore_clusters: 16, ore_peak: 280 } },
  { id: 'x066', name: 'Quad Klondike', symmetry: 'quad', archetype: 'ore_rush', width: 38, height: 38, seed: 1115, overrides: { rock_pct: 34, ore_clusters: 14, ore_peak: 260 } },

  // === 13. BARREN SCARCITY (5) ===
  { id: 'x067', name: 'Dustbowl Scrap', symmetry: 'rotational', archetype: 'ore_scarcity', width: 32, height: 22, seed: 1121, overrides: { rock_pct: 42, ore_clusters: 3, ore_peak: 75 } },
  { id: 'x068', name: 'Famine Front', symmetry: 'horizontal', archetype: 'ore_scarcity', width: 34, height: 24, seed: 1122, overrides: { rock_pct: 38, ore_clusters: 2, ore_peak: 70 } },
  { id: 'x069', name: 'Austerity Spire', symmetry: 'vertical', archetype: 'ore_scarcity', width: 22, height: 34, seed: 1123, overrides: { rock_pct: 40, ore_clusters: 3, ore_peak: 70 } },
  { id: 'x070', name: 'Lean Wasteland', symmetry: 'diagonal', archetype: 'ore_scarcity', width: 28, height: 28, seed: 1124, overrides: { rock_pct: 35, ore_clusters: 2, ore_peak: 65 } },
  { id: 'x071', name: 'Raid or Starve', symmetry: 'quad', archetype: 'ore_scarcity', width: 32, height: 32, seed: 1125, overrides: { rock_pct: 32, ore_clusters: 2, ore_peak: 60 } },

  // === 14. MICRO BRAWL (5) ===
  { id: 'x072', name: 'Pocket Cage 16x16', symmetry: 'rotational', archetype: 'vault_brawl', width: 16, height: 16, seed: 1131, overrides: { rock_pct: 28, ore_clusters: 3, portal_pairs: 0 } },
  { id: 'x073', name: 'Knife Fight 18x14', symmetry: 'horizontal', archetype: 'vault_brawl', width: 18, height: 14, seed: 1132, overrides: { rock_pct: 24, ore_clusters: 3, portal_pairs: 0 } },
  { id: 'x074', name: 'Short Fuse 20x16', symmetry: 'rotational', archetype: 'vault_brawl', width: 20, height: 16, seed: 1133, overrides: { rock_pct: 32, ore_clusters: 4, portal_pairs: 1 } },
  { id: 'x075', name: 'Pit Arena 20x20', symmetry: 'diagonal', archetype: 'vault_brawl', width: 20, height: 20, seed: 1134, overrides: { rock_pct: 26, ore_clusters: 4, portal_pairs: 1 } },
  { id: 'x076', name: 'Quad Skirmish 22x18', symmetry: 'quad', archetype: 'vault_brawl', width: 22, height: 18, seed: 1135, overrides: { rock_pct: 28, ore_clusters: 4, portal_pairs: 1 } },

  // === 15. MARATHON MACRO (4) ===
  { id: 'x077', name: 'Continental 52x32', symmetry: 'rotational', archetype: 'marathon', width: 52, height: 32, seed: 1141, overrides: { rock_pct: 42, ore_clusters: 12, portal_pairs: 2 } },
  { id: 'x078', name: 'Grand Theater 56x36', symmetry: 'horizontal', archetype: 'marathon', width: 56, height: 36, seed: 1142, overrides: { rock_pct: 44, ore_clusters: 14, portal_pairs: 3 } },
  { id: 'x079', name: 'Titan Grid 48x48', symmetry: 'diagonal', archetype: 'marathon', width: 48, height: 48, seed: 1143, overrides: { rock_pct: 40, ore_clusters: 15, portal_pairs: 3 } },
  { id: 'x080', name: 'Long Horizon 60x32', symmetry: 'vertical', archetype: 'marathon', width: 60, height: 32, seed: 1144, overrides: { rock_pct: 38, ore_clusters: 14, portal_pairs: 3 } },

  // === 16. CROSSROADS (4) ===
  { id: 'x081', name: 'Four-Way Plaza', symmetry: 'rotational', archetype: 'crossroads', width: 34, height: 26, seed: 1151, overrides: { rock_pct: 52, ore_clusters: 8 } },
  { id: 'x082', name: 'Grand Boulevard', symmetry: 'horizontal', archetype: 'crossroads', width: 38, height: 28, seed: 1152, overrides: { rock_pct: 50, ore_clusters: 9 } },
  { id: 'x083', name: 'Axis Junction', symmetry: 'diagonal', archetype: 'crossroads', width: 34, height: 34, seed: 1153, overrides: { rock_pct: 48, ore_clusters: 9, portal_pairs: 2 } },
  { id: 'x084', name: 'Quad Intersection', symmetry: 'quad', archetype: 'crossroads', width: 38, height: 38, seed: 1154, overrides: { rock_pct: 54, ore_clusters: 10 } },

  // === 17. SPIRAL ARENA (4) ===
  { id: 'x085', name: 'Vortex Coil', symmetry: 'rotational', archetype: 'spiral', width: 32, height: 28, seed: 1161, overrides: { ore_clusters: 8, portal_pairs: 1 } },
  { id: 'x086', name: 'Nautilus Shell', symmetry: 'rotational', archetype: 'spiral', width: 36, height: 36, seed: 1162, overrides: { ore_clusters: 10, portal_pairs: 2 } },
  { id: 'x087', name: 'Cyclone Labyrinth', symmetry: 'rotational', archetype: 'spiral', width: 40, height: 32, seed: 1163, overrides: { ore_clusters: 11, hazard_pct: 5 } },
  { id: 'x088', name: 'Galactic Swirl', symmetry: 'rotational', archetype: 'spiral', width: 44, height: 36, seed: 1164, overrides: { ore_clusters: 12, portal_pairs: 2 } },

  // === 18. PILLAR RUINS (4) ===
  { id: 'x089', name: 'Colonnade Court', symmetry: 'rotational', archetype: 'checker_pillars', width: 34, height: 24, seed: 1171, overrides: { ore_clusters: 8 } },
  { id: 'x090', name: 'Marble Ruins', symmetry: 'horizontal', archetype: 'checker_pillars', width: 38, height: 26, seed: 1172, overrides: { ore_clusters: 9, hazard_pct: 5 } },
  { id: 'x091', name: 'Shattered Temple', symmetry: 'diagonal', archetype: 'checker_pillars', width: 32, height: 32, seed: 1173, overrides: { ore_clusters: 8, portal_pairs: 2 } },
  { id: 'x092', name: 'Quad Pillars', symmetry: 'quad', archetype: 'checker_pillars', width: 36, height: 36, seed: 1174, overrides: { ore_clusters: 10 } },

  // === 19. VARIED ASPECT & SYMMETRY STANDARD CAVERNS (6) ===
  { id: 'x093', name: 'Ultra-Wide Corridor', symmetry: 'horizontal', archetype: 'standard', width: 48, height: 18, seed: 1181, overrides: { rock_pct: 42, ore_clusters: 8 } },
  { id: 'x094', name: 'Ultra-Tall Shaft', symmetry: 'vertical', archetype: 'standard', width: 18, height: 48, seed: 1182, overrides: { rock_pct: 42, ore_clusters: 8 } },
  { id: 'x095', name: 'Diagonal Cavern 28', symmetry: 'diagonal', archetype: 'standard', width: 28, height: 28, seed: 1183, overrides: { rock_pct: 44, ore_clusters: 7 } },
  { id: 'x096', name: 'Quad Cavern 36', symmetry: 'quad', archetype: 'standard', width: 36, height: 36, seed: 1184, overrides: { rock_pct: 45, ore_clusters: 9 } },
  { id: 'x097', name: 'Horizontal Cavern 40', symmetry: 'horizontal', archetype: 'standard', width: 40, height: 28, seed: 1185, overrides: { rock_pct: 46, ore_clusters: 8 } },
  { id: 'x098', name: 'Vertical Cavern 28', symmetry: 'vertical', archetype: 'standard', width: 28, height: 40, seed: 1186, overrides: { rock_pct: 46, ore_clusters: 8 } },

  // === 20. ASYMMETRIC: SIEGE vs OPEN PLAINS (6) ===
  { id: 'x099', name: 'Highland Bastion', symmetry: 'asymmetric', archetype: 'asymmetric_siege', width: 36, height: 24, seed: 2001, overrides: { ore_clusters: 8, portal_pairs: 1 } },
  { id: 'x100', name: 'Crag vs Steppe', symmetry: 'asymmetric', archetype: 'asymmetric_siege', width: 40, height: 26, seed: 2002, overrides: { ore_clusters: 9, portal_pairs: 2 } },
  { id: 'x101', name: 'Cliffside Hold', symmetry: 'asymmetric', archetype: 'asymmetric_siege', width: 32, height: 32, seed: 2003, overrides: { ore_clusters: 8, hazard_pct: 5 } },
  { id: 'x102', name: 'Vertical Siege', symmetry: 'asymmetric', archetype: 'asymmetric_siege', width: 26, height: 40, seed: 2004, overrides: { ore_clusters: 9, portal_pairs: 1 } },
  { id: 'x103', name: 'Breakout Citadel', symmetry: 'asymmetric', archetype: 'asymmetric_siege', width: 44, height: 28, seed: 2005, overrides: { ore_clusters: 10, oil_pct: 4 } },
  { id: 'x104', name: 'Tight Siege Pocket', symmetry: 'asymmetric', archetype: 'asymmetric_siege', width: 28, height: 24, seed: 2006, overrides: { ore_clusters: 6 } },

  // === 21. ASYMMETRIC: RICH BACKFIELD vs CLOSE CENTER (6) ===
  { id: 'x105', name: 'Vanguard vs Vault', symmetry: 'asymmetric', archetype: 'asymmetric_rich_vs_close', width: 36, height: 24, seed: 2011, overrides: { ore_clusters: 7, portal_pairs: 1 } },
  { id: 'x106', name: 'Deep Mine vs Forward', symmetry: 'asymmetric', archetype: 'asymmetric_rich_vs_close', width: 40, height: 28, seed: 2012, overrides: { ore_clusters: 8, portal_pairs: 2 } },
  { id: 'x107', name: 'Corner Hoard vs Hub', symmetry: 'asymmetric', archetype: 'asymmetric_rich_vs_close', width: 32, height: 32, seed: 2013, overrides: { ore_clusters: 7, hazard_pct: 5 } },
  { id: 'x108', name: 'Tall Asymmetric Trade', symmetry: 'asymmetric', archetype: 'asymmetric_rich_vs_close', width: 28, height: 40, seed: 2014, overrides: { ore_clusters: 8 } },
  { id: 'x109', name: 'Wide Gold Gamble', symmetry: 'asymmetric', archetype: 'asymmetric_rich_vs_close', width: 46, height: 26, seed: 2015, overrides: { ore_clusters: 9, portal_pairs: 2 } },
  { id: 'x110', name: 'Blitz Rich vs Close', symmetry: 'asymmetric', archetype: 'asymmetric_rich_vs_close', width: 26, height: 22, seed: 2016, overrides: { ore_clusters: 5 } },

  // === 22. ASYMMETRIC: CHAOS & ORGANIC VARIETY (8) ===
  { id: 'x111', name: 'Wilderness Drift', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 36, height: 24, seed: 2021, overrides: { rock_pct: 42, ore_clusters: 8 } },
  { id: 'x112', name: 'Skewed Horizon', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 40, height: 24, seed: 2022, overrides: { rock_pct: 46, ore_clusters: 9, portal_pairs: 2 } },
  { id: 'x113', name: 'Uneven Fault', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 26, height: 38, seed: 2023, overrides: { rock_pct: 40, ore_clusters: 8, oil_pct: 6 } },
  { id: 'x114', name: 'Broken Square', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 32, height: 32, seed: 2024, overrides: { rock_pct: 45, ore_clusters: 9, hazard_pct: 6 } },
  { id: 'x115', name: 'Outlier Pocket', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 38, height: 28, seed: 2025, overrides: { rock_pct: 38, ore_clusters: 10, portal_pairs: 2 } },
  { id: 'x116', name: 'Wild Canyon', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 44, height: 28, seed: 2026, overrides: { rock_pct: 48, ore_clusters: 10 } },
  { id: 'x117', name: 'Cratered Wastes', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 34, height: 34, seed: 2027, overrides: { rock_pct: 34, ore_clusters: 11, hazard_pct: 7 } },
  { id: 'x118', name: 'Frontier Scramble', symmetry: 'asymmetric', archetype: 'asymmetric_chaos', width: 30, height: 22, seed: 2028, overrides: { rock_pct: 36, ore_clusters: 7 } },

  // === 23. ASYMMETRIC ARCHETYPE CROSSOVERS (10) ===
  { id: 'x119', name: 'Asymmetric Plains', symmetry: 'asymmetric', archetype: 'open_plains', width: 36, height: 24, seed: 2031, overrides: { rock_pct: 6, ore_clusters: 9 } },
  { id: 'x120', name: 'Asymmetric Maze', symmetry: 'asymmetric', archetype: 'labyrinth', width: 33, height: 25, seed: 2032, overrides: { ore_clusters: 9, portal_pairs: 1 } },
  { id: 'x121', name: 'Asymmetric Bridge', symmetry: 'asymmetric', archetype: 'choke_bridge', width: 38, height: 26, seed: 2033, overrides: { rock_pct: 22, ore_clusters: 8 } },
  { id: 'x122', name: 'Asymmetric Islands', symmetry: 'asymmetric', archetype: 'islands', width: 36, height: 28, seed: 2034, overrides: { portal_pairs: 3, ore_clusters: 9 } },
  { id: 'x123', name: 'Asymmetric Swamp', symmetry: 'asymmetric', archetype: 'oil_swamp', width: 34, height: 26, seed: 2035, overrides: { rock_pct: 34, oil_pct: 18 } },
  { id: 'x124', name: 'Asymmetric Minefield', symmetry: 'asymmetric', archetype: 'minefield', width: 36, height: 26, seed: 2036, overrides: { rock_pct: 32, hazard_pct: 13 } },
  { id: 'x125', name: 'Asymmetric Nexus', symmetry: 'asymmetric', archetype: 'portal_nexus', width: 38, height: 28, seed: 2037, overrides: { rock_pct: 44, portal_pairs: 4 } },
  { id: 'x126', name: 'Asymmetric Gold Rush', symmetry: 'asymmetric', archetype: 'ore_rush', width: 36, height: 28, seed: 2038, overrides: { rock_pct: 36, ore_clusters: 14, ore_peak: 240 } },
  { id: 'x127', name: 'Asymmetric Scarcity', symmetry: 'asymmetric', archetype: 'ore_scarcity', width: 30, height: 24, seed: 2039, overrides: { rock_pct: 38, ore_clusters: 3, ore_peak: 70 } },
  { id: 'x128', name: 'Asymmetric Marathon', symmetry: 'asymmetric', archetype: 'marathon', width: 52, height: 32, seed: 2040, overrides: { rock_pct: 42, ore_clusters: 13, portal_pairs: 3 } },
];

const EXTENDED_METRICS: Record<string, { ore: number; rock_pct: number; mines: number; oil: number }> = {
  x001:{ore:41028,rock_pct:3.4,mines:16,oil:36}, x002:{ore:44058,rock_pct:3.5,mines:48,oil:84},
  x003:{ore:35843,rock_pct:3.2,mines:32,oil:100}, x004:{ore:35596,rock_pct:7.3,mines:29,oil:104},
  x005:{ore:107326,rock_pct:1.9,mines:32,oil:84}, x006:{ore:23334,rock_pct:0,mines:12,oil:12},
  x007:{ore:35149,rock_pct:32.5,mines:16,oil:50}, x008:{ore:34407,rock_pct:31.4,mines:23,oil:34},
  x009:{ore:40057,rock_pct:33.7,mines:14,oil:26}, x010:{ore:33533,rock_pct:31.7,mines:19,oil:31},
  x011:{ore:94222,rock_pct:22.4,mines:42,oil:58}, x012:{ore:57780,rock_pct:30.3,mines:40,oil:68},
  x013:{ore:30154,rock_pct:19.7,mines:20,oil:63}, x014:{ore:39480,rock_pct:26.9,mines:26,oil:32},
  x015:{ore:47510,rock_pct:25.9,mines:24,oil:64}, x016:{ore:46600,rock_pct:37,mines:16,oil:28},
  x017:{ore:24164,rock_pct:17.4,mines:40,oil:55}, x018:{ore:34719,rock_pct:23.3,mines:16,oil:54},
  x019:{ore:42252,rock_pct:49.2,mines:16,oil:34}, x020:{ore:42430,rock_pct:67,mines:8,oil:28},
  x021:{ore:33222,rock_pct:49.8,mines:16,oil:36}, x022:{ore:39701,rock_pct:49.6,mines:24,oil:7},
  x023:{ore:100782,rock_pct:57.4,mines:24,oil:48}, x024:{ore:50818,rock_pct:56.9,mines:16,oil:32},
  x025:{ore:28570,rock_pct:23.1,mines:26,oil:48}, x026:{ore:50145,rock_pct:24,mines:38,oil:68},
  x027:{ore:36133,rock_pct:26.7,mines:18,oil:68}, x028:{ore:34167,rock_pct:27.9,mines:36,oil:62},
  x029:{ore:66355,rock_pct:30.6,mines:12,oil:74}, x030:{ore:27341,rock_pct:26.4,mines:40,oil:85},
  x031:{ore:31587,rock_pct:13.5,mines:24,oil:34}, x032:{ore:28269,rock_pct:24.6,mines:14,oil:30},
  x033:{ore:29268,rock_pct:19.7,mines:24,oil:42}, x034:{ore:35232,rock_pct:22.2,mines:30,oil:67},
  x035:{ore:45574,rock_pct:30.6,mines:24,oil:72}, x036:{ore:25093,rock_pct:29.1,mines:18,oil:70},
  x037:{ore:30287,rock_pct:30.2,mines:24,oil:52}, x038:{ore:50057,rock_pct:23.3,mines:26,oil:76},
  x039:{ore:42011,rock_pct:30.9,mines:16,oil:40}, x040:{ore:43344,rock_pct:30.3,mines:16,oil:32},
  x041:{ore:32016,rock_pct:34.5,mines:40,oil:62}, x042:{ore:44271,rock_pct:26.4,mines:29,oil:64},
  x043:{ore:35634,rock_pct:35.1,mines:24,oil:36}, x044:{ore:23487,rock_pct:46.3,mines:16,oil:89},
  x045:{ore:23744,rock_pct:33.2,mines:30,oil:98}, x046:{ore:43640,rock_pct:42.1,mines:34,oil:66},
  x047:{ore:29943,rock_pct:21.6,mines:12,oil:240}, x048:{ore:36034,rock_pct:26.9,mines:12,oil:320},
  x049:{ore:32561,rock_pct:16.4,mines:16,oil:372}, x050:{ore:33698,rock_pct:31.3,mines:10,oil:319},
  x051:{ore:48223,rock_pct:46.9,mines:4,oil:252}, x052:{ore:38462,rock_pct:25,mines:44,oil:28},
  x053:{ore:31697,rock_pct:32,mines:64,oil:40}, x054:{ore:36227,rock_pct:17.1,mines:98,oil:52},
  x055:{ore:33188,rock_pct:19.1,mines:113,oil:51}, x056:{ore:54190,rock_pct:23.5,mines:108,oil:56},
  x057:{ore:36567,rock_pct:28,mines:14,oil:34}, x058:{ore:35085,rock_pct:15.4,mines:32,oil:76},
  x059:{ore:23999,rock_pct:30.7,mines:24,oil:64}, x060:{ore:32779,rock_pct:21.2,mines:20,oil:69},
  x061:{ore:75658,rock_pct:23.9,mines:44,oil:64}, x062:{ore:124887,rock_pct:19.9,mines:22,oil:56},
  x063:{ore:105598,rock_pct:22.7,mines:34,oil:48}, x064:{ore:105364,rock_pct:10.2,mines:34,oil:126},
  x065:{ore:66733,rock_pct:67.1,mines:9,oil:62}, x066:{ore:220387,rock_pct:16.1,mines:44,oil:52},
  x067:{ore:5854,rock_pct:8,mines:24,oil:40}, x068:{ore:5130,rock_pct:40.7,mines:12,oil:60},
  x069:{ore:4837,rock_pct:4.3,mines:32,oil:60}, x070:{ore:6356,rock_pct:14.7,mines:19,oil:60},
  x071:{ore:8307,rock_pct:2.3,mines:16,oil:96}, x072:{ore:10350,rock_pct:1.6,mines:6,oil:12},
  x073:{ore:8771,rock_pct:14.3,mines:2,oil:8}, x074:{ore:10790,rock_pct:1.3,mines:6,oil:22},
  x075:{ore:13650,rock_pct:29,mines:4,oil:21}, x076:{ore:28162,rock_pct:17.2,mines:4,oil:12},
  x077:{ore:55040,rock_pct:18.3,mines:46,oil:140}, x078:{ore:55833,rock_pct:25.4,mines:40,oil:94},
  x079:{ore:75784,rock_pct:11,mines:45,oil:227}, x080:{ore:60031,rock_pct:37.1,mines:34,oil:20},
  x081:{ore:37700,rock_pct:16.3,mines:36,oil:48}, x082:{ore:46463,rock_pct:26.5,mines:24,oil:38},
  x083:{ore:42869,rock_pct:16.5,mines:21,oil:103}, x084:{ore:77601,rock_pct:37.4,mines:36,oil:112},
  x085:{ore:34242,rock_pct:18.3,mines:18,oil:74}, x086:{ore:45785,rock_pct:21.9,mines:28,oil:78},
  x087:{ore:43630,rock_pct:21.1,mines:48,oil:54}, x088:{ore:54300,rock_pct:22.6,mines:38,oil:94},
  x089:{ore:30892,rock_pct:8.3,mines:26,oil:80}, x090:{ore:43823,rock_pct:7.3,mines:24,oil:72},
  x091:{ore:45212,rock_pct:3.7,mines:42,oil:66}, x092:{ore:84488,rock_pct:6.9,mines:32,oil:56},
  x093:{ore:29523,rock_pct:18.8,mines:28,oil:44}, x094:{ore:29327,rock_pct:10,mines:46,oil:76},
  x095:{ore:36215,rock_pct:18,mines:18,oil:34}, x096:{ore:80592,rock_pct:25,mines:20,oil:96},
  x097:{ore:43939,rock_pct:14.8,mines:32,oil:62}, x098:{ore:35035,rock_pct:32.9,mines:22,oil:32},
  x099:{ore:35519,rock_pct:16.1,mines:24,oil:41}, x100:{ore:31828,rock_pct:16.9,mines:27,oil:70},
  x101:{ore:29373,rock_pct:15.1,mines:32,oil:64}, x102:{ore:37343,rock_pct:12.9,mines:34,oil:65},
  x103:{ore:30201,rock_pct:13.3,mines:35,oil:118}, x104:{ore:29300,rock_pct:11.2,mines:24,oil:51},
  x105:{ore:21491,rock_pct:30.1,mines:21,oil:50}, x106:{ore:34766,rock_pct:20.9,mines:16,oil:99},
  x107:{ore:29252,rock_pct:28.8,mines:30,oil:48}, x108:{ore:35774,rock_pct:19,mines:36,oil:63},
  x109:{ore:32106,rock_pct:23.7,mines:36,oil:93}, x110:{ore:16956,rock_pct:28.1,mines:15,oil:26},
  x111:{ore:18625,rock_pct:15.9,mines:15,oil:48}, x112:{ore:18395,rock_pct:33,mines:19,oil:63},
  x113:{ore:19089,rock_pct:13.7,mines:18,oil:137}, x114:{ore:24779,rock_pct:26.4,mines:53,oil:50},
  x115:{ore:21185,rock_pct:41.7,mines:29,oil:53}, x116:{ore:19847,rock_pct:29.5,mines:30,oil:61},
  x117:{ore:28966,rock_pct:22.8,mines:46,oil:77}, x118:{ore:13450,rock_pct:28.3,mines:16,oil:25},
  x119:{ore:27460,rock_pct:5.4,mines:19,oil:55}, x120:{ore:15392,rock_pct:43.9,mines:12,oil:24},
  x121:{ore:19785,rock_pct:27.7,mines:23,oil:49}, x122:{ore:21096,rock_pct:68.1,mines:5,oil:27},
  x123:{ore:17855,rock_pct:26.6,mines:14,oil:263}, x124:{ore:19137,rock_pct:27.4,mines:71,oil:32},
  x125:{ore:23048,rock_pct:17.8,mines:33,oil:74}, x126:{ore:62040,rock_pct:24.1,mines:14,oil:76},
  x127:{ore:4683,rock_pct:21.7,mines:10,oil:46}, x128:{ore:34092,rock_pct:19.3,mines:48,oil:115},
};

export const EXTENDED_1V1_MAPS: TournamentMapSpec[] = BLUEPRINTS.map((bp) => {
  const m = EXTENDED_METRICS[bp.id];
  return {
    id: bp.id,
    name: bp.name,
    category: bp.symmetry === 'asymmetric' ? 'asymmetric' : 'symmetric',
    symmetry: bp.symmetry,
    archetype: bp.archetype,
    width: bp.width,
    height: bp.height,
    seed: bp.seed,
    ore: m.ore,
    rock_pct: m.rock_pct,
    mines: m.mines,
    oil: m.oil,
    configOverrides: {
      symmetry: bp.symmetry,
      archetype: bp.archetype,
      ...bp.overrides,
    },
  };
});

const ADVANCE_BLUEPRINTS: ExtendedBlueprint[] = [
  // === ADVANCE MAPS: 20 FLOATING PORTAL MAPS (a01–a20) ===
  { id: 'a01', name: 'Sky Nexus Prime', symmetry: 'rotational', archetype: 'floating_portals', width: 36, height: 26, seed: 3000, overrides: { portal_pairs: 4, ore_clusters: 8, ore_peak: 155 } },
  { id: 'a02', name: 'Mirror Cloud Atolls', symmetry: 'horizontal', archetype: 'floating_portals', width: 40, height: 26, seed: 3005, overrides: { portal_pairs: 4, ore_clusters: 8, ore_peak: 150 } },
  { id: 'a03', name: 'Vertical Rift Isles', symmetry: 'vertical', archetype: 'floating_portals', width: 26, height: 40, seed: 3010, overrides: { portal_pairs: 4, ore_clusters: 8, ore_peak: 150 } },
  { id: 'a04', name: 'Diagonal Drift Core', symmetry: 'diagonal', archetype: 'floating_portals', width: 32, height: 32, seed: 3015, overrides: { portal_pairs: 4, ore_clusters: 8, ore_peak: 160 } },
  { id: 'a05', name: 'Stepping-Stone Chain', symmetry: 'rotational', archetype: 'floating_portals', width: 38, height: 28, seed: 3001, overrides: { portal_pairs: 5, ore_clusters: 9, ore_peak: 155 } },
  { id: 'a06', name: 'East-West Relay Isles', symmetry: 'horizontal', archetype: 'floating_portals', width: 42, height: 26, seed: 3006, overrides: { portal_pairs: 5, ore_clusters: 9, ore_peak: 150 } },
  { id: 'a07', name: 'North-South Relay Isles', symmetry: 'vertical', archetype: 'floating_portals', width: 26, height: 42, seed: 3011, overrides: { portal_pairs: 5, ore_clusters: 9, ore_peak: 150 } },
  { id: 'a08', name: 'Quad Corner Archipelago', symmetry: 'quad', archetype: 'floating_portals', width: 36, height: 36, seed: 3016, overrides: { portal_pairs: 6, ore_clusters: 10, ore_peak: 165 } },
  { id: 'a09', name: 'Orbital Warp Ring', symmetry: 'rotational', archetype: 'floating_portals', width: 38, height: 30, seed: 3002, overrides: { portal_pairs: 5, ore_clusters: 9, ore_peak: 160 } },
  { id: 'a10', name: 'Twin Sanctuary Fronts', symmetry: 'horizontal', archetype: 'floating_portals', width: 40, height: 28, seed: 3003, overrides: { portal_pairs: 5, ore_clusters: 9, ore_peak: 165 } },
  { id: 'a11', name: 'Quad Halo Sanctums', symmetry: 'quad', archetype: 'floating_portals', width: 38, height: 38, seed: 3008, overrides: { portal_pairs: 6, ore_clusters: 10, ore_peak: 170 } },
  { id: 'a12', name: 'Sky-Grid Citadel', symmetry: 'rotational', archetype: 'floating_portals', width: 44, height: 28, seed: 3004, overrides: { portal_pairs: 6, ore_clusters: 11, ore_peak: 160 } },
  { id: 'a13', name: 'Spire Platforms Tall', symmetry: 'vertical', archetype: 'floating_portals', width: 28, height: 44, seed: 3009, overrides: { portal_pairs: 6, ore_clusters: 11, ore_peak: 160 } },
  { id: 'a14', name: 'Grand Astral Archipelago', symmetry: 'rotational', archetype: 'floating_portals', width: 48, height: 32, seed: 3014, overrides: { portal_pairs: 7, ore_clusters: 13, ore_peak: 175 } },
  { id: 'a15', name: 'Tar-Slick Floating Reef', symmetry: 'rotational', archetype: 'floating_portals', width: 36, height: 28, seed: 3012, overrides: { portal_pairs: 5, oil_pct: 14, ore_clusters: 8, ore_peak: 165 } },
  { id: 'a16', name: 'Minefield Sky Bastions', symmetry: 'horizontal', archetype: 'floating_portals', width: 38, height: 28, seed: 3013, overrides: { portal_pairs: 5, hazard_pct: 11, ore_clusters: 9, ore_peak: 175 } },
  { id: 'a17', name: 'El Dorado Sky Vaults', symmetry: 'diagonal', archetype: 'floating_portals', width: 34, height: 34, seed: 3017, overrides: { portal_pairs: 5, ore_clusters: 12, ore_peak: 245 } },
  { id: 'a18', name: 'Pocket Rift Duel', symmetry: 'rotational', archetype: 'floating_portals', width: 24, height: 20, seed: 3018, overrides: { portal_pairs: 3, ore_clusters: 5, ore_peak: 145 } },
  { id: 'a19', name: 'Shattered Drift Asym', symmetry: 'asymmetric', archetype: 'floating_portals', width: 36, height: 28, seed: 3019, overrides: { portal_pairs: 5, ore_clusters: 9, ore_peak: 160 } },
  { id: 'a20', name: 'Fractured Horizon Asym', symmetry: 'asymmetric', archetype: 'floating_portals', width: 42, height: 30, seed: 3020, overrides: { portal_pairs: 6, ore_clusters: 11, ore_peak: 170 } },
];

const ADVANCE_METRICS: Record<string, { ore: number; rock_pct: number; mines: number; oil: number }> = {
  a01: { ore: 38302, rock_pct: 61.1, mines: 12, oil: 10 }, a02: { ore: 31591, rock_pct: 67.5, mines: 8, oil: 12 },
  a03: { ore: 41124, rock_pct: 61.3, mines: 20, oil: 18 }, a04: { ore: 36533, rock_pct: 66.7, mines: 12, oil: 20 },
  a05: { ore: 28668, rock_pct: 79.3, mines: 4, oil: 10 }, a06: { ore: 28366, rock_pct: 75.5, mines: 2, oil: 10 },
  a07: { ore: 34350, rock_pct: 72.2, mines: 2, oil: 24 }, a08: { ore: 92210, rock_pct: 58.6, mines: 0, oil: 4 },
  a09: { ore: 45561, rock_pct: 63.5, mines: 14, oil: 14 }, a10: { ore: 33811, rock_pct: 78.8, mines: 4, oil: 12 },
  a11: { ore: 74664, rock_pct: 73.1, mines: 8, oil: 28 }, a12: { ore: 45398, rock_pct: 54.5, mines: 16, oil: 18 },
  a13: { ore: 39226, rock_pct: 71.6, mines: 4, oil: 4 }, a14: { ore: 60590, rock_pct: 55.5, mines: 16, oil: 24 },
  a15: { ore: 37992, rock_pct: 61.7, mines: 0, oil: 62 }, a16: { ore: 28786, rock_pct: 80.5, mines: 12, oil: 4 },
  a17: { ore: 64244, rock_pct: 72.4, mines: 6, oil: 19 }, a18: { ore: 13765, rock_pct: 74.2, mines: 4, oil: 0 },
  a19: { ore: 41387, rock_pct: 61.5, mines: 16, oil: 14 }, a20: { ore: 42581, rock_pct: 68, mines: 14, oil: 30 },
};

export const ADVANCE_MAPS: TournamentMapSpec[] = ADVANCE_BLUEPRINTS.map((bp) => {
  const m = ADVANCE_METRICS[bp.id];
  return {
    id: bp.id,
    name: bp.name,
    category: 'advance',
    symmetry: bp.symmetry,
    archetype: bp.archetype,
    width: bp.width,
    height: bp.height,
    seed: bp.seed,
    ore: m.ore,
    rock_pct: m.rock_pct,
    mines: m.mines,
    oil: m.oil,
    configOverrides: {
      symmetry: bp.symmetry,
      archetype: bp.archetype,
      ...bp.overrides,
    },
  };
});

export const ALL_MAPS: TournamentMapSpec[] = [...TOURNAMENT_MAPS, ...EXTENDED_1V1_MAPS, ...ADVANCE_MAPS];

export function buildConfigForSpec(spec: TournamentMapSpec, extraOverrides?: Partial<GameConfig>): GameConfig {
  return createDefaultConfig({
    width: spec.width,
    height: spec.height,
    ...(spec.configOverrides ?? {}),
    ...(extraOverrides ?? {}),
  });
}

export function createDefaultConfig(overrides?: Partial<GameConfig>): GameConfig {
  return {
    width: 32,
    height: 32,
    max_turns: 300,
    rock_pct: 45,
    hazard_pct: 4,
    ore_clusters: 7,
    ore_peak: 140,
    oil_pct: 3,
    portal_pairs: 1,

    start_bank: 100,
    start_rovers: 2,
    spawn_cost: 100,
    max_rovers: 40,

    base_hp: 100,
    base_cargo: 60,
    base_mine: 10,
    base_attack: 20,
    base_vision: 4,
    base_sense: 0,
    attack_range: 1,
    transfer_range: 1,

    miner_cost: 115,
    miner_hp: 80,
    miner_cargo: 140,
    miner_mine: 200,
    miner_attack: 50,
    miner_vision: 0,
    miner_sense: 0,

    carrier_cost: 75,
    carrier_hp: 120,
    carrier_cargo: 300,
    carrier_mine: 0,
    carrier_attack: 50,
    carrier_vision: 0,
    carrier_sense: 0,

    scout_cost: 70,
    scout_hp: 60,
    scout_cargo: 50,
    scout_mine: 50,
    scout_attack: 50,
    scout_vision: 3,
    scout_sense: 2,

    max_level: 3,
    up_cost_1: 150,
    up_cost_2: 300,
    up_cost_3: 600,
    up_hp: 40,
    up_cargo: 30,
    up_mine: 5,
    up_attack: 10,
    up_vision: 1,
    up_sense: 1,

    hazard_damage: 60,
    scan_cost: 25,
    scan_radius: 6,
    turret_damage: 10,
    turret_range: 2,
    salvage_pct: 0,
    bounty_pct: 60,
    raid_rate: 25,
    deposit_range: 1,
    ...overrides,
  };
}
