import React, { useEffect, useRef, useState } from 'react';
import {
  computeRoverFacingRadians,
  getTileCrystals,
  tileHash,
} from '../game/arenaVisuals';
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
  portalPair: number | null;
  rover: Rover | null;
  visible: boolean;
}

interface ArenaCanvasProps {
  map: GeneratedMap;
  snapshot: TurnSnapshot;
  prevSnapshot?: TurnSnapshot | null;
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
    portalPair: map.portalAt[idx] >= 0 ? map.portalAt[idx] + 1 : null,
    rover,
    visible,
  };
}

export const TEAM_COLORS = [
  {
    fill: '#3b82f6',
    stroke: '#60a5fa',
    dark: '#1d4ed8',
    glow: 'rgba(59, 130, 246, 0.45)',
    label: 'P0',
  },
  {
    fill: '#ea580c',
    stroke: '#fb923c',
    dark: '#9a3412',
    glow: 'rgba(249, 115, 22, 0.45)',
    label: 'P1',
  },
  {
    fill: '#10b981',
    stroke: '#34d399',
    dark: '#047857',
    glow: 'rgba(16, 185, 129, 0.45)',
    label: 'P2',
  },
  {
    fill: '#a855f7',
    stroke: '#c084fc',
    dark: '#6b21a8',
    glow: 'rgba(168, 85, 247, 0.45)',
    label: 'P3',
  },
];

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawOctagonPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
) {
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const angle = (k * Math.PI) / 4 + Math.PI / 8;
    const vx = cx + Math.cos(angle) * radius;
    const vy = cy + Math.sin(angle) * radius;
    if (k === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
}

function drawCrystalShard(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  len: number,
  wid: number,
  angle: number
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  const hl = len * 0.5;
  const hw = wid * 0.5;
  const tip = Math.min(hl * 0.42, hw * 1.15);

  // Drop shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.moveTo(0, -hl + 1);
  ctx.lineTo(hw, -hl + tip + 1);
  ctx.lineTo(hw, hl - tip + 1);
  ctx.lineTo(0, hl + 1);
  ctx.lineTo(-hw, hl - tip + 1);
  ctx.lineTo(-hw, -hl + tip + 1);
  ctx.closePath();
  ctx.fill();

  // Main golden prism body
  ctx.fillStyle = '#eab308';
  ctx.beginPath();
  ctx.moveTo(0, -hl);
  ctx.lineTo(hw, -hl + tip);
  ctx.lineTo(hw, hl - tip);
  ctx.lineTo(0, hl);
  ctx.lineTo(-hw, hl - tip);
  ctx.lineTo(-hw, -hl + tip);
  ctx.closePath();
  ctx.fill();

  // Left bright specular facet
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.moveTo(0, -hl);
  ctx.lineTo(0, hl);
  ctx.lineTo(-hw, hl - tip);
  ctx.lineTo(-hw, -hl + tip);
  ctx.closePath();
  ctx.fill();

  // Right warm amber facet
  ctx.fillStyle = '#ca8a04';
  ctx.beginPath();
  ctx.moveTo(0, -hl);
  ctx.lineTo(hw, -hl + tip);
  ctx.lineTo(hw, hl - tip);
  ctx.lineTo(0, hl);
  ctx.closePath();
  ctx.fill();

  // Crisp center ridge highlight
  ctx.strokeStyle = '#fffbeb';
  ctx.lineWidth = Math.max(0.6, wid * 0.16);
  ctx.beginPath();
  ctx.moveTo(0, -hl * 0.78);
  ctx.lineTo(0, hl * 0.72);
  ctx.stroke();

  ctx.restore();
}

function drawOilPool(ctx: CanvasRenderingContext2D, px: number, py: number, cell: number) {
  const pad = Math.max(1.1, cell * 0.06);
  const w = cell - pad * 2;
  const h = cell - pad * 2;
  const x = px + pad;
  const y = py + pad;
  const r = Math.max(3, cell * 0.3);

  // Dark viscous base pool
  drawRoundedRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = 'rgba(20, 26, 38, 0.92)';
  ctx.fill();

  // Iridescent petrol inner sheen
  const sheenGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  sheenGrad.addColorStop(0, 'rgba(168, 85, 247, 0.24)');
  sheenGrad.addColorStop(0.55, 'rgba(34, 197, 94, 0.22)');
  sheenGrad.addColorStop(1, 'rgba(56, 189, 248, 0.18)');
  ctx.fillStyle = sheenGrad;
  ctx.fill();

  // Subtle translucent iridescent border ring
  const borderGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  borderGrad.addColorStop(0, 'rgba(168, 85, 247, 0.55)');
  borderGrad.addColorStop(0.5, 'rgba(74, 222, 128, 0.48)');
  borderGrad.addColorStop(1, 'rgba(96, 165, 250, 0.42)');
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = Math.max(1, cell * 0.048);
  ctx.stroke();

  // Gloss reflection arc inside top-left
  if (cell >= 12) {
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.28)';
    ctx.lineWidth = Math.max(0.9, cell * 0.04);
    ctx.beginPath();
    ctx.arc(x + r * 1.05, y + r * 1.05, r * 0.55, Math.PI * 1.05, Math.PI * 1.68);
    ctx.stroke();
  }
}

function drawMineWarningTriangle(ctx: CanvasRenderingContext2D, px: number, py: number, cell: number) {
  const cx = px + cell / 2;
  const cy = py + cell / 2;

  // Soft crimson danger aura
  const glow = ctx.createRadialGradient(cx, cy, cell * 0.05, cx, cy, cell * 0.52);
  glow.addColorStop(0, 'rgba(239, 68, 68, 0.32)');
  glow.addColorStop(1, 'rgba(239, 68, 68, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(px, py, cell, cell);

  const rad = cell * 0.32;
  const topY = cy - rad * 0.95;
  const botY = cy + rad * 0.78;
  const halfW = rad * 0.98;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, topY);
  ctx.lineTo(cx + halfW, botY);
  ctx.lineTo(cx - halfW, botY);
  ctx.closePath();

  ctx.fillStyle = 'rgba(69, 16, 24, 0.92)';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = Math.max(1.4, cell * 0.075);
  ctx.stroke();

  // Exclamation mark (!)
  if (cell >= 11) {
    ctx.fillStyle = '#fecaca';
    const barW = Math.max(1.3, cell * 0.065);
    const barH = Math.max(2.5, cell * 0.17);
    ctx.fillRect(cx - barW / 2, cy - rad * 0.32, barW, barH);
    ctx.beginPath();
    ctx.arc(cx, cy + rad * 0.42, barW * 0.62, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawPortal(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  cell: number,
  pairNumber: number
) {
  const cx = px + cell / 2;
  const cy = py + cell / 2;

  // Violet ambient glow
  const glow = ctx.createRadialGradient(cx, cy, cell * 0.1, cx, cy, cell * 0.65);
  glow.addColorStop(0, 'rgba(168, 85, 247, 0.55)');
  glow.addColorStop(0.6, 'rgba(147, 51, 234, 0.22)');
  glow.addColorStop(1, 'rgba(147, 51, 234, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 0.65, 0, Math.PI * 2);
  ctx.fill();

  const rOuter = cell * 0.36;
  const rInner = cell * 0.27;

  // Dark vortex core
  ctx.fillStyle = '#2e1065';
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.fill();

  // Inner violet ring
  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = Math.max(1.4, cell * 0.07);
  ctx.beginPath();
  ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
  ctx.stroke();

  // Swirling white-lavender orbital arcs
  ctx.strokeStyle = '#f3e8ff';
  ctx.lineWidth = Math.max(1.3, cell * 0.065);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, -0.4, Math.PI * 0.55);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, Math.PI - 0.4, Math.PI * 1.55);
  ctx.stroke();

  // Pair number (1, 2, ...)
  if (cell >= 11) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.max(8, Math.floor(cell * 0.36))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(pairNumber), cx, cy + 0.5);
  }
}

function drawCoinStack(ctx: CanvasRenderingContext2D, px: number, py: number, cell: number) {
  const cx = px + cell / 2;
  const cy = py + cell / 2;

  // Warm gold glow under coins
  const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, cell * 0.45);
  glow.addColorStop(0, 'rgba(250, 204, 21, 0.38)');
  glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(px, py, cell, cell);

  const rx = Math.max(3, cell * 0.22);
  const ry = Math.max(1.8, cell * 0.13);
  const stackOffsets = [
    [0, cell * 0.1],
    [-cell * 0.03, 0],
    [cell * 0.02, -cell * 0.1],
  ];

  for (const [ox, oy] of stackOffsets) {
    const x = cx + ox;
    const y = cy + oy;
    // Cylinder edge
    ctx.fillStyle = '#b45309';
    ctx.beginPath();
    ctx.ellipse(x, y + Math.max(1, cell * 0.045), rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Coin top face
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = Math.max(0.8, cell * 0.035);
    ctx.stroke();
  }
}

function drawVaultAndTurretZone(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  cell: number,
  vx: number,
  vy: number,
  playerIdx: number,
  turretRange: number,
  isHighlighted: boolean
) {
  const tc = TEAM_COLORS[playerIdx % TEAM_COLORS.length];
  const cx = ox + (vx + 0.5) * cell;
  const cy = oy + (vy + 0.5) * cell;

  // 1. Dashed diamond turret range perimeter (matching reference screenshot)
  const diamondRadius = (turretRange + 0.62) * cell;
  ctx.save();
  ctx.strokeStyle = isHighlighted ? tc.stroke : `${tc.stroke}88`;
  ctx.lineWidth = isHighlighted ? 1.8 : 1.25;
  ctx.setLineDash([Math.max(4, cell * 0.22), Math.max(3, cell * 0.16)]);
  ctx.beginPath();
  ctx.moveTo(cx, cy - diamondRadius);
  ctx.lineTo(cx + diamondRadius, cy);
  ctx.lineTo(cx, cy + diamondRadius);
  ctx.lineTo(cx - diamondRadius, cy);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // 2. Vault ambient glow
  const glowR = cell * 1.25;
  const glow = ctx.createRadialGradient(cx, cy, cell * 0.15, cx, cy, glowR);
  glow.addColorStop(0, tc.glow);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
  ctx.fill();

  // 3. Fortified octagonal base (slightly larger than 1 tile)
  const outerR = cell * 0.74;
  const midR = cell * 0.54;
  const innerR = cell * 0.28;

  // Outer drop shadow
  ctx.save();
  drawOctagonPath(ctx, cx, cy + 1.5, outerR);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fill();

  // Outer armored octagon
  drawOctagonPath(ctx, cx, cy, outerR);
  ctx.fillStyle = '#182132';
  ctx.fill();
  ctx.strokeStyle = tc.stroke;
  ctx.lineWidth = Math.max(1.8, cell * 0.09);
  ctx.stroke();

  // Structural radial struts
  ctx.strokeStyle = tc.fill;
  ctx.lineWidth = Math.max(1.3, cell * 0.065);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
    ctx.lineTo(cx + Math.cos(a) * outerR * 0.9, cy + Math.sin(a) * outerR * 0.9);
    ctx.stroke();
  }

  // Mid octagon ring
  drawOctagonPath(ctx, cx, cy, midR);
  ctx.fillStyle = tc.dark;
  ctx.fill();
  ctx.strokeStyle = tc.stroke;
  ctx.lineWidth = Math.max(1.2, cell * 0.06);
  ctx.stroke();

  // Inner reactor core
  const coreHalf = Math.max(2, cell * 0.15);
  drawRoundedRectPath(ctx, cx - coreHalf, cy - coreHalf, coreHalf * 2, coreHalf * 2, 2);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = tc.fill;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
}

function drawRoverSprite(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  cell: number,
  rover: Rover,
  facingRad: number
) {
  const cx = px + cell / 2;
  const cy = py + cell / 2;
  const tc = TEAM_COLORS[rover.owner % TEAM_COLORS.length];

  // Stuck oil warning ring
  if (rover.stuck) {
    ctx.save();
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(cx, cy, cell * 0.46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(facingRad);

  const trackW = Math.max(2.2, cell * 0.16);
  const trackH = Math.max(6.5, cell * 0.74);
  const bodyW = Math.max(5.5, cell * 0.54);
  const bodyH = Math.max(6.5, cell * 0.62);

  // 1. Left & right tank treads
  const leftTrackX = -bodyW / 2 - trackW * 0.72;
  const rightTrackX = bodyW / 2 - trackW * 0.28;
  const trackY = -trackH / 2;

  ctx.fillStyle = '#0b101b';
  drawRoundedRectPath(ctx, leftTrackX, trackY, trackW, trackH, 1.5);
  ctx.fill();
  drawRoundedRectPath(ctx, rightTrackX, trackY, trackW, trackH, 1.5);
  ctx.fill();

  // Metallic tread cleats
  if (cell >= 12) {
    ctx.fillStyle = '#475569';
    const cleatCount = 4;
    for (let c = 0; c < cleatCount; c++) {
      const cyOff = trackY + 1.5 + (c * (trackH - 4)) / (cleatCount - 1);
      ctx.fillRect(leftTrackX + 0.5, cyOff, trackW - 1, Math.max(1, cell * 0.048));
      ctx.fillRect(rightTrackX + 0.5, cyOff, trackW - 1, Math.max(1, cell * 0.048));
    }
  }

  // 2. Class-specific front attachments & chassis
  if (rover.cls === 'MINER') {
    // Conical silver spiral drill protruding forward (-Y)
    const drillBaseY = -bodyH * 0.32;
    const drillTipY = -cell * 0.54;
    const drillHalfW = bodyW * 0.38;

    // Drill left bright half
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(0, drillTipY);
    ctx.lineTo(0, drillBaseY);
    ctx.lineTo(-drillHalfW, drillBaseY);
    ctx.closePath();
    ctx.fill();

    // Drill right shaded half
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(0, drillTipY);
    ctx.lineTo(drillHalfW, drillBaseY);
    ctx.lineTo(0, drillBaseY);
    ctx.closePath();
    ctx.fill();

    // Spiral drill thread lines
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(1, cell * 0.048);
    ctx.beginPath();
    ctx.moveTo(-drillHalfW * 0.65, drillBaseY - (drillBaseY - drillTipY) * 0.25);
    ctx.lineTo(drillHalfW * 0.45, drillBaseY - (drillBaseY - drillTipY) * 0.45);
    ctx.moveTo(-drillHalfW * 0.35, drillBaseY - (drillBaseY - drillTipY) * 0.6);
    ctx.lineTo(drillHalfW * 0.22, drillBaseY - (drillBaseY - drillTipY) * 0.78);
    ctx.stroke();

    // Armored miner chassis
    drawRoundedRectPath(ctx, -bodyW / 2, -bodyH * 0.34, bodyW, bodyH * 0.84, 2.5);
    ctx.fillStyle = tc.dark;
    ctx.fill();
    ctx.strokeStyle = tc.stroke;
    ctx.lineWidth = Math.max(1.1, cell * 0.052);
    ctx.stroke();

    // Circular miner turret dome
    ctx.fillStyle = tc.fill;
    ctx.beginPath();
    ctx.arc(0, bodyH * 0.07, bodyW * 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Dark center hatch dot
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, bodyH * 0.07, Math.max(1.5, bodyW * 0.17), 0, Math.PI * 2);
    ctx.fill();
  } else if (rover.cls === 'CARRIER') {
    // Wide heavy hauler frame with golden cargo bed
    const cW = bodyW * 1.1;
    const cH = bodyH * 1.12;
    drawRoundedRectPath(ctx, -cW / 2, -cH / 2, cW, cH, 2.5);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = tc.fill;
    ctx.lineWidth = Math.max(1.2, cell * 0.06);
    ctx.stroke();

    // Golden cargo container bay
    const bayW = cW * 0.76;
    const bayH = cH * 0.76;
    drawRoundedRectPath(ctx, -bayW / 2, -bayH / 2, bayW, bayH, 1.5);
    ctx.fillStyle = '#eab308';
    ctx.fill();
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Front cab sensor dot
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, -bayH * 0.16, Math.max(1.6, cW * 0.17), 0, Math.PI * 2);
    ctx.fill();
  } else if (rover.cls === 'SCOUT') {
    // Sleek compact scout chassis
    const sW = bodyW * 0.88;
    const sH = bodyH * 0.92;
    drawRoundedRectPath(ctx, -sW / 2, -sH / 2, sW, sH, 3);
    ctx.fillStyle = tc.fill;
    ctx.fill();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = Math.max(1, cell * 0.05);
    ctx.stroke();

    // Front radar dish / visor
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = Math.max(1.2, cell * 0.06);
    ctx.beginPath();
    ctx.arc(0, -sH * 0.28, sW * 0.34, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, sH * 0.05, Math.max(1.4, sW * 0.18), 0, Math.PI * 2);
    ctx.fill();
  } else {
    // STANDARD combat rover: front gun barrel + armored chassis
    const barrelW = Math.max(1.8, cell * 0.11);
    const barrelH = Math.max(3, cell * 0.22);
    ctx.fillStyle = '#475569';
    ctx.fillRect(-barrelW / 2, -bodyH / 2 - barrelH * 0.65, barrelW, barrelH);

    // Outer white/metallic trim border
    drawRoundedRectPath(ctx, -bodyW / 2, -bodyH / 2, bodyW, bodyH, 2.2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Inner team-colored armor plate
    const innerPad = Math.max(1.2, cell * 0.06);
    drawRoundedRectPath(
      ctx,
      -bodyW / 2 + innerPad,
      -bodyH / 2 + innerPad,
      bodyW - innerPad * 2,
      bodyH - innerPad * 2,
      1.5
    );
    ctx.fillStyle = tc.fill;
    ctx.fill();

    // Central dark turret port
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.6, bodyW * 0.2), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // 3. Unrotated overhead HP bar (matching the crisp floating bars in reference screenshot)
  if (cell >= 11) {
    const bw = Math.max(10, cell * 0.78);
    const bh = Math.max(2.5, cell * 0.13);
    const bx = cx - bw / 2;
    const by = py - Math.max(2.5, cell * 0.12);
    const ratio = Math.max(0, Math.min(1, rover.hp / Math.max(1, rover.maxHp)));

    ctx.fillStyle = 'rgba(7, 10, 18, 0.92)';
    ctx.fillRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);

    ctx.fillStyle = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#eab308' : '#ef4444';
    ctx.fillRect(bx, by, bw * ratio, bh);
  }
}

const FRAME_PAD = 10;
const MAX_BOARD_H = 560;

function computeBoardLayout(availW: number, mapW: number, mapH: number) {
  const safeW = Math.max(280, availW);
  const rawCell = Math.max(8, Math.min((safeW - FRAME_PAD * 2) / mapW, MAX_BOARD_H / mapH));
  const boardW = Math.round(rawCell * mapW);
  const boardH = Math.round(rawCell * mapH);
  const cell = boardW / mapW;
  const canvasW = boardW + FRAME_PAD * 2;
  const canvasH = boardH + FRAME_PAD * 2;
  return { cell, boardW, boardH, canvasW, canvasH, ox: FRAME_PAD, oy: FRAME_PAD };
}

export const ArenaCanvas: React.FC<ArenaCanvasProps> = ({
  map,
  snapshot,
  prevSnapshot = null,
  layers,
  turretRange,
  selectedCoords,
  onSelectCoords,
  hoverCoords,
  onHoverCoords,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [availWidth, setAvailWidth] = useState<number>(680);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId: number | null = null;
    const syncSize = () => {
      const w = el.clientWidth;
      if (w > 40) {
        setAvailWidth((prev) => (prev === w ? prev : w));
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

  const layout = computeBoardLayout(availWidth, map.width, map.height);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { cell, boardW, boardH, canvasW: cw, canvasH: ch, ox, oy } = computeBoardLayout(
      availWidth,
      map.width,
      map.height
    );
    const targetW = Math.round(cw * dpr);
    const targetH = Math.round(ch * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Outer tactical frame backdrop
    ctx.fillStyle = '#0d111a';
    ctx.fillRect(0, 0, cw, ch);

    const visMask = layers.perspective >= 0 ? snapshot.visibleMasks[layers.perspective] : null;
    const senMask = layers.perspective >= 0 ? snapshot.sensedMasks[layers.perspective] : null;
    const revMask = layers.perspective >= 0 ? snapshot.revealedMasks?.[layers.perspective] : null;

    // Board dark obsidian floor
    ctx.fillStyle = '#131722';
    ctx.fillRect(ox, oy, boardW, boardH);

    // Subtle floor grid & ambient dust specks
    if (layers.showGrid && cell >= 9) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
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

    // Pass 1: Open floor dust, Oil pools, Ore glow + Crystal shards, Portals, Mines, Coin stacks
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const i = y * map.width + x;
        const px = ox + x * cell;
        const py = oy + y * cell;
        const isVisible = !visMask || visMask[i] === 1;

        if (!isVisible) {
          ctx.fillStyle = '#090c14';
          ctx.fillRect(px, py, cell, cell);
          continue;
        }

        if (map.rock[i]) {
          continue; // Drawn in Pass 2 for proper 2.5D cliff extrusion layering
        }

        // Subtle deterministic floor dust speck on open tiles
        const h = tileHash(x, y, 0);
        if ((h & 7) === 0 && cell >= 12) {
          const sx = px + 3 + ((h >>> 4) % Math.max(2, Math.floor(cell - 6)));
          const sy = py + 3 + ((h >>> 10) % Math.max(2, Math.floor(cell - 6)));
          ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
          ctx.fillRect(sx, sy, 1.5, 1.5);
        }

        // Warm golden ambient glow on ore tiles
        const oreVal = snapshot.ore[i];
        if (layers.showOre && oreVal > 0) {
          const t = Math.min(1, oreVal / 200);
          ctx.fillStyle = `rgba(217, 155, 22, ${(0.08 + t * 0.24).toFixed(3)})`;
          ctx.fillRect(px, py, cell, cell);
          const cx = px + cell / 2;
          const cy = py + cell / 2;
          const grad = ctx.createRadialGradient(cx, cy, cell * 0.05, cx, cy, cell * 0.75);
          grad.addColorStop(0, `rgba(250, 204, 21, ${(0.18 + t * 0.34).toFixed(3)})`);
          grad.addColorStop(0.65, `rgba(202, 138, 4, ${(0.1 + t * 0.22).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(161, 98, 7, 0.04)');
          ctx.fillStyle = grad;
          ctx.fillRect(px, py, cell, cell);
        }

        // Iridescent Oil slick pool (drawn before crystals so ore inside oil tiles gleams on top)
        if (layers.showOil && map.oil[i]) {
          drawOilPool(ctx, px, py, cell);
        }

        // Faceted golden ore crystal shards
        if (layers.showOre && oreVal > 0) {
          const shards = getTileCrystals(x, y, oreVal);
          const cx = px + cell / 2;
          const cy = py + cell / 2;
          for (const sh of shards) {
            drawCrystalShard(
              ctx,
              cx + sh.offsetX * cell,
              cy + sh.offsetY * cell,
              sh.length * cell,
              sh.width * cell,
              sh.angle
            );
          }
        }

        // Swirling numbered portals
        if (layers.showPortals && map.portalAt[i] >= 0) {
          drawPortal(ctx, px, py, cell, map.portalAt[i] + 1);
        }

        // Concealed / detected mines (Red warning triangles)
        if (layers.showMines && snapshot.hazard[i]) {
          const showMine =
            layers.perspective < 0 || (senMask && senMask[i] === 1) || (revMask && revMask[i] === 1);
          if (showMine) {
            drawMineWarningTriangle(ctx, px, py, cell);
          }
        }

        // Stacked gold coin piles
        if (snapshot.coins[i] > 0) {
          drawCoinStack(ctx, px, py, cell);
        }
      }
    }

    // Pass 2: 2.5D Extruded Rock Walls & Cliff Front Faces
    const cliffH = Math.max(2, Math.round(cell * 0.24));
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const i = y * map.width + x;
        if (!map.rock[i]) continue;
        const isVisible = !visMask || visMask[i] === 1;
        const px = ox + x * cell;
        const py = oy + y * cell;

        if (!isVisible) {
          ctx.fillStyle = '#0e131f';
          ctx.fillRect(px, py, cell, cell);
          continue;
        }

        const hasRockAbove = y > 0 && map.rock[(y - 1) * map.width + x] === 1;
        const hasRockBelow = y + 1 < map.height && map.rock[(y + 1) * map.width + x] === 1;
        const hasRockLeft = x > 0 && map.rock[y * map.width + (x - 1)] === 1;
        const hasRockRight = x + 1 < map.width && map.rock[y * map.width + (x + 1)] === 1;

        // Top rock face
        ctx.fillStyle = '#4c5770';
        ctx.fillRect(px, py, cell, cell);

        // Subtle stone block grid seam
        ctx.strokeStyle = 'rgba(26, 33, 48, 0.38)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);

        // Exposed top highlight bevel
        if (!hasRockAbove) {
          ctx.fillStyle = '#687592';
          ctx.fillRect(px, py, cell, Math.max(1.5, cell * 0.1));
        }
        if (!hasRockLeft) {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.fillRect(px, py, Math.max(1, cell * 0.07), cell);
        }
        if (!hasRockRight) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
          ctx.fillRect(px + cell - Math.max(1, cell * 0.07), py, Math.max(1, cell * 0.07), cell);
        }

        // Deterministic stone texture notches
        if (cell >= 12) {
          const h = tileHash(x, y, 99);
          const nx = px + 3 + (h % Math.max(2, Math.floor(cell - 7)));
          const ny = py + 3 + ((h >>> 6) % Math.max(2, Math.floor(cell - 8)));
          ctx.fillStyle = (h & 1) === 0 ? 'rgba(25, 32, 46, 0.35)' : 'rgba(148, 163, 184, 0.2)';
          ctx.fillRect(nx, ny, Math.max(2, cell * 0.14), Math.max(1.2, cell * 0.07));
        }

        // 3D vertical front cliff face when cell below is open
        if (!hasRockBelow) {
          ctx.fillStyle = '#2d3548';
          ctx.fillRect(px, py + cell - cliffH, cell, cliffH);
          ctx.fillStyle = '#1b202d';
          ctx.fillRect(px, py + cell - Math.max(1, cliffH * 0.4), cell, Math.max(1.5, cliffH * 0.55));
        }
      }
    }

    // Pass 3: Portal pair connector lines (subtle when hovering a portal or when portal layer active)
    const activeCell = hoverCoords ?? selectedCoords;
    if (layers.showPortals && layers.perspective < 0) {
      const hoveredPortalPair =
        activeCell && map.portalAt[activeCell[1] * map.width + activeCell[0]] >= 0
          ? map.portalAt[activeCell[1] * map.width + activeCell[0]]
          : -1;

      ctx.save();
      ctx.setLineDash([4, 5]);
      for (let k = 0; k < map.portals.length; k++) {
        const [a, b] = map.portals[k];
        const isHoveredPair = k === hoveredPortalPair;
        ctx.strokeStyle = isHoveredPair
          ? 'rgba(216, 180, 254, 0.75)'
          : 'rgba(192, 132, 252, 0.16)';
        ctx.lineWidth = isHoveredPair ? 1.8 : 1;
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

    // Pass 4: Fortified Octagonal Vault Bases + Dashed Diamond Turret Perimeters
    map.sites.forEach(([vx, vy], p) => {
      const isHighlighted =
        activeCell !== null && activeCell[0] === vx && activeCell[1] === vy;
      drawVaultAndTurretZone(ctx, ox, oy, cell, vx, vy, p, turretRange, isHighlighted);
    });

    // Pass 5: Turn combat, mine detonation, and scan visual effects
    for (const ev of snapshot.events) {
      if (ev.type === 'haz') {
        const px = ox + (ev.x + 0.5) * cell;
        const py = oy + (ev.y + 0.5) * cell;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, cell * 0.68, 0, Math.PI * 2);
        ctx.stroke();
      } else if (ev.type === 'atk') {
        const atk = snapshot.rovers.find((r) => r.id === ev.roverId);
        const tgt = snapshot.rovers.find((r) => r.id === ev.targetId);
        if (atk && tgt) {
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(ox + (atk.x + 0.5) * cell, oy + (atk.y + 0.5) * cell);
          ctx.lineTo(ox + (tgt.x + 0.5) * cell, oy + (tgt.y + 0.5) * cell);
          ctx.stroke();
        }
      } else if (ev.type === 'turret') {
        const site = map.sites[ev.vaultOwner];
        const tgt = snapshot.rovers.find((r) => r.id === ev.roverId);
        if (site && tgt) {
          ctx.strokeStyle = TEAM_COLORS[ev.vaultOwner % TEAM_COLORS.length].stroke;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ox + (site[0] + 0.5) * cell, oy + (site[1] + 0.5) * cell);
          ctx.lineTo(ox + (tgt.x + 0.5) * cell, oy + (tgt.y + 0.5) * cell);
          ctx.stroke();
        }
      }
    }

    // Pass 6: Tracked Top-Down Rover Sprites
    for (const r of snapshot.rovers) {
      const i = r.y * map.width + r.x;
      if (visMask && visMask[i] === 0 && r.owner !== layers.perspective) continue;

      const px = ox + r.x * cell;
      const py = oy + r.y * cell;
      const facing = computeRoverFacingRadians(r, prevSnapshot, snapshot, map);
      drawRoverSprite(ctx, px, py, cell, r, facing);
    }

    // Pass 7: Hover & Selected Tile Reticles
    if (selectedCoords) {
      const [sx, sy] = selectedCoords;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + sx * cell + 0.5, oy + sy * cell + 0.5, cell - 1, cell - 1);
    }
    if (hoverCoords) {
      const [hx, hy] = hoverCoords;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ox + hx * cell + 0.5, oy + hy * cell + 0.5, cell - 1, cell - 1);
    }

    // Outer tactical board border
    ctx.strokeStyle = '#1e2738';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox - 0.5, oy - 0.5, boardW + 1, boardH + 1);
  }, [map, snapshot, prevSnapshot, layers, availWidth, hoverCoords, selectedCoords, turretRange]);

  const toGridCoords = (clientX: number, clientY: number): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const { cell, ox, oy } = computeBoardLayout(availWidth, map.width, map.height);

    const x = clientX - rect.left - ox;
    const y = clientY - rect.top - oy;
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    if (gx < 0 || gy < 0 || gx >= map.width || gy >= map.height) return null;
    return [gx, gy];
  };

  return (
    <div ref={containerRef} className="w-full flex justify-center">
      <div
        data-testid="arena-canvas-container"
        style={{ width: `${layout.canvasW}px`, height: `${layout.canvasH}px` }}
        className="relative bg-[#0d111a] rounded-xl border border-[#1e2738] shadow-inner overflow-hidden select-none"
      >
        <canvas
          ref={canvasRef}
          aria-label="Code Conquest tactical arena map"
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
    </div>
  );
};
