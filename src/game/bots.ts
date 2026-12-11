import { BotController } from './engine';
import { BotProfileId } from './types';
import { ConquestHeuristicBot } from './bots/MAHARGHYA/conquestHeuristic';
import { IgrisBot } from './bots/MAHARGHYA/igris';
import { LegendBot } from './bots/MAHARGHYA/legend';
import { Legend2Bot } from './bots/MAHARGHYA/legend2';
import { Legend3Bot } from './bots/MAHARGHYA/legend3';
import { StarterCppBot } from './bots/MAHARGHYA/starterCpp';
import { StarterPythonBot } from './bots/MAHARGHYA/starterPython';
import { StarterPythonPlusBot } from './bots/MAHARGHYA/starterPythonPlus';
import { KillerBot } from './bots/KULDEEP/killerBot';
import { KillerBot2 } from './bots/KULDEEP/killerBot2';
import { OmniBot } from './bots/KULDEEP/omniBot';
import { UnoV3Bot } from './bots/KULDEEP/unoV3';
import { UnoV4Bot } from './bots/KULDEEP/unoV4';
import { UnoV5Bot } from './bots/KULDEEP/unoV5';
import { ApexBot } from './bots/KULDEEP/apexBot';

export { BaseBotMemory } from './bots/base';
export { ConquestHeuristicBot } from './bots/MAHARGHYA/conquestHeuristic';
export { IgrisBot } from './bots/MAHARGHYA/igris';
export { LegendBot } from './bots/MAHARGHYA/legend';
export { Legend2Bot } from './bots/MAHARGHYA/legend2';
export { Legend3Bot } from './bots/MAHARGHYA/legend3';
export { StarterCppBot } from './bots/MAHARGHYA/starterCpp';
export { StarterPythonBot } from './bots/MAHARGHYA/starterPython';
export { StarterPythonPlusBot } from './bots/MAHARGHYA/starterPythonPlus';
export { KillerBot } from './bots/KULDEEP/killerBot';
export { KillerBot2 } from './bots/KULDEEP/killerBot2';
export { OmniBot } from './bots/KULDEEP/omniBot';
export { UnoV3Bot } from './bots/KULDEEP/unoV3';
export { UnoV4Bot } from './bots/KULDEEP/unoV4';
export { UnoV5Bot } from './bots/KULDEEP/unoV5';
export { ApexBot } from './bots/KULDEEP/apexBot';

export function createBotController(id: BotProfileId): BotController {
  switch (id) {
    case 'legend_3':
      return new Legend3Bot();
    case 'igris':
      return new IgrisBot();
    case 'legend':
      return new LegendBot();
    case 'legend_2':
      return new Legend2Bot();
    case 'starter_python_plus':
      return new StarterPythonPlusBot();
    case 'starter_python':
      return new StarterPythonBot();
    case 'starter_cpp':
      return new StarterCppBot();
    case 'omni_bot':
      return new OmniBot();
    case 'killer_bot':
      return new KillerBot();
    case 'killer_bot_2':
      return new KillerBot2();
    case 'uno_v3':
      return new UnoV3Bot();
    case 'uno_v4':
      return new UnoV4Bot();
    case 'uno_v5':
      return new UnoV5Bot();
    case 'apex_bot':
      return new ApexBot();
    default:
      return new ConquestHeuristicBot();
  }
}

export const BOT_PROFILES: Array<{ id: BotProfileId; label: string; tagline: string }> = [
  {
    id: 'legend_3',
    label: 'Legend 3.0',
    tagline: '#1 Apex Eliminator: combat-tech parity reflexes, SplitMix64 148-map ID, focus-fire & outer r=3 vault siege',
  },
  {
    id: 'igris',
    label: 'Igris (Adaptive Vanguard)',
    tagline: 'Adaptive multi-matchup vanguard: proportional Miner-Carrier-Knight scaling, counter-tech upgrades & vault raid',
  },
  {
    id: 'legend',
    label: 'Legend',
    tagline: 'Eliminator nature: hunter-killer focus-fire squads, vault siege & bank raiding, and adaptive ROI economy',
  },
  {
    id: 'legend_2',
    label: 'Legend 2.0',
    tagline: 'Weak-prey hunter: compares own HP/damage to pick off weaker rovers, prioritizes coin salvage, and funnels bounties into upgrades',
  },
  {
    id: 'conquest_heuristic',
    label: 'Conquest Heuristic (Python Bot)',
    tagline: 'ROI-gated economy, Carrier relay, mine-safe pathing, deadlock breaker',
  },
  {
    id: 'starter_python_plus',
    label: 'Starter Python (Focus + Armor)',
    tagline: 'Focus-fire targeting with contact-gated armor and drill upgrades',
  },
  {
    id: 'starter_python',
    label: 'Starter Python',
    tagline: 'Fixed 6-rover spawn cycle, periodic Scout scans, Miner->Carrier transfers',
  },
  {
    id: 'starter_cpp',
    label: 'Starter C++',
    tagline: 'All-STANDARD fleet rushing nearest ore and adjacent combat',
  },
  {
    id: 'omni_bot',
    label: 'Omni Bot (Kuldeep)',
    tagline: 'Balanced survival, mining-first priority, strategic portals, and phased upgrades',
  },
  {
    id: 'killer_bot',
    label: 'Killer Bot (Kuldeep)',
    tagline: 'Attack-first aggression, portal kills, and weapon-focused upgrades',
  },
  {
    id: 'killer_bot_2',
    label: 'Killer Bot 2.0 "Lion" (Kuldeep)',
    tagline: 'Economy-first hunters: contested resource scoring, team-fight flee/focus, vault ambush, and wall learning',
  },
  {
    id: 'uno_v3',
    label: 'UNO v3 (Kuldeep)',
    tagline: 'Zero-bounce 2-pass conflict-free routing, army-first economy, and lethal focus fire',
  },
  {
    id: 'uno_v4',
    label: 'UNO v4 (Kuldeep)',
    tagline: 'Instant map identification, oil-aware Dijkstra pathing, and Miner-to-Carrier relay handoffs',
  },
  {
    id: 'uno_v5',
    label: 'UNO v5 (Kuldeep)',
    tagline: 'Army-latched endgame raids, rally staging, danger-weighted pathfinding, and dynamic raider siege',
  },
  {
    id: 'apex_bot',
    label: 'APEX / Killer 3.0 (Kuldeep)',
    tagline: 'Scripted build-order ramp with Miner/Carrier relays, balanced upgrades, and coordinated vault siege',
  },
];
