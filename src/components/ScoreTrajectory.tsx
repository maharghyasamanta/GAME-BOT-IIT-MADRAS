import React from 'react';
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
  if (turns.length === 0) return null;

  const width = 280;
  const height = 104;
  const padL = 36;
  const padR = 8;
  const padT = 10;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  let maxBank = 500;
  for (const t of turns) {
    for (const p of t.players) {
      if (p.bank > maxBank) maxBank = p.bank;
    }
  }
  const yMax = Math.ceil(maxBank / 500) * 500;
  const maxIdx = Math.max(1, turns.length - 1);

  const toX = (idx: number) => padL + (idx / maxIdx) * plotW;
  const toY = (bank: number) => padT + plotH - (bank / yMax) * plotH;

  const numPlayers = turns[0].players.length;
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
          const pts = turns
            .map((t, idx) => `${toX(idx).toFixed(1)},${toY(t.players[p].bank).toFixed(1)}`)
            .join(' ');
          const color = TEAM_COLORS[p % TEAM_COLORS.length].fill;
          const curBank = turns[safeTurnIdx]?.players[p]?.bank ?? 0;
          return (
            <g key={p}>
              <polyline fill="none" stroke={color} strokeWidth="1.75" points={pts} />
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
