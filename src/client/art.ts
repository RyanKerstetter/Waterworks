// Original vector art for Spillway: copper pipes with brass flanges on blueprint paper.
// Every piece is drawn in a 100x100 frame at rotation 0, then rotated as a group.

import type { Board, CardKind, Shape, Tile } from '../shared/types';
import {
  bit,
  boardBounds,
  CARD_INFO,
  cardShape,
  type CardRole,
  DX,
  DY,
  isBlocking,
  isLeakCard,
  parseKey,
  shapeMask,
  tileMask,
} from '../shared/rules';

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
  <pattern id="p-bp" width="10" height="10" patternUnits="userSpaceOnUse">
    <rect width="10" height="10" fill="#1b4b74"/>
    <path d="M10 0H0V10" fill="none" stroke="#8cc4ee" stroke-opacity=".22" stroke-width=".6"/>
  </pattern>
  <pattern id="p-hazard" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="10" height="10" fill="#f2c230"/><rect width="5" height="10" fill="#222"/>
  </pattern>
  <clipPath id="clip-art"><rect width="100" height="100" rx="5"/></clipPath>
</defs>
</svg>`;

export function installDefs() {
  document.body.insertAdjacentHTML('afterbegin', DEFS_SVG);
}

interface Palette {
  shadow: string;
  outline: string;
  body: string;
  light: string;
  hi: string;
}

const COPPER: Palette = { shadow: 'rgba(0,0,0,.3)', outline: '#4a230e', body: '#b4622b', light: '#df8a4d', hi: '#ffd3a3' };
const RUST: Palette = { shadow: 'rgba(0,0,0,.3)', outline: '#36190b', body: '#7a4426', light: '#9b6340', hi: '#c99a72' };

function pathsFor(shape: Shape): string[] {
  switch (shape) {
    case 'straight':
      return ['M50 0V100'];
    case 'elbow':
      return ['M50 0A50 50 0 0 0 100 50'];
    case 'tee':
      return ['M50 0V100', 'M50 50H100'];
    case 'cross':
      return ['M50 0V100', 'M0 50H100'];
    case 'valve':
      return ['M14 50H100'];
    case 'spout':
      return ['M50 0V42'];
  }
}

const openDirs = (shape: Shape) => [0, 1, 2, 3].filter((d) => shapeMask(shape, 0) & bit(d));

/** Layered strokes give a rounded-tube look that also works on curves. */
function pipeBody(paths: string[], pal: Palette, flow: boolean): string {
  const layer = (stroke: string, w: number, extra = '') =>
    paths.map((d) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" ${extra}/>`).join('');
  return (
    `<g transform="translate(1.5 2.5)">${layer(pal.shadow, 34)}</g>` +
    layer(pal.outline, 32) +
    layer(pal.body, 27) +
    layer(pal.light, 13) +
    layer(pal.hi, 4, 'opacity=".75"') +
    (flow ? layer('#62d4ff', 8, 'class="flow" stroke-dasharray="9 9" stroke-linecap="round" opacity=".95"') : '')
  );
}

function collars(shape: Shape): string {
  return openDirs(shape)
    .map(
      (d) =>
        `<g transform="rotate(${d * 90} 50 50)">` +
        `<rect x="29" y="-1" width="42" height="10" rx="2" fill="url(#g-brass)" stroke="#3b2a10" stroke-width="1.6"/>` +
        `<circle cx="34.5" cy="4" r="1.7" fill="#3b2a10"/><circle cx="65.5" cy="4" r="1.7" fill="#3b2a10"/></g>`,
    )
    .join('');
}

function hub(): string {
  const bolts = [45, 135, 225, 315]
    .map((a) => {
      const r = (a * Math.PI) / 180;
      return `<circle cx="${(50 + Math.cos(r) * 12.5).toFixed(1)}" cy="${(50 + Math.sin(r) * 12.5).toFixed(1)}" r="2" fill="#3b2a10"/>`;
    })
    .join('');
  return `<circle cx="50" cy="50" r="19.5" fill="url(#g-brass-r)" stroke="#3b2a10" stroke-width="2"/>${bolts}`;
}

/** Where a leak or clamp sits on each shape, and the angle across the pipe there. */
const DAMAGE: Partial<Record<Shape, { x: number; y: number; a: number }>> = {
  straight: { x: 50, y: 52, a: 0 },
  elbow: { x: 64.6, y: 35.4, a: 135 },
  tee: { x: 50, y: 22, a: 0 },
  cross: { x: 50, y: 22, a: 0 },
};

function leak(shape: Shape): string {
  const p = DAMAGE[shape] ?? DAMAGE.straight!;
  const drops: [number, number, number, number, number][] = [
    [-13, 0, -24, -10, 0],
    [13, 0, 25, -8, -0.35],
    [-12, 3, -22, 13, -0.7],
    [12, 3, 26, 11, -0.2],
    [-9, -3, -16, -22, -0.5],
    [9, -3, 18, -20, -0.85],
  ];
  const spray = drops
    .map(
      ([cx, cy, dx, dy, delay]) =>
        `<circle cx="${cx}" cy="${cy}" r="2.9" fill="#9be6ff" class="spray" style="--dx:${dx}px;--dy:${dy}px;animation-delay:${delay}s"/>`,
    )
    .join('');
  return (
    `<g transform="translate(${p.x} ${p.y}) rotate(${p.a})">` +
    `<ellipse rx="26" ry="11" fill="#62d4ff" opacity=".2"/>` +
    `<path d="M-14 -4L-7 2L-2 -5L4 2L9 -3L14 1" fill="none" stroke="#1a0802" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="M-14 -4L-7 2L-2 -5L4 2L9 -3L14 1" fill="none" stroke="#62d4ff" stroke-width="1" stroke-linejoin="round" opacity=".8"/>` +
    spray +
    `</g>`
  );
}

function clamp(shape: Shape): string {
  const p = DAMAGE[shape] ?? DAMAGE.straight!;
  return (
    `<g transform="translate(${p.x} ${p.y}) rotate(${p.a})">` +
    `<rect x="-21" y="-7" width="42" height="14" rx="3" fill="url(#g-steel)" stroke="#263238" stroke-width="2"/>` +
    `<line x1="-21" y1="0" x2="21" y2="0" stroke="#263238" stroke-width=".8" opacity=".5"/>` +
    `<circle cx="-15.5" cy="0" r="2.4" fill="#263238"/><circle cx="15.5" cy="0" r="2.4" fill="#263238"/>` +
    `</g>`
  );
}

/** Spigot: a pipe piece capped on the left, sending water out to the right. */
function valveInner(color: string, flow: boolean): string {
  return (
    pipeBody(['M22 50H100'], COPPER, flow) +
    collars('valve') +
    `<rect x="12" y="31" width="14" height="38" rx="4" fill="url(#g-brass)" stroke="#3b2a10" stroke-width="2"/>` +
    `<rect x="44" y="40" width="10" height="20" rx="2" fill="url(#g-brass)" stroke="#3b2a10" stroke-width="1.6"/>` +
    `<rect x="46" y="18" width="6" height="24" fill="#3b2a10"/>` +
    `<rect x="30" y="12" width="38" height="11" rx="5.5" fill="${color}" stroke="#1a1410" stroke-width="2"/>`
  );
}

/** Spout: water comes in from the left and pours out of the nozzle on the right. */
function spoutInner(flow: boolean): string {
  const pour = flow
    ? `<g class="pour">` +
      `<path d="M78 56Q82 98 90 56Z" fill="url(#g-water)" opacity=".85"/>` +
      `<circle cx="83" cy="76" r="2.6" fill="#bff0ff" class="pd"/>` +
      `<circle cx="86" cy="68" r="2" fill="#bff0ff" class="pd" style="animation-delay:-.4s"/>` +
      `</g>`
    : '';
  return (
    pipeBody(['M0 50H62'], COPPER, flow) +
    `<g transform="rotate(270 50 50)">${collars('spout')}</g>` +
    `<path d="M58 36H70Q90 36 92 56H76Q75 64 66 64H58Z" fill="url(#g-brass)" stroke="#3b2a10" stroke-width="2" stroke-linejoin="round"/>` +
    `<ellipse cx="84" cy="56" rx="8" ry="2.6" fill="#132029"/>` +
    pour
  );
}

export interface TileOpts {
  leaky?: boolean;
  repaired?: boolean;
  color?: string;
  flow?: boolean;
}

/** Contents of one piece at rotation 0. */
export function tileInner(shape: Shape, opts: TileOpts = {}): string {
  if (shape === 'valve') return valveInner(opts.color ?? '#d04030', !!opts.flow);
  if (shape === 'spout') return spoutInner(!!opts.flow);
  let s = pipeBody(pathsFor(shape), opts.leaky ? RUST : COPPER, !!opts.flow);
  if (shape === 'tee' || shape === 'cross') s += hub();
  s += collars(shape);
  if (opts.leaky) s += opts.repaired ? clamp(shape) : leak(shape);
  return s;
}

export function tileSVG(t: Pick<Tile, 'shape' | 'rot' | 'leaky' | 'repaired'>, opts: TileOpts = {}): string {
  return (
    `<svg viewBox="0 0 100 100" class="tile-svg" xmlns="http://www.w3.org/2000/svg">` +
    `<g transform="rotate(${t.shape === 'valve' || t.shape === 'spout' ? 0 : (t.rot % 4) * 90} 50 50)">${tileInner(t.shape, { ...opts, leaky: t.leaky, repaired: t.repaired })}</g>` +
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

const CARD_THEME: Record<CardRole, { frame: string; paper: string; band: string; ink: string; bandInk: string; label: string }> = {
  build: { frame: '#6e3815', paper: '#f5e8cb', band: '#b5652e', ink: '#4a2a12', bandInk: '#fff4e0', label: 'PIPE' },
  sabotage: { frame: '#861f17', paper: '#f6e4d2', band: 'url(#p-hazard)', ink: '#6a1a12', bandInk: '#f2c230', label: 'LEAK' },
  finish: { frame: '#6e3815', paper: '#f5e8cb', band: '#b5652e', ink: '#4a2a12', bandInk: '#fff4e0', label: 'FINISH' },
};

const FONT = `font-family="Bungee, Impact, 'Arial Black', sans-serif"`;

export function cardSVG(kind: CardKind | 'spout', minLength = 8): string {
  const info = CARD_INFO[kind];
  const th = CARD_THEME[info.role];
  const shape = cardShape(kind);
  const art = tileInner(shape!, { leaky: isLeakCard(kind), flow: kind === 'spout' });
  const titleBox = info.role === 'sabotage' ? `<rect x="23" y="8.5" width="54" height="13" rx="3" fill="#1d1d1d"/>` : '';
  const foot = kind === 'spout' ? `MAIN LINE ${minLength}+` : th.label;
  const rivets = [
    [9.5, 30],
    [90.5, 30],
    [9.5, 129],
    [90.5, 129],
  ]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.7" fill="${th.frame}" opacity=".55"/>`)
    .join('');
  return (
    `<svg viewBox="0 0 100 140" class="card-svg" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1" y="1" width="98" height="138" rx="9" fill="${th.frame}"/>` +
    `<rect x="4.5" y="4.5" width="91" height="131" rx="6.5" fill="${th.paper}"/>` +
    `<path d="M4.5 25V11A6.5 6.5 0 0 1 11 4.5H89A6.5 6.5 0 0 1 95.5 11V25Z" fill="${th.band}"/>` +
    titleBox +
    `<text x="50" y="18.8" text-anchor="middle" ${FONT} font-size="10" fill="${th.bandInk}" letter-spacing=".5">${info.short}</text>` +
    `<g transform="translate(13 29) scale(.74)">` +
    `<rect width="100" height="100" rx="5" fill="url(#p-bp)"/>` +
    `<g clip-path="url(#clip-art)">${art}</g>` +
    `<rect width="100" height="100" rx="5" fill="none" stroke="${th.frame}" stroke-width="2.5"/>` +
    `</g>` +
    `<text x="50" y="121.5" text-anchor="middle" ${FONT} font-size="8.5" fill="${th.ink}" letter-spacing=".8">${foot}</text>` +
    rivets +
    `</svg>`
  );
}

export function cardBackSVG(): string {
  const loop = 'M22 30H62A16 16 0 0 1 78 46V60A12 12 0 0 1 66 72H34A12 12 0 0 0 22 84V96A16 16 0 0 0 38 112H78';
  return (
    `<svg viewBox="0 0 100 140" class="card-svg" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1" y="1" width="98" height="138" rx="9" fill="#0f2233" stroke="#c9a24a" stroke-width="2.5"/>` +
    `<rect x="7" y="7" width="86" height="126" rx="6" fill="url(#p-bp)" stroke="#c9a24a" stroke-opacity=".55"/>` +
    `<g transform="scale(.5) translate(50 0)" opacity=".9">${pipeBody([loop], COPPER, false)}</g>` +
    `<g transform="translate(50 70)">` +
    `<circle r="20" fill="#0f2233" stroke="#c9a24a" stroke-width="2.5"/>` +
    `<path d="M0 -13C0 -13 -9 -2 -9 4.5A9 9 0 0 0 9 4.5C9 -2 0 -13 0 -13Z" fill="url(#g-water)" stroke="#0f3a47" stroke-width="1.2"/>` +
    `</g>` +
    `<text x="50" y="124" text-anchor="middle" ${FONT} font-size="9.5" fill="#e7c76a" letter-spacing="1">SPILLWAY</text>` +
    `</svg>`
  );
}

// ---------------------------------------------------------------- mini map

export function miniBoardSVG(board: Board, color: string): string {
  const cs = 10;
  const b = boardBounds(board);
  // Always show at least a 9x5 area so small pipelines don't look huge.
  const w = Math.max(9, b.maxX - b.minX + 3);
  const hgt = Math.max(5, b.maxY - b.minY + 3);
  const ox = b.minX - 1 - Math.floor((w - (b.maxX - b.minX + 3)) / 2);
  const oy = b.minY - 1 - Math.floor((hgt - (b.maxY - b.minY + 3)) / 2);
  let s = `<svg viewBox="0 0 ${w * cs} ${hgt * cs}" class="mini-board" xmlns="http://www.w3.org/2000/svg">`;
  s += `<rect width="${w * cs}" height="${hgt * cs}" fill="url(#p-bp)"/>`;
  for (const [k, t] of Object.entries(board)) {
    const { x, y } = parseKey(k);
    const cx = (x - ox) * cs + cs / 2;
    const cy = (y - oy) * cs + cs / 2;
    const m = tileMask(t);
    const stroke = isBlocking(t) ? '#ff5a4a' : t.leaky ? '#c9a27a' : '#de8b4f';
    for (let d = 0; d < 4; d++) {
      if (!(m & bit(d))) continue;
      s += `<line x1="${cx}" y1="${cy}" x2="${cx + DX[d] * 5}" y2="${cy + DY[d] * 5}" stroke="${stroke}" stroke-width="3.4" stroke-linecap="round"/>`;
    }
    if (t.shape === 'valve') s += `<circle cx="${cx}" cy="${cy}" r="3.8" fill="${color}" stroke="#111" stroke-width="1"/>`;
    if (t.shape === 'spout') s += `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#62d4ff" stroke="#0f3a47" stroke-width="1"/>`;
    if (isBlocking(t)) s += `<circle cx="${cx}" cy="${cy}" r="2.4" fill="#ff5a4a"/>`;
  }
  return s + `</svg>`;
}

// ---------------------------------------------------------------- logo & icons

export function logoSVG(size = 64): string {
  return (
    `<svg viewBox="0 0 100 100" width="${size}" height="${size}" class="logo-mark" xmlns="http://www.w3.org/2000/svg">` +
    `<g transform="translate(-8 10) scale(.9)">${pipeBody(['M10 18H48A20 20 0 0 1 68 38V52'], COPPER, false)}</g>` +
    `<rect x="40" y="48" width="38" height="9" rx="2" fill="url(#g-brass)" stroke="#3b2a10" stroke-width="1.6" transform="translate(-6 0)"/>` +
    `<path d="M53 62C53 62 40 77 40 86A13 13 0 0 0 66 86C66 77 53 62 53 62Z" fill="url(#g-water)" stroke="#0f3a47" stroke-width="2"/>` +
    `<ellipse cx="48" cy="83" rx="3" ry="5" fill="#fff" opacity=".6"/>` +
    `</svg>`
  );
}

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
