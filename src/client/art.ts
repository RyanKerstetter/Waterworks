// Original vector art for Waterworks: flat, classic-looking pipe cards.

import type { Board, CardKind, Material, Tile } from '../shared/types';
import { bit, boardBounds, cardMaterial, cardShape, DX, DY, isBlocking, parseKey, shapeMask, tileMask } from '../shared/rules';

export const DEFS_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">
<defs>
  <linearGradient id="g-brass" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fbe7a6"/><stop offset=".45" stop-color="#d4a94a"/><stop offset="1" stop-color="#7d5a1a"/>
  </linearGradient>
  <radialGradient id="g-brass-r" cx=".38" cy=".35" r=".72">
    <stop offset="0" stop-color="#fff1c4"/><stop offset=".5" stop-color="#d4a94a"/><stop offset="1" stop-color="#6d4c14"/>
  </radialGradient>
  <linearGradient id="g-steel" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#eef3f6"/><stop offset=".5" stop-color="#9fb0bb"/><stop offset="1" stop-color="#56656f"/>
  </linearGradient>
  <linearGradient id="g-water" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#bff0ff"/><stop offset="1" stop-color="#2a9fc1"/>
  </linearGradient>
  <pattern id="p-bp" width="10" height="14" patternUnits="userSpaceOnUse">
    <rect width="10" height="14" fill="#1b4b74"/>
    <path d="M10 0H0V14" fill="none" stroke="#8cc4ee" stroke-opacity=".22" stroke-width=".6"/>
  </pattern>
  <pattern id="p-hazard" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="10" height="10" fill="#f2c230"/><rect width="5" height="10" fill="#222"/>
  </pattern>
  <clipPath id="clip-art"><rect x="1" y="1" width="98" height="98" rx="5"/></clipPath>
  <clipPath id="clip-tile"><rect x="1" y="1" width="98" height="138" rx="6"/></clipPath>
  <clipPath id="clip-card"><rect x="1" y="1" width="98" height="138" rx="7"/></clipPath>
</defs>
</svg>`;

export function installDefs() {
  document.body.insertAdjacentHTML('afterbegin', DEFS_SVG);
}

// ---------------------------------------------------------------- pieces
// Flat, classic card look: white cards, pipes drawn to the card edges so neighbours join up.
// Copper is orange, lead is dull grey, leaky lead is cracked and dripping. Nothing animates.

interface Palette {
  body: string;
  light: string;
  dark: string;
}

const PAL: Record<Material, Palette> = {
  copper: { body: '#c8702f', light: '#f4ab73', dark: '#7f3f14' },
  lead: { body: '#8e959b', light: '#d3d8dc', dark: '#575e64' },
  leaky: { body: '#8e959b', light: '#d3d8dc', dark: '#575e64' },
};
const INK = '#1e1e1e';
const PIPE = 24;

export interface TileOpts {
  color?: string;
  /** Water is running through (finished pipeline). */
  flow?: boolean;
  /** A square icon (player lists) instead of a card-shaped board tile. */
  square?: boolean;
}

interface Frame {
  w: number;
  h: number;
}

const armEnd = (f: Frame, d: number): [number, number] =>
  [
    [f.w / 2, 0],
    [f.w, f.h / 2],
    [f.w / 2, f.h],
    [0, f.h / 2],
  ][d] as [number, number];

/** Path(s) for the pipe through the openings in `mask`. */
function pipePaths(mask: number, f: Frame): string[] {
  const sides = [0, 1, 2, 3].filter((d) => mask & bit(d));
  const cx = f.w / 2;
  const cy = f.h / 2;
  if (sides.length === 2 && (sides[1] - sides[0]) % 2 === 1) {
    // Elbow: a rounded bend between two neighbouring sides.
    const [a, b] = sides.map((d) => armEnd(f, d));
    return [`M${a[0]} ${a[1]}L${cx + (a[0] - cx) * 0.3} ${cy + (a[1] - cy) * 0.3}Q${cx} ${cy} ${cx + (b[0] - cx) * 0.3} ${cy + (b[1] - cy) * 0.3}L${b[0]} ${b[1]}`];
  }
  return sides.map((d) => {
    const [x, y] = armEnd(f, d);
    return `M${x} ${y}L${cx} ${cy}`;
  });
}

function drawPipe(paths: string[], p: Palette, flow: boolean): string {
  const d = paths.join('');
  return (
    `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${PIPE + 4}" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${p.body}" stroke-width="${PIPE}" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${p.light}" stroke-width="5" stroke-linejoin="round" transform="translate(-4 -4)" opacity=".75"/>` +
    (flow ? `<path d="${d}" fill="none" stroke="#3aa7d8" stroke-width="9" stroke-linejoin="round" opacity=".9"/>` : '')
  );
}

/** A coupling band across the pipe near each card edge. */
function couplings(mask: number, f: Frame, p: Palette): string {
  let s = '';
  for (let d = 0; d < 4; d++) {
    if (!(mask & bit(d))) continue;
    const [x, y] = armEnd(f, d);
    const horiz = d === 1 || d === 3;
    const off = 9;
    const bx = horiz ? x + (d === 1 ? -off - 9 : off) : x - (PIPE + 10) / 2;
    const by = horiz ? y - (PIPE + 10) / 2 : y + (d === 2 ? -off - 9 : off);
    const bw = horiz ? 9 : PIPE + 10;
    const bh = horiz ? PIPE + 10 : 9;
    s += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="2" fill="${p.dark}" stroke="${INK}" stroke-width="2"/>`;
  }
  return s;
}

/** Crack and water drops where a leaky pipe leaks (static). */
function leakMark(mask: number, f: Frame, repaired: boolean): string {
  const d = [0, 1, 2, 3].find((i) => mask & bit(i)) ?? 0;
  const [ex, ey] = armEnd(f, d);
  const x = (ex + f.w / 2) / 2;
  const y = (ey + f.h / 2) / 2;
  const across = d === 0 || d === 2 ? 0 : 90;
  if (repaired) {
    return `<g transform="translate(${x} ${y}) rotate(${across})"><rect x="-17" y="-5" width="34" height="10" rx="3" fill="#c9ccce" stroke="${INK}" stroke-width="2"/></g>`;
  }
  const drops = [
    [-20, -10, 3.2],
    [19, -14, 2.6],
    [-24, 8, 2.4],
    [22, 9, 3],
    [-6, -22, 2.2],
  ]
    .map(([dx, dy, r]) => `<circle cx="${dx}" cy="${dy}" r="${r}" fill="#3aa7d8" stroke="#1b5f80" stroke-width="1"/>`)
    .join('');
  return (
    `<g transform="translate(${x} ${y}) rotate(${across})">` +
    `<path d="M-9 -3L-4 3L0 -4L5 3L9 -2" fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` +
    `</g>` +
    `<g transform="translate(${x} ${y})">${drops}</g>`
  );
}

/** Four different end caps, one per side; the ones in use are solid. */
function capArt(used: number, f: Frame, p: Palette, all: boolean): string {
  let s = '';
  for (let d = 0; d < 4; d++) {
    const on = all || (used & bit(d)) !== 0;
    const [ex, ey] = armEnd(f, d);
    const len = 26;
    // Inward from the edge.
    const [ix, iy] = [
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 0],
    ][d];
    const tx = ex + ix * len;
    const ty = ey + iy * len;
    const stub = `M${ex} ${ey}L${tx} ${ty}`;
    const head = [
      // hex nut cap
      `<polygon points="-14,0 -7,-11 7,-11 14,0 7,11 -7,11" fill="${p.dark}" stroke="${INK}" stroke-width="2"/>`,
      // domed cap
      `<path d="M-15 -4H15V2A15 13 0 0 1 -15 2Z" fill="${p.body}" stroke="${INK}" stroke-width="2"/>`,
      // square plug
      `<rect x="-14" y="-9" width="28" height="18" rx="2" fill="${p.dark}" stroke="${INK}" stroke-width="2"/><rect x="-5" y="-4" width="10" height="8" fill="${p.light}"/>`,
      // flat cap with rim
      `<rect x="-16" y="-6" width="32" height="12" rx="5" fill="${p.body}" stroke="${INK}" stroke-width="2"/>`,
    ][d];
    const rot = [180, 270, 0, 90][d];
    s +=
      `<g opacity="${on ? 1 : 0.28}">` +
      drawPipe([stub], p, false) +
      `<g transform="translate(${tx} ${ty}) rotate(${rot})">${head}</g>` +
      `</g>`;
  }
  return s;
}

function valveArt(f: Frame, color: string, flow: boolean): string {
  const cx = f.w / 2;
  const cy = f.h / 2;
  return (
    drawPipe([`M${f.w} ${cy}L${cx} ${cy}`], PAL.copper, flow) +
    couplings(bit(1), f, PAL.copper) +
    `<rect x="${cx - 22}" y="${cy - 17}" width="34" height="34" rx="7" fill="#b9bec2" stroke="${INK}" stroke-width="2.5"/>` +
    `<rect x="${cx - 27}" y="${cy - 12}" width="7" height="24" rx="2" fill="#8e959b" stroke="${INK}" stroke-width="2"/>` +
    `<rect x="${cx - 8}" y="${cy - 34}" width="6" height="18" fill="#8e959b" stroke="${INK}" stroke-width="2"/>` +
    `<g transform="translate(${cx - 5} ${cy - 36})">` +
    `<rect x="-22" y="-6" width="44" height="12" rx="6" fill="${color}" stroke="${INK}" stroke-width="2.5"/>` +
    `<circle r="5" fill="#d9dde0" stroke="${INK}" stroke-width="2"/>` +
    `</g>`
  );
}

function spoutArt(f: Frame, flow: boolean): string {
  const cx = f.w / 2;
  const cy = f.h / 2;
  const path = `M0 ${cy}L${cx - 8} ${cy}Q${cx + 14} ${cy} ${cx + 14} ${cy + 22}`;
  return (
    drawPipe([path], PAL.copper, flow) +
    couplings(bit(3), f, PAL.copper) +
    `<path d="M${cx + 1} ${cy + 20}H${cx + 27}L${cx + 31} ${cy + 32}H${cx - 3}Z" fill="#b9bec2" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>` +
    (flow ? `<path d="M${cx + 6} ${cy + 33}H${cx + 22}L${cx + 20} ${f.h}H${cx + 8}Z" fill="#3aa7d8" opacity=".85"/>` : '')
  );
}

/** Artwork for a piece, drawn into a frame (100x140 on the board and on cards, 100x100 for icons). */
function pieceArt(t: Pick<Tile, 'shape' | 'rot' | 'material' | 'mask' | 'repaired'>, f: Frame, opts: TileOpts & { allCaps?: boolean }): string {
  if (t.shape === 'valve') return valveArt(f, opts.color ?? '#d04030', !!opts.flow);
  if (t.shape === 'spout') return spoutArt(f, !!opts.flow);
  const p = PAL[t.material ?? 'copper'];
  if (t.shape === 'cap') {
    return capArt(t.mask ?? 0, f, p, !!opts.allCaps) + (t.material === 'leaky' ? leakMark(t.mask || bit(2), f, !!t.repaired) : '');
  }
  const mask = shapeMask(t.shape, t.rot);
  let s = drawPipe(pipePaths(mask, f), p, !!opts.flow) + couplings(mask, f, p);
  if (t.shape === 'tee') {
    s += `<rect x="${f.w / 2 - 19}" y="${f.h / 2 - 19}" width="38" height="38" rx="8" fill="${p.body}" stroke="${INK}" stroke-width="2.5"/>`;
    s += `<rect x="${f.w / 2 - 13}" y="${f.h / 2 - 13}" width="10" height="10" rx="2" fill="${p.light}" opacity=".7"/>`;
  }
  if (t.material === 'leaky') s += leakMark(mask, f, !!t.repaired);
  return s;
}

/** A piece on the board: a white card, the same shape as a hand card, with the pipe running to its edges. */
export function tileSVG(t: Pick<Tile, 'shape' | 'rot' | 'material' | 'mask' | 'repaired'>, opts: TileOpts = {}): string {
  const hgt = opts.square ? 100 : 140;
  return (
    `<svg viewBox="0 0 100 ${hgt}" class="tile-svg" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1" y="1" width="98" height="${hgt - 2}" rx="${opts.square ? 5 : 6}" fill="#fbfaf6" stroke="#9a9a92" stroke-width="1.5"/>` +
    `<g clip-path="url(#${opts.square ? 'clip-art' : 'clip-tile'})">${pieceArt(t, { w: 100, h: hgt }, opts)}</g>` +
    `</svg>`
  );
}

export function wrenchInner(): string {
  return (
    `<g transform="rotate(-40 50 50)">` +
    `<g transform="translate(2 3)" opacity=".3"><rect x="44" y="34" width="12" height="48" rx="5"/><circle cx="50" cy="24" r="17"/><circle cx="50" cy="80" r="11"/></g>` +
    `<rect x="44" y="34" width="12" height="48" rx="5" fill="url(#g-steel)" stroke="#263238" stroke-width="2.2"/>` +
    `<line x1="50" y1="42" x2="50" y2="70" stroke="#263238" stroke-width="1.2" opacity=".45"/>` +
    `<path d="M50 80m-11 0a11 11 0 1 0 22 0a11 11 0 1 0 -22 0M50 80m-5 0a5 5 0 1 1 10 0a5 5 0 1 1 -10 0" fill="url(#g-steel)" fill-rule="evenodd" stroke="#263238" stroke-width="2.2"/>` +
    `<path d="M43 8.5V24H57V8.5A17 17 0 1 1 43 8.5Z" fill="url(#g-steel)" stroke="#263238" stroke-width="2.2" stroke-linejoin="round"/>` +
    `</g>`
  );
}

export function wrenchSVG(): string {
  return `<svg viewBox="0 0 100 100" class="tile-svg">${wrenchInner()}</svg>`;
}

// ---------------------------------------------------------------- cards

const FONT = `font-family="Nunito, 'Arial Black', sans-serif" font-weight="900"`;
const TAG: Record<Material | 'spout', { bg: string; ink: string; label: string }> = {
  copper: { bg: '#c8702f', ink: '#fff', label: 'COPPER' },
  lead: { bg: '#6d747a', ink: '#fff', label: 'LEAD' },
  leaky: { bg: '#c0392b', ink: '#fff', label: 'LEAKY' },
  spout: { bg: '#2a7fb0', ink: '#fff', label: 'SPOUT' },
};

/** A hand card: upright, white, with the pipe drawn to its edges and a small material tag. */
export function cardSVG(kind: CardKind | 'spout', minLength = 8): string {
  const shape = cardShape(kind)!;
  const material = kind === 'spout' ? undefined : (cardMaterial(kind) ?? undefined);
  const tag = TAG[material ?? 'spout'];
  const label = kind === 'spout' ? `SPOUT \u00b7 ${minLength}+` : tag.label;
  const tagW = label.length * 6.2 + 10;
  const art = pieceArt({ shape, rot: 0, material, mask: 15 }, { w: 100, h: 140 }, { allCaps: true });
  return (
    `<svg viewBox="0 0 100 140" class="card-svg" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1" y="1" width="98" height="138" rx="7" fill="#fbfaf6" stroke="#2b2b2b" stroke-width="2"/>` +
    `<g clip-path="url(#clip-card)">${art}</g>` +
    `<rect x="5" y="${140 - 19}" width="${tagW}" height="14" rx="7" fill="${tag.bg}" stroke="${INK}" stroke-width="1.2"/>` +
    `<text x="${5 + tagW / 2}" y="${140 - 9}" text-anchor="middle" ${FONT} font-size="9" fill="${tag.ink}" letter-spacing=".4">${label}</text>` +
    `</svg>`
  );
}

/** Back of a card: a plain flat color. */
export function cardBackSVG(): string {
  return (
    `<svg viewBox="0 0 100 140" class="card-svg" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1" y="1" width="98" height="138" rx="7" fill="#1f5e86" stroke="#123a55" stroke-width="2.5"/>` +
    `</svg>`
  );
}

// ---------------------------------------------------------------- mini map

export function miniBoardSVG(board: Board, color: string): string {
  // Cells keep the 5:7 card shape of the main board.
  const cs = 10;
  const ch = 14;
  const b = boardBounds(board);
  // Always show at least a 9x5 area so small pipelines don't look huge.
  const w = Math.max(9, b.maxX - b.minX + 3);
  const hgt = Math.max(5, b.maxY - b.minY + 3);
  const ox = b.minX - 1 - Math.floor((w - (b.maxX - b.minX + 3)) / 2);
  const oy = b.minY - 1 - Math.floor((hgt - (b.maxY - b.minY + 3)) / 2);
  let s = `<svg viewBox="0 0 ${w * cs} ${hgt * ch}" class="mini-board" xmlns="http://www.w3.org/2000/svg">`;
  s += `<rect width="${w * cs}" height="${hgt * ch}" fill="url(#p-bp)"/>`;
  for (const [k, t] of Object.entries(board)) {
    const { x, y } = parseKey(k);
    const cx = (x - ox) * cs + cs / 2;
    const cy = (y - oy) * ch + ch / 2;
    const m = tileMask(t);
    const stroke = isBlocking(t) ? '#ff5a4a' : t.material === 'copper' || !t.material ? '#de8b4f' : '#b4bcc2';
    for (let d = 0; d < 4; d++) {
      if (!(m & bit(d))) continue;
      s += `<line x1="${cx}" y1="${cy}" x2="${cx + DX[d] * 5}" y2="${cy + DY[d] * 7}" stroke="${stroke}" stroke-width="3.4" stroke-linecap="round"/>`;
    }
    if (t.shape === 'valve') s += `<circle cx="${cx}" cy="${cy}" r="3.8" fill="${color}" stroke="#111" stroke-width="1"/>`;
    if (t.shape === 'spout') s += `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#62d4ff" stroke="#0f3a47" stroke-width="1"/>`;
    if (isBlocking(t)) s += `<circle cx="${cx}" cy="${cy}" r="2.4" fill="#ff5a4a"/>`;
  }
  return s + `</svg>`;
}

// ---------------------------------------------------------------- logo & icons

const ico = (body: string, vb = '0 0 24 24') =>
  `<svg viewBox="${vb}" class="ico" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

export const ICON = {
  drop: ico('<path d="M12 2.5C12 2.5 5 10.5 5 15.2A7 7 0 0 0 19 15.2C19 10.5 12 2.5 12 2.5Z" fill="currentColor"/>'),
  cards: ico(
    '<rect x="3" y="5" width="11" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 3.5h8a2 2 0 0 1 2 2V17" fill="none" stroke="currentColor" stroke-width="2"/>',
  ),
  pipe: ico('<path d="M4 6h7a7 7 0 0 1 7 7v7" fill="none" stroke="currentColor" stroke-width="4"/>'),
  crown: ico('<path d="M3 18 2 7l5.5 4L12 4l4.5 7L22 7l-1 11Z" fill="currentColor"/>'),
  bolt: ico('<path d="M12 2 20.7 7v10L12 22 3.3 17V7Z" fill="currentColor"/><circle cx="12" cy="12" r="3.8" fill="#1a1a1a"/>'),
  plug: ico(
    '<path d="M7 3v5M17 3v5M5 8h14v3a7 7 0 0 1-14 0Z M12 18v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 3l18 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  ),
  sound: ico(
    '<path d="M4 9h4l5-4v14l-5-4H4Z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  ),
  mute: ico(
    '<path d="M4 9h4l5-4v14l-5-4H4Z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  ),
  help: ico(
    '<circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.2 9.3a3 3 0 1 1 4.3 2.7c-1 .5-1.5 1.1-1.5 2.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.3" fill="currentColor"/>',
  ),
  door: ico(
    '<path d="M14 3H6v18h8M10 12h11M17 8l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
  copy: ico(
    '<rect x="8" y="8" width="12" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 5V4a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h1" fill="none" stroke="currentColor" stroke-width="2"/>',
  ),
  wrench: ico(
    '<path d="M14.5 3.5a5 5 0 0 0-4.8 6.4L3.5 16a2.1 2.1 0 0 0 3 3l6.1-6.2a5 5 0 0 0 6.4-4.8l-3 3-2.6-.6-.6-2.6Z" fill="currentColor"/>',
  ),
  eye: ico(
    '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  ),
  power: ico(
    '<path d="M12 3v8M6.3 6.8a8 8 0 1 0 11.4 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  ),
  rotate: ico(
    '<path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
};
