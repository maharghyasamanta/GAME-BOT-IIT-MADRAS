import React, { useEffect, useRef, useState } from 'react';
import { GeneratedMap, Rover, TurnSnapshot } from '../game/types';

export interface MapLayerOptions {
  perspective: number; // -1 = omniscient, 0..3 = player fog of war
  showOre: boolean;
  showMines: boolean;
  showOil: boolean;
  showPortals: boolean;
  showGrid: boolean;
}

export interface InspectedTile {
  x: number;
  y: number;
  terrain: 'ROCK' | 'VAULT' | 'PORTAL' | 'OIL' | 'MINE' | 'OPEN';
  ore: number;
  coins: number;
  vaultOwner: number | null;
  rover: Rover | null;
  visible: boolean;
}

interface ArenaCanvasProps {
  map: GeneratedMap;
  snapshot: TurnSnapshot;
  layers: MapLayerOptions;
  turretRange: number;
  selectedCoords: [number, number] | null;
  onSelectCoords: (coords: [number, number] | null) => void;
  hoverCoords: [number, number] | null;
  onHoverCoords: (coords: [number, number] | null) => void;
}

export function buildTileInspection(
  map: GeneratedMap,
  snapshot: TurnSnapshot,
  perspective: number,
  gx: number,
  gy: number
): InspectedTile | null {
  if (gx < 0 || gy < 0 || gx >= map.width || gy >= map.height) return null;
  const idx = gy * map.width + gx;
  const visMask = perspective >= 0 ? snapshot.visibleMasks[perspective] : null;
  const senMask = perspective >= 0 ? snapshot.sensedMasks[perspective] : null;
  const revMask = perspective >= 0 ? snapshot.revealedMasks?.[perspective] : null;
  const visible = visMask ? visMask[idx] === 1 : true;
  const vaultOwner = map.sites.findIndex(([vx, vy]) => vx === gx && vy === gy);
  const hasMine =
    snapshot.hazard[idx] === 1 &&
    (perspective < 0 || (senMask ? senMask[idx] === 1 : false) || (revMask ? revMask[idx] === 1 : false));

  let terrain: InspectedTile['terrain'] = 'OPEN';
  if (map.rock[idx]) terrain = 'ROCK';
  else if (vaultOwner >= 0) terrain = 'VAULT';
  else if (map.portalAt[idx] >= 0) terrain = 'PORTAL';
  else if (hasMine) terrain = 'MINE';
  else if (map.oil[idx]) terrain = 'OIL';

  const rover =
    snapshot.rovers.find((r) => r.x === gx && r.y === gy && (visible || r.owner === perspective)) ?? null;

  return {
    x: gx,
    y: gy,
    terrain,
    ore: visible ? snapshot.ore[idx] : 0,
    coins: visible ? snapshot.coins[idx] : 0,
    vaultOwner: vaultOwner >= 0 ? vaultOwner : null,
    rover,
    visible,
  };
}

export const TEAM_COLORS = [
  { fill: '#0ea5e9', stroke: '#7dd3fc', label: 'P0' },
  { fill: '#f43f5e', stroke: '#fda4af', label: 'P1' },
  { fill: '#10b981', stroke: '#6ee7b7', label: 'P2' },
  { fill: '#8b5cf6', stroke: '#c4b5fd', label: 'P3' },
];

const CLASS_GLYPH: Record<Rover['cls'], string> = {
  STANDARD: 'S',
  MINER: 'M',
  CARRIER: 'C',
  SCOUT: 'K',
};

export const ArenaCanvas: React.FC<ArenaCanvasProps> = ({
  map,
  snapshot,
  layers,
  turretRange,
  selectedCoords,
  onSelectCoords,
  hoverCoords,
  onHoverCoords,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 720, height: 480 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId: number | null = null;
    const syncSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 40 && h > 40) {
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };
    syncSize();
    const ro = new ResizeObserver(() => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(syncSize);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = size.width;
    const ch = size.height;
    const targetW = cw * dpr;
    const targetH = ch * dpr;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear backdrop
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, cw, ch);

    const pad = 12;
    const cell = Math.max(
      6,
      Math.floor(Math.min((cw - pad * 2) / map.width, (ch - pad * 2) / map.height))
    );
    const boardW = cell * map.width;
    const boardH = cell * map.height;
    const ox = Math.floor((cw - boardW) / 2);
    const oy = Math.floor((ch - boardH) / 2);

    const visMask = layers.perspective >= 0 ? snapshot.visibleMasks[layers.perspective] : null;
    const senMask = layers.perspective >= 0 ? snapshot.sensedMasks[layers.perspective] : null;
    const revMask = layers.perspective >= 0 ? snapshot.revealedMasks?.[layers.perspective] : null;

    // Base floor
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(ox, oy, boardW, boardH);

    // Draw cells
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const i = y * map.width + x;
        const px = ox + x * cell;
        const py = oy + y * cell;
        const isVisible = !visMask || visMask[i] === 1;

        if (!isVisible) {
          ctx.fillStyle = '#090e1a';
          ctx.fillRect(px, py, cell, cell);
          continue;
        }

        if (map.rock[i]) {
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(px, py, cell, cell);
          if (cell >= 10) {
            ctx.fillStyle = '#334155';
            ctx.fillRect(px + 1, py + 1, cell - 2, Math.max(2, Math.floor(cell * 0.2)));
          }
          continue;
        }

        // Ore heat fill
        const oreVal = snapshot.ore[i];
        if (layers.showOre && oreVal > 0) {
          const t = Math.min(1, oreVal / 220);
          const alpha = 0.16 + t * 0.68;
          ctx.fillStyle = `rgba(245, 158, 11, ${alpha.toFixed(3)})`;
          ctx.fillRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
        }

        // Oil slick overlay
        if (layers.showOil && map.oil[i]) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
          ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px + 2, py + cell - 2);
          ctx.lineTo(px + cell - 2, py + 2);
          ctx.stroke();
        }

        // Portals
        if (layers.showPortals && map.portalAt[i] >= 0) {
          const cx = px + cell / 2;
          const cy = py + cell / 2;
          ctx.strokeStyle = '#c084fc';
          ctx.lineWidth = Math.max(1.5, cell * 0.14);
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.34, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#a855f7';
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.14, 0, Math.PI * 2);
          ctx.fill();
        }

        // Concealed mines
        if (layers.showMines && snapshot.hazard[i]) {
          const showMine =
            layers.perspective < 0 || (senMask && senMask[i] === 1) || (revMask && revMask[i] === 1);
          if (showMine) {
            const cx = px + cell / 2;
            const cy = py + cell / 2;
            const r = Math.max(2, cell * 0.24);
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(cx - r, cy - r);
            ctx.lineTo(cx + r, cy + r);
            ctx.moveTo(cx + r, cy - r);
            ctx.lineTo(cx - r, cy + r);
            ctx.stroke();
          }
        }

        // Dropped coins
        const coinVal = snapshot.coins[i];
        if (coinVal > 0) {
          const cx = px + cell / 2;
          const cy = py + cell / 2;
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(2.5, cell * 0.22), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ca8a04';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }

    // Grid lines
    if (layers.showGrid && cell >= 9) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= map.width; x++) {
        const px = ox + x * cell + 0.5;
        ctx.moveTo(px, oy);
        ctx.lineTo(px, oy + boardH);
      }
      for (let y = 0; y <= map.height; y++) {
        const py = oy + y * cell + 0.5;
        ctx.moveTo(ox, py);
        ctx.lineTo(ox + boardW, py);
      }
      ctx.stroke();
    }

    // Portal links (subtle dashed connectors in omniscient view)
    if (layers.showPortals && layers.perspective < 0) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.28)';
      ctx.lineWidth = 1.2;
      for (const [a, b] of map.portals) {
        const ax = ox + ((a % map.width) + 0.5) * cell;
        const ay = oy + (Math.trunc(a / map.width) + 0.5) * cell;
        const bx = ox + ((b % map.width) + 0.5) * cell;
        const by = oy + (Math.trunc(b / map.width) + 0.5) * cell;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Vault bases
    map.sites.forEach(([vx, vy], p) => {
      const px = ox + vx * cell;
      const py = oy + vy * cell;
      const tc = TEAM_COLORS[p % TEAM_COLORS.length];
      ctx.fillStyle = tc.fill;
      ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 1, py + 1, cell - 2, cell - 2);

      if (cell >= 12) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.max(8, Math.floor(cell * 0.45))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tc.label, px + cell / 2, py + cell / 2 + 0.5);
      }
    });

    // Turret radius outline if hovering/selecting a vault
    const activeCell = hoverCoords ?? selectedCoords;
    if (activeCell) {
      const [ax, ay] = activeCell;
      const vaultIdx = map.sites.findIndex(([vx, vy]) => vx === ax && vy === ay);
      if (vaultIdx >= 0) {
        ctx.strokeStyle = TEAM_COLORS[vaultIdx % TEAM_COLORS.length].stroke;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        for (let dy = -turretRange; dy <= turretRange; dy++) {
          for (let dx = -turretRange; dx <= turretRange; dx++) {
            if (Math.abs(dx) + Math.abs(dy) <= turretRange) {
              const tx = ax + dx;
              const ty = ay + dy;
              if (tx >= 0 && ty >= 0 && tx < map.width && ty < map.height) {
                ctx.strokeRect(ox + tx * cell + 1, oy + ty * cell + 1, cell - 2, cell - 2);
              }
            }
          }
        }
        ctx.setLineDash([]);
      }
    }

    // Turn event visual cues (scans, hazards, attacks)
    for (const ev of snapshot.events) {
      if (ev.type === 'haz') {
        const px = ox + (ev.x + 0.5) * cell;
        const py = oy + (ev.y + 0.5) * cell;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, cell * 0.65, 0, Math.PI * 2);
        ctx.stroke();
      } else if (ev.type === 'atk') {
        const atk = snapshot.rovers.find((r) => r.id === ev.roverId);
        const tgt = snapshot.rovers.find((r) => r.id === ev.targetId);
        if (atk && tgt) {
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ox + (atk.x + 0.5) * cell, oy + (atk.y + 0.5) * cell);
          ctx.lineTo(ox + (tgt.x + 0.5) * cell, oy + (tgt.y + 0.5) * cell);
          ctx.stroke();
        }
      }
    }

    // Rovers
    for (const r of snapshot.rovers) {
      const i = r.y * map.width + r.x;
      if (visMask && visMask[i] === 0 && r.owner !== layers.perspective) continue;

      const px = ox + r.x * cell;
      const py = oy + r.y * cell;
      const cx = px + cell / 2;
      const cy = py + cell / 2;
      const tc = TEAM_COLORS[r.owner % TEAM_COLORS.length];
      const radius = Math.max(3, cell * 0.36);

      // Stuck oil halo
      if (r.stuck) {
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 2, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Rover body
      ctx.fillStyle = tc.fill;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = r.cargo > 0 ? '#fde047' : tc.stroke;
      ctx.lineWidth = r.cargo > 0 ? 1.6 : 1;
      ctx.stroke();

      if (cell >= 12) {
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 ${Math.max(8, Math.floor(cell * 0.42))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(CLASS_GLYPH[r.cls], cx, cy + 0.5);
      }

      // Mini HP bar above when damaged
      if (cell >= 10 && r.hp < r.maxHp) {
        const bw = cell - 4;
        const ratio = Math.max(0, Math.min(1, r.hp / r.maxHp));
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px + 2, py + 1, bw, 2.5);
        ctx.fillStyle = ratio > 0.4 ? '#22c55e' : '#ef4444';
        ctx.fillRect(px + 2, py + 1, bw * ratio, 2.5);
      }

      // Cargo fill strip at bottom
      if (cell >= 10 && r.cargo > 0 && r.maxCargo > 0) {
        const bw = cell - 4;
        const ratio = Math.max(0, Math.min(1, r.cargo / r.maxCargo));
        ctx.fillStyle = '#eab308';
        ctx.fillRect(px + 2, py + cell - 3, bw * ratio, 2);
      }
    }

    // Hover / Selected Tile outline
    if (selectedCoords) {
      const [sx, sy] = selectedCoords;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + sx * cell + 0.5, oy + sy * cell + 0.5, cell - 1, cell - 1);
    }
    if (hoverCoords) {
      const [hx, hy] = hoverCoords;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ox + hx * cell + 0.5, oy + hy * cell + 0.5, cell - 1, cell - 1);
    }

    // Outer map border
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox - 0.5, oy - 0.5, boardW + 1, boardH + 1);
  }, [map, snapshot, layers, size, hoverCoords, selectedCoords, turretRange]);

  const toGridCoords = (clientX: number, clientY: number): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const pad = 12;
    const cell = Math.max(
      6,
      Math.floor(Math.min((size.width - pad * 2) / map.width, (size.height - pad * 2) / map.height))
    );
    const boardW = cell * map.width;
    const boardH = cell * map.height;
    const ox = Math.floor((size.width - boardW) / 2);
    const oy = Math.floor((size.height - boardH) / 2);

    const x = clientX - rect.left - ox;
    const y = clientY - rect.top - oy;
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    if (gx < 0 || gy < 0 || gx >= map.width || gy >= map.height) return null;
    return [gx, gy];
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[380px] sm:h-[460px] lg:h-[510px] bg-[#070b14] rounded-md border border-slate-800 overflow-hidden select-none"
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block cursor-crosshair"
        onMouseMove={(e) => {
          const next = toGridCoords(e.clientX, e.clientY);
          if (hoverCoords === next) return;
          if (hoverCoords && next && hoverCoords[0] === next[0] && hoverCoords[1] === next[1]) return;
          onHoverCoords(next);
        }}
        onMouseLeave={() => {
          if (hoverCoords !== null) onHoverCoords(null);
        }}
        onClick={(e) => {
          const coords = toGridCoords(e.clientX, e.clientY);
          if (!coords) {
            onSelectCoords(null);
            return;
          }
          if (selectedCoords && selectedCoords[0] === coords[0] && selectedCoords[1] === coords[1]) {
            onSelectCoords(null);
          } else {
            onSelectCoords(coords);
          }
        }}
      />
    </div>
  );
};
