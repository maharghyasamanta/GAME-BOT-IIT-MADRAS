import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Play } from 'lucide-react';
import { TOURNAMENT_MAPS } from '../game/maps';
import { TournamentMapSpec } from '../game/types';

interface TournamentMapsViewProps {
  activeMapId: string;
  onSelectMap: (mapId: string) => void;
}

type SortKey = 'id' | 'ore' | 'rock_pct' | 'mines' | 'oil' | 'area';

export const TournamentMapsView: React.FC<TournamentMapsViewProps> = ({
  activeMapId,
  onSelectMap,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('id');
  const [sortAsc, setSortAsc] = useState(true);
  const [filterText, setFilterText] = useState('');

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortKey(key);
      setSortAsc(key === 'id');
    }
  };

  const rows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = TOURNAMENT_MAPS.filter((m) => {
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        `${m.width}x${m.height}`.includes(q) ||
        String(m.seed).includes(q)
      );
    });
    return [...list].sort((a, b) => {
      let va: number | string = a.id;
      let vb: number | string = b.id;
      if (sortKey === 'area') {
        va = a.width * a.height;
        vb = b.width * b.height;
      } else if (sortKey !== 'id') {
        va = a[sortKey];
        vb = b[sortKey];
      }
      if (va < vb) return sortAsc ? -1 : 1;
      if (va > vb) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [filterText, sortKey, sortAsc]);

  const sortHeader = (label: string, key: SortKey, align: 'left' | 'right' = 'right') => (
    <button
      type="button"
      onClick={() => handleSort(key)}
      className={`inline-flex items-center gap-1 font-semibold text-xs text-slate-400 hover:text-slate-100 whitespace-nowrap shrink-0 transition-colors ${
        align === 'right' ? 'justify-end w-full' : ''
      }`}
    >
      <span>{label}</span>
      <ArrowUpDown className="w-3 h-3 text-slate-500" />
    </button>
  );

  return (
    <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          <h2 className="text-lg font-display font-semibold text-slate-100">
            Official Tournament Maps (m01–m20)
          </h2>
          <p className="text-sm text-slate-400">
            Deterministic SplitMix64 seeds generating symmetric 2-player and 4-player arenas.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter by ID, size, or seed..."
            aria-label="Filter tournament maps"
            className="w-60 px-3 py-1.5 text-sm bg-[#111622] text-slate-100 placeholder:text-slate-500 border border-[#1e2738] rounded-lg focus:outline-none focus:border-sky-500"
          />
        </div>
      </div>

      <div className="bg-[#111622] border border-[#1e2738] rounded-xl overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="bg-[#151c2a] border-b border-[#1e2738]">
              <th className="py-2.5 px-3.5 text-left">{sortHeader('Map', 'id', 'left')}</th>
              <th className="py-2.5 px-3.5 text-right">{sortHeader('Dimensions', 'area')}</th>
              <th className="py-2.5 px-3.5 text-right font-semibold text-xs text-slate-400">Seed</th>
              <th className="py-2.5 px-3.5 text-right">{sortHeader('Total Ore', 'ore')}</th>
              <th className="py-2.5 px-3.5 text-right">{sortHeader('Rock %', 'rock_pct')}</th>
              <th className="py-2.5 px-3.5 text-right">{sortHeader('Mines', 'mines')}</th>
              <th className="py-2.5 px-3.5 text-right">{sortHeader('Oil Tiles', 'oil')}</th>
              <th className="py-2.5 px-3.5 text-right font-semibold text-xs text-slate-400">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1a2232]">
            {rows.map((m: TournamentMapSpec) => {
              const isSelected = m.id === activeMapId;
              return (
                <tr
                  key={m.id}
                  className={
                    isSelected
                      ? 'bg-sky-500/10'
                      : 'hover:bg-[#161e2e] transition-colors'
                  }
                >
                  <td className="py-2.5 px-3.5 font-mono font-semibold text-slate-100">{m.id}</td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-300">
                    {m.width}×{m.height}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-400">
                    {m.seed}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-medium text-amber-400">
                    {m.ore.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-300">
                    {m.rock_pct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-rose-400">
                    {m.mines}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-400">
                    {m.oil}
                  </td>
                  <td className="py-2.5 px-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => onSelectMap(m.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-[#263248] bg-[#161e2e] text-slate-200 hover:border-sky-500 hover:text-sky-300 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Play className="w-3 h-3" />
                      <span>Simulate</span>
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="py-8 text-center text-sm text-slate-400">
                  No tournament maps match "{filterText}".
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
