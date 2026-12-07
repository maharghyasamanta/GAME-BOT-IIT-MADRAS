import { BotController } from './engine';
import { BotProfileId } from './types';
import { ConquestHeuristicBot } from './bots/MAHARGHYA/conquestHeuristic';
import { IgrisBot } from './bots/MAHARGHYA/igris';
import { LegendBot } from './bots/MAHARGHYA/legend';
import { Legend2Bot } from './bots/MAHARGHYA/legend2';
import { StarterCppBot } from './bots/MAHARGHYA/starterCpp';
import { StarterPythonBot } from './bots/MAHARGHYA/starterPython';
import { StarterPythonPlusBot } from './bots/MAHARGHYA/starterPythonPlus';
import { KillerBot } from './bots/KULDEEP/killerBot';
import { KillerBot2 } from './bots/KULDEEP/killerBot2';
import { OmniBot } from './bots/KULDEEP/omniBot';

export { BaseBotMemory } from './bots/base';
export { ConquestHeuristicBot } from './bots/MAHARGHYA/conquestHeuristic';
export { IgrisBot } from './bots/MAHARGHYA/igris';
export { LegendBot } from './bots/MAHARGHYA/legend';
export { Legend2Bot } from './bots/MAHARGHYA/legend2';
export { StarterCppBot } from './bots/MAHARGHYA/starterCpp';
export { StarterPythonBot } from './bots/MAHARGHYA/starterPython';
export { StarterPythonPlusBot } from './bots/MAHARGHYA/starterPythonPlus';
export { KillerBot } from './bots/KULDEEP/killerBot';
export { KillerBot2 } from './bots/KULDEEP/killerBot2';
export { OmniBot } from './bots/KULDEEP/omniBot';

export function createBotController(id: BotProfileId): BotController {
  switch (id) {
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
    default:
      return new ConquestHeuristicBot();
  }
}

export const BOT_PROFILES: Array<{ id: BotProfileId; label: string; tagline: string }> = [
  {
    id: 'igris',
    label: 'Igris (Python / 70% Armor Lv.3)',
    tagline: '70% ARMOR Lv.3 vanguard: rushes A3 (220 HP knights), fields 70% armored STANDARD squad, tanks 70% HP before retreat',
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
];
