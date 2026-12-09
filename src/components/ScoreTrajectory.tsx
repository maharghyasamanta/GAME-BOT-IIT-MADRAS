import React, { useMemo } from 'react';
import { TurnSnapshot } from '../game/types';
import { TEAM_COLORS } from './ArenaCanvas';

interface ScoreTrajectoryProps {
  turns: TurnSnapshot[];
  currentTurnIdx: number;
  playerNames: string[];
}

export const ScoreTrajectory: React.FC<ScoreTrajectoryProps> = ({
  turns,
  currentTurnIdx,
  playerNames,
}) => {
  const width = 280;
  const height = 104;
  const padL = 36;
  const padR = 8;
  const padT = 10;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const { maxBank, yMax, numPlayers, playerLines } = useMemo(() => {
    if (turns.length === 0) {
      return { maxBank: 500, yMax: 500, numPlayers: 0, playerLines: [] as string[] };
    }
    let mBank = 500;
    for (let i = 0; i < turns.length; i++) {
      const players = turns[i].players;
      for (let p = 0; p < players.length; p++) {
        if (players[p].bank > mBank) mBank = players[p].bank;
      }
    }
    const yM = Math.ceil(mBank / 500) * 500;
    const maxI = Math.max(1, turns.length - 1);
    const nP = turns[0].players.length;
    const stride = Math.max(1, Math.floor(turns.length / 280));

    const lines = Array.from({ length: nP }, (_, p) => {
      const pts: string[] = [];
      for (let idx = 0; idx < turns.length; idx += stride) {
        const x = padL + (idx / maxI) * plotW;
        const y = padT + plotH - (turns[idx].players[p].bank / yM) * plotH;
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      }
      const lastIdx = turns.length - 1;
      if (lastIdx % stride !== 0) {
        const x = padL + (lastIdx / maxI) * plotW;
        const y = padT + plotH - (turns[lastIdx].players[p].bank / yM) * plotH;
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      }
      return pts.join(' ');
    });

    return { maxBank: mBank, yMax: yM, numPlayers: nP, playerLines: lines };
  }, [turns, plotW, plotH]);

  if (turns.length === 0) return null;

  const maxIdx = Math.max(1, turns.length - 1);
  const toX = (idx: number) => padL + (idx / maxIdx) * plotW;
  const toY = (bank: number) => padT + plotH - (bank / yMax) * plotH;
  const safeTurnIdx = Math.min(Math.max(0, currentTurnIdx), turns.length - 1);
  const playheadX = toX(safeTurnIdx);

  return (
    <div className="bg-white border border-slate-200 rounded-md p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
          Bank Balance Trajectory
        </span>
        <span className="text-xs font-mono text-slate-500 tabular-nums">
          Peak {maxBank.toLocaleString()}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-24 overflow-visible"
        role="img"
        aria-label="Bank balance over match turns"
      >
        {/* Horizontal gridlines */}
        {[0, 0.5, 1].map((frac) => {
          const val = Math.round(yMax * frac);
          const y = toY(val);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              <text
                x={padL - 4}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9px] font-mono tabular-nums"
              >
                {val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : val}
              </text>
            </g>
          );
        })}

        {/* Player lines */}
        {Array.from({ length: numPlayers }).map((_, p) => {
          const color = TEAM_COLORS[p % TEAM_COLORS.length].fill;
          const curBank = turns[safeTurnIdx]?.players[p]?.bank ?? 0;
          return (
            <g key={p}>
              <polyline fill="none" stroke={color} strokeWidth="1.75" points={playerLines[p]} />
              <circle
                cx={playheadX}
                cy={toY(curBank)}
                r="3"
                fill={color}
                stroke="#ffffff"
                strokeWidth="1"
              />
            </g>
          );
        })}

        {/* Playhead */}
        <line
          x1={playheadX}
          y1={padT}
          x2={playheadX}
          y2={padT + plotH}
          stroke="#0f172a"
          strokeWidth="1"
          strokeDasharray="2 2"
        />

        {/* Turn axis label */}
        <text x={padL} y={height - 3} className="fill-slate-400 text-[9px] font-mono tabular-nums">
          T0
        </text>
        <text
          x={width - padR}
          y={height - 3}
          textAnchor="end"
          className="fill-slate-400 text-[9px] font-mono tabular-nums"
        >
          T{turns[turns.length - 1].turn}
        </text>
      </svg>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
        {Array.from({ length: numPlayers }).map((_, p) => (
          <span key={p} className="inline-flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-xs inline-block shrink-0"
              style={{ backgroundColor: TEAM_COLORS[p % TEAM_COLORS.length].fill }}
            />
            <span className="truncate max-w-[110px]">{playerNames[p]}</span>
          </span>
        ))}
      </div>
    </div>
  );
};
