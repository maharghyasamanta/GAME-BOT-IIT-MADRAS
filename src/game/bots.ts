import { BotController } from './engine';
import { BotProfileId } from './types';
import { ConquestHeuristicBot } from './bots/MAHARGHYA/conquestHeuristic';
import { LegendBot } from './bots/MAHARGHYA/legend';
import { StarterCppBot } from './bots/MAHARGHYA/starterCpp';
import { StarterPythonBot } from './bots/MAHARGHYA/starterPython';
import { StarterPythonPlusBot } from './bots/MAHARGHYA/starterPythonPlus';
import { KillerBot } from './bots/KULDEEP/killerBot';
import { OmniBot } from './bots/KULDEEP/omniBot';

export { BaseBotMemory } from './bots/base';
export { ConquestHeuristicBot } from './bots/MAHARGHYA/conquestHeuristic';
export { LegendBot } from './bots/MAHARGHYA/legend';
export { StarterCppBot } from './bots/MAHARGHYA/starterCpp';
export { StarterPythonBot } from './bots/MAHARGHYA/starterPython';
export { StarterPythonPlusBot } from './bots/MAHARGHYA/starterPythonPlus';
export { KillerBot } from './bots/KULDEEP/killerBot';
export { OmniBot } from './bots/KULDEEP/omniBot';

export function createBotController(id: BotProfileId): BotController {
  switch (id) {
    case 'legend':
      return new LegendBot();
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
    default:
      return new ConquestHeuristicBot();
  }
}

export const BOT_PROFILES: Array<{ id: BotProfileId; label: string; tagline: string }> = [
  {
    id: 'legend',
    label: 'Legend',
    tagline: 'Eliminator nature: hunter-killer focus-fire squads, vault siege & bank raiding, and adaptive ROI economy',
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
];
