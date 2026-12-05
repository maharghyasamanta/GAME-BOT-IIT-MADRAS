import { BotController } from './engine';
import { BotProfileId } from './types';
import { ConquestHeuristicBot } from './bots/conquestHeuristic';
import { LegendBot } from './bots/legend';
import { StarterCppBot } from './bots/starterCpp';
import { StarterPythonBot } from './bots/starterPython';
import { StarterPythonPlusBot } from './bots/starterPythonPlus';

export { BaseBotMemory } from './bots/base';
export { ConquestHeuristicBot } from './bots/conquestHeuristic';
export { LegendBot } from './bots/legend';
export { StarterCppBot } from './bots/starterCpp';
export { StarterPythonBot } from './bots/starterPython';
export { StarterPythonPlusBot } from './bots/starterPythonPlus';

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
];
