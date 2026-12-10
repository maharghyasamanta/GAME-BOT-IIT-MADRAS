import { createBotController } from './bots';
import { MatchSession } from './engine';
import { buildConfigForSpec } from './maps';
import { BotProfileId, MapSymmetry, TournamentMapSpec, UpgradeType } from './types';

export interface MapBattlePlayerSummary {
  index: number;
  spawnSlot?: number;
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
  winner: number; // -1 = tie (indexed by lineup slot when normalized)
  durationMs: number;
  swapped?: boolean; // true when lineup P0 spawned at Vault 1 and lineup P1 spawned at Vault 0
  symmetry?: MapSymmetry;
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
  winsAsS0?: number;
  runsAsS0?: number;
  winsAsS1?: number;
  runsAsS1?: number;
}

export function createMapBattleSession(
  spec: TournamentMapSpec,
  playerCount: 2 | 4,
  maxTurns: number,
  botIds: BotProfileId[],
  customSeed?: number,
  swap2p = false
): MatchSession {
  const cfg = buildConfigForSpec(spec, { max_turns: maxTurns });
  const seed = customSeed ?? spec.seed;
  const effectiveSwap = swap2p && playerCount === 2;
  const bots = Array.from({ length: playerCount }, (_, i) => {
    const lineupIdx = effectiveSwap ? 1 - i : i;
    return createBotController(botIds[lineupIdx] ?? 'conquest_heuristic');
  });
  return new MatchSession(spec.id, cfg, seed, bots, { recordSnapshots: false });
}

export function summarizeSession(
  session: MatchSession,
  durationMsOverride?: number,
  swap2p = false,
  symmetry?: MapSymmetry
): MapBattleSummary {
  const P = session.bots.length;
  const effectiveSwap = swap2p && P === 2;
  const rk = session.engine.ranks();
  let rawWinner = -1;
  let firsts = 0;
  for (let p = 0; p < P; p++) {
    if (rk[p] === 1) {
      rawWinner = p;
      firsts++;
    }
  }
  if (firsts !== 1 || P === 1) rawWinner = -1;

  const rawPlayers: MapBattlePlayerSummary[] = session.engine.players.map((pl, idx) => ({
    index: pl.index,
    spawnSlot: idx,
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

  // Normalize players[] and winner back to lineup slot [P0, P1] so both sides aggregate accurately per bot
  const players: MapBattlePlayerSummary[] = effectiveSwap
    ? [
        { ...rawPlayers[1], index: 0, spawnSlot: 1 },
        { ...rawPlayers[0], index: 1, spawnSlot: 0 },
      ]
    : rawPlayers;
  const winner = effectiveSwap && rawWinner >= 0 ? 1 - rawWinner : rawWinner;

  return {
    mapId: session.mapId,
    width: session.cfg.width,
    height: session.cfg.height,
    seed: session.seed,
    turnsPlayed: session.engine.turn,
    maxTurns: session.cfg.max_turns,
    winner,
    durationMs: durationMsOverride ?? 1,
    swapped: effectiveSwap,
    symmetry,
    players,
  };
}

export function runMapBattleSync(
  spec: TournamentMapSpec,
  playerCount: 2 | 4,
  maxTurns: number,
  botIds: BotProfileId[],
  customSeed?: number,
  swap2p = false
): MapBattleSummary {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const session = createMapBattleSession(spec, playerCount, maxTurns, botIds, customSeed, swap2p);
  session.advance(maxTurns + 1);
  const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
  return summarizeSession(session, elapsed, swap2p, spec.symmetry);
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
    let winsAsS0 = 0;
    let runsAsS0 = 0;
    let winsAsS1 = 0;
    let runsAsS1 = 0;

    for (const r of results) {
      const pl = r.players[idx];
      if (!pl) continue;
      const won = r.winner === idx;
      if (won) wins++;
      else if (r.winner === -1 && pl.rank === 1) ties++;
      else losses++;

      const spawn = pl.spawnSlot ?? idx;
      if (spawn === 0) {
        runsAsS0++;
        if (won) winsAsS0++;
      } else if (spawn === 1) {
        runsAsS1++;
        if (won) winsAsS1++;
      }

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
      winsAsS0,
      runsAsS0,
      winsAsS1,
      runsAsS1,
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
    'Side',
    'Width',
    'Height',
    'Seed',
    'Turns',
    'MaxTurns',
    'Winner',
    ...Array.from({ length: pCount }, (_, i) => [
      `P${i}_Bot`,
      `P${i}_Spawn`,
      `P${i}_Rank`,
      `P${i}_Bank`,
      `P${i}_Kills`,
      `P${i}_Eliminated`,
    ]).flat(),
  ];

  const lines = [headers.map(escapeCsvField).join(',')];
  for (const r of results) {
    const sideStr = r.swapped ? 'Swapped (P0@S1)' : 'Normal (P0@S0)';
    const winnerStr = r.winner >= 0 ? `P${r.winner} (${r.players[r.winner]?.botId ?? ''})` : 'Tie';
    const row: Array<string | number> = [
      r.mapId,
      sideStr,
      r.width,
      r.height,
      r.seed,
      r.turnsPlayed,
      r.maxTurns,
      winnerStr,
    ];
    for (let i = 0; i < pCount; i++) {
      const pl = r.players[i];
      const spawn = pl?.spawnSlot ?? i;
      row.push(
        pl?.botId ?? '',
        `S${spawn}`,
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
