import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Download, Play } from 'lucide-react';
import {
  ADVANCE_MAPS,
  ALL_MAPS,
  ARCHETYPE_LABELS,
  EXTENDED_1V1_MAPS,
  SYMMETRY_LABELS,
  TOURNAMENT_MAPS,
} from '../game/maps';
import { MapArchetype, MapSymmetry, TournamentMapSpec } from '../game/types';

interface TournamentMapsViewProps {
  activeMapId: string;
  onSelectMap: (mapId: string) => void;
}

type SortKey = 'id' | 'ore' | 'rock_pct' | 'mines' | 'oil' | 'area';
type CategoryFilter = 'all' | 'official' | 'advance' | 'symmetric' | 'asymmetric';

export const TournamentMapsView: React.FC<TournamentMapsViewProps> = ({
  activeMapId,
  onSelectMap,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('id');
  const [sortAsc, setSortAsc] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [archetypeFilter, setArchetypeFilter] = useState<'all' | MapArchetype>('all');
  const [symmetryFilter, setSymmetryFilter] = useState<'all' | MapSymmetry>('all');

  const symCount = useMemo(
    () => EXTENDED_1V1_MAPS.filter((m) => m.category === 'symmetric').length,
    []
  );
  const asymCount = useMemo(
    () => EXTENDED_1V1_MAPS.filter((m) => m.category === 'asymmetric').length,
    []
  );

  const availableArchetypes = useMemo(() => {
    const set = new Set<MapArchetype>();
    for (const m of ALL_MAPS) {
      set.add(m.archetype ?? 'tournament');
    }
    return Array.from(set);
  }, []);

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
    const list = ALL_MAPS.filter((m) => {
      const cat = m.category ?? 'official';
      const sym = m.symmetry ?? 'rotational';
      const arch = m.archetype ?? 'tournament';
      if (categoryFilter !== 'all' && cat !== categoryFilter) return false;
      if (archetypeFilter !== 'all' && arch !== archetypeFilter) return false;
      if (symmetryFilter !== 'all' && sym !== symmetryFilter) return false;
      if (!q) return true;
      const archLabel = ARCHETYPE_LABELS[arch].toLowerCase();
      const symLabel = SYMMETRY_LABELS[sym].toLowerCase();
      return (
        m.id.toLowerCase().includes(q) ||
        (m.name?.toLowerCase().includes(q) ?? false) ||
        `${m.width}x${m.height}`.includes(q) ||
        String(m.seed).includes(q) ||
        archLabel.includes(q) ||
        symLabel.includes(q)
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
  }, [filterText, categoryFilter, archetypeFilter, symmetryFilter, sortKey, sortAsc]);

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
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-semibold text-slate-100">
            1v1 &amp; Tournament Map Library ({ALL_MAPS.length} Maps)
          </h2>
          <p className="text-sm text-slate-400">
            {TOURNAMENT_MAPS.length} official caverns, {ADVANCE_MAPS.length} advance floating-portal maps, and {EXTENDED_1V1_MAPS.length} symmetric &amp; asymmetric 1v1 arenas across {availableArchetypes.length} map types.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#263248] bg-[#0b0f17] p-0.5">
            {(
              [
                { id: 'all', label: `All (${ALL_MAPS.length})` },
                { id: 'official', label: `Official (${TOURNAMENT_MAPS.length})` },
                { id: 'advance', label: `Advance (${ADVANCE_MAPS.length})` },
                { id: 'symmetric', label: `Symmetric (${symCount})` },
                { id: 'asymmetric', label: `Asymmetric (${asymCount})` },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                  categoryFilter === cat.id
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <a
            href="/maps_and_changed_files.pdf"
            download="maps_and_changed_files.pdf"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#263248] bg-[#161e2e] text-slate-200 hover:border-sky-500 hover:text-sky-300 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Maps &amp; Changes PDF</span>
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-[#111622] border border-[#1e2738] rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by map type"
            value={archetypeFilter}
            onChange={(e) => setArchetypeFilter(e.target.value as 'all' | MapArchetype)}
            className="px-2.5 py-1.5 text-xs bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Map Types ({availableArchetypes.length})</option>
            {availableArchetypes.map((arch) => (
              <option key={arch} value={arch}>
                {ARCHETYPE_LABELS[arch]}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by symmetry"
            value={symmetryFilter}
            onChange={(e) => setSymmetryFilter(e.target.value as 'all' | MapSymmetry)}
            className="px-2.5 py-1.5 text-xs bg-[#0b0f17] text-slate-100 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Symmetries</option>
            {(Object.keys(SYMMETRY_LABELS) as MapSymmetry[]).map((sym) => (
              <option key={sym} value={sym}>
                {SYMMETRY_LABELS[sym]}
              </option>
            ))}
          </select>

          {(categoryFilter !== 'all' || archetypeFilter !== 'all' || symmetryFilter !== 'all' || filterText) && (
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('all');
                setArchetypeFilter('all');
                setSymmetryFilter('all');
                setFilterText('');
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#263248] bg-[#161e2e] text-slate-300 hover:text-slate-100"
            >
              Reset Filters
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            Showing {rows.length} / {ALL_MAPS.length}
          </span>
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Search ID, name, type, size..."
            aria-label="Filter tournament maps"
            className="w-60 px-3 py-1.5 text-xs bg-[#0b0f17] text-slate-100 placeholder:text-slate-500 border border-[#263248] rounded-lg focus:outline-none focus:border-sky-500"
          />
        </div>
      </div>

      <div className="bg-[#111622] border border-[#1e2738] rounded-xl overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="bg-[#151c2a] border-b border-[#1e2738]">
              <th className="py-2.5 px-3.5 text-left">{sortHeader('Map', 'id', 'left')}</th>
              <th className="py-2.5 px-3.5 text-left font-semibold text-xs text-slate-400">Type &amp; Symmetry</th>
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
              const sym = m.symmetry ?? 'rotational';
              const arch = m.archetype ?? 'tournament';
              const isAsym = sym === 'asymmetric';
              return (
                <tr
                  key={m.id}
                  className={
                    isSelected
                      ? 'bg-sky-500/10'
                      : 'hover:bg-[#161e2e] transition-colors'
                  }
                >
                  <td className="py-2.5 px-3.5 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-100">{m.id}</span>
                      {m.name && <span className="text-xs text-slate-300">{m.name}</span>}
                    </div>
                  </td>
                  <td className="py-2.5 px-3.5 whitespace-nowrap">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={
                          m.category === 'advance'
                            ? 'text-purple-300 font-semibold'
                            : 'text-slate-200 font-medium'
                        }
                      >
                        {m.category === 'advance' ? 'Advance · ' : ''}
                        {ARCHETYPE_LABELS[arch]}
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className={isAsym ? 'text-amber-400 font-mono' : 'text-sky-400 font-mono'}>
                        {SYMMETRY_LABELS[sym]}
                      </span>
                    </div>
                  </td>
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
                <td colSpan={9} className="py-8 text-center text-sm text-slate-400">
                  No maps match the current filter criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
