import { createBotController } from './bots';
import { MatchSession } from './engine';
import { createDefaultConfig } from './maps';
import { BotProfileId, TournamentMapSpec, UpgradeType } from './types';

export interface MapBattlePlayerSummary {
  index: number;
  name: string;
  botId: BotProfileId;
  bank: number;
  rank: number;
  eliminated: boolean;
  elimTurn: number;
  mined: number;
  deposited: number;
  raided: number;
  kills: number;
  lost: number;
  roversAlive: number;
  levels: Record<UpgradeType, number>;
}

export interface MapBattleSummary {
  mapId: string;
  width: number;
  height: number;
  seed: number;
  turnsPlayed: number;
  maxTurns: number;
  winner: number; // -1 = tie
  durationMs: number;
  players: MapBattlePlayerSummary[];
}

export interface AggregateBotStanding {
  playerIndex: number;
  botId: BotProfileId;
  label: string;
  mapsCompleted: number;
  wins: number;
  ties: number;
  losses: number;
  winRatePct: number;
  avgRank: number;
  avgBank: number;
  totalBank: number;
  peakBank: number;
  totalKills: number;
  totalRaided: number;
  wipeoutsSuffered: number;
}

export function createMapBattleSession(
  spec: TournamentMapSpec,
  playerCount: 2 | 4,
  maxTurns: number,
  botIds: BotProfileId[],
  customSeed?: number
): MatchSession {
  const cfg = createDefaultConfig({
    width: spec.width,
    height: spec.height,
    max_turns: maxTurns,
  });
  const seed = customSeed ?? spec.seed;
  const bots = Array.from({ length: playerCount }, (_, i) =>
    createBotController(botIds[i] ?? 'conquest_heuristic')
  );
  return new MatchSession(spec.id, cfg, seed, bots, { recordSnapshots: false });
}

export function summarizeSession(session: MatchSession, durationMsOverride?: number): MapBattleSummary {
  const P = session.bots.length;
  const rk = session.engine.ranks();
  let winner = -1;
  let firsts = 0;
  for (let p = 0; p < P; p++) {
    if (rk[p] === 1) {
      winner = p;
      firsts++;
    }
  }
  if (firsts !== 1 || P === 1) winner = -1;

  const players: MapBattlePlayerSummary[] = session.engine.players.map((pl, idx) => ({
    index: pl.index,
    name: pl.name,
    botId: pl.botId,
    bank: pl.bank,
    rank: rk[idx],
    eliminated: pl.eliminated,
    elimTurn: pl.elimTurn,
    mined: pl.mined,
    deposited: pl.deposited,
    raided: pl.raided,
    kills: pl.kills,
    lost: pl.lost,
    roversAlive: session.engine.roverCount(idx),
    levels: { ...pl.levels },
  }));

  return {
    mapId: session.mapId,
    width: session.cfg.width,
    height: session.cfg.height,
    seed: session.seed,
    turnsPlayed: session.engine.turn,
    maxTurns: session.cfg.max_turns,
    winner,
    durationMs: durationMsOverride ?? 1,
    players,
  };
}

export function runMapBattleSync(
  spec: TournamentMapSpec,
  playerCount: 2 | 4,
  maxTurns: number,
  botIds: BotProfileId[],
  customSeed?: number
): MapBattleSummary {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const session = createMapBattleSession(spec, playerCount, maxTurns, botIds, customSeed);
  session.advance(maxTurns + 1);
  const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
  return summarizeSession(session, elapsed);
}

export function aggregateStandings(
  results: MapBattleSummary[],
  playerCount: 2 | 4,
  botIds: BotProfileId[],
  botLabels: Record<BotProfileId, string>
): AggregateBotStanding[] {
  const mapsCompleted = results.length;
  return Array.from({ length: playerCount }, (_, idx) => {
    const botId = botIds[idx] ?? 'conquest_heuristic';
    const label = botLabels[botId] ?? botId;
    let wins = 0;
    let ties = 0;
    let losses = 0;
    let rankSum = 0;
    let totalBank = 0;
    let peakBank = 0;
    let totalKills = 0;
    let totalRaided = 0;
    let wipeoutsSuffered = 0;

    for (const r of results) {
      const pl = r.players[idx];
      if (!pl) continue;
      if (r.winner === idx) wins++;
      else if (r.winner === -1 && pl.rank === 1) ties++;
      else losses++;

      rankSum += pl.rank;
      totalBank += pl.bank;
      if (pl.bank > peakBank) peakBank = pl.bank;
      totalKills += pl.kills;
      totalRaided += pl.raided;
      if (pl.eliminated) wipeoutsSuffered++;
    }

    return {
      playerIndex: idx,
      botId,
      label,
      mapsCompleted,
      wins,
      ties,
      losses,
      winRatePct: mapsCompleted > 0 ? Math.round((wins / mapsCompleted) * 1000) / 10 : 0,
      avgRank: mapsCompleted > 0 ? Math.round((rankSum / mapsCompleted) * 100) / 100 : 0,
      avgBank: mapsCompleted > 0 ? Math.round(totalBank / mapsCompleted) : 0,
      totalBank,
      peakBank,
      totalKills,
      totalRaided,
      wipeoutsSuffered,
    };
  });
}

function escapeCsvField(val: string | number): string {
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function formatBattleResultsCsv(results: MapBattleSummary[]): string {
  if (results.length === 0) return '';
  const pCount = results[0].players.length;
  const headers = [
    'Map',
    'Width',
    'Height',
    'Seed',
    'Turns',
    'MaxTurns',
    'Winner',
    ...Array.from({ length: pCount }, (_, i) => [
      `P${i}_Bot`,
      `P${i}_Rank`,
      `P${i}_Bank`,
      `P${i}_Kills`,
      `P${i}_Eliminated`,
    ]).flat(),
  ];

  const lines = [headers.map(escapeCsvField).join(',')];
  for (const r of results) {
    const winnerStr = r.winner >= 0 ? `P${r.winner} (${r.players[r.winner]?.botId ?? ''})` : 'Tie';
    const row: Array<string | number> = [
      r.mapId,
      r.width,
      r.height,
      r.seed,
      r.turnsPlayed,
      r.maxTurns,
      winnerStr,
    ];
    for (let i = 0; i < pCount; i++) {
      const pl = r.players[i];
      row.push(
        pl?.botId ?? '',
        pl?.rank ?? '',
        pl?.bank ?? 0,
        pl?.kills ?? 0,
        pl?.eliminated ? `T${pl.elimTurn}` : 'Alive'
      );
    }
    lines.push(row.map(escapeCsvField).join(','));
  }
  return lines.join('\n');
}
