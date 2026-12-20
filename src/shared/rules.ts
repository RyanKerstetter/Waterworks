// Board geometry and placement rules for Spillway. Pure functions, used by the
// server (authoritative) and by the client (highlighting legal spots).
// Boards are unbounded: a sparse map from "x,y" to tile, with the valve at 0,0.

import type { Board, CardKind, PlayKind, Shape, Tile } from './types';

export const HAND_START = 4;
export const HAND_MAX = 7;
export const WRENCHES = 2;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const LENGTH_OPTIONS = [6, 8, 10, 12];
export const DEFAULT_LENGTH = 8;
export const SPOUT_ID = 'SPOUT';
export const VALVE_KEY = '0,0';
/** Spout's single opening faces west (water enters from the left). */
export const SPOUT_ROT = 3;

// Directions: 0 = north, 1 = east, 2 = south, 3 = west.
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const opp = (d: number) => (d + 2) % 4;
export const bit = (d: number) => 1 << d;

export const key = (x: number, y: number) => `${x},${y}`;
export function parseKey(k: string): { x: number; y: number } {
  const i = k.indexOf(',');
  return { x: Number(k.slice(0, i)), y: Number(k.slice(i + 1)) };
}
const neighbor = (k: string, d: number) => {
  const { x, y } = parseKey(k);
  return key(x + DX[d], y + DY[d]);
};

/** Openings of each shape at rotation 0, as N/E/S/W bit flags. */
const BASE_MASK: Record<Shape, number> = {
  straight: 0b0101,
  elbow: 0b0011,
  tee: 0b0111,
  cross: 0b1111,
  valve: 0b0010,
  spout: 0b0001,
};

export function rotMask(mask: number, rot: number): number {
  let m = mask & 15;
  const r = ((rot % 4) + 4) % 4;
  for (let i = 0; i < r; i++) m = ((m << 1) | (m >> 3)) & 15;
  return m;
}

export const shapeMask = (shape: Shape, rot: number) => rotMask(BASE_MASK[shape], rot);
export const tileMask = (t: Tile) => shapeMask(t.shape, t.rot);
export const isBlocking = (t: Tile | null | undefined): boolean => !!t && !!t.leaky && !t.repaired;
/** A rival's ordinary pipe that a leak can be bolted on top of. */
export const isCoverable = (t: Tile | null | undefined): boolean =>
  !!t && t.shape !== 'valve' && t.shape !== 'spout' && !t.leaky;

export function uniqueRotations(shape: Shape): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (let r = 0; r < 4; r++) {
    const m = shapeMask(shape, r);
    if (!seen.has(m)) {
      seen.add(m);
      out.push(r);
    }
  }
  return out;
}

export function newBoard(): Board {
  return { [VALVE_KEY]: { shape: 'valve', rot: 0 } };
}

/**
 * A piece fits if every side touching another piece lines up (open-to-open or
 * closed-to-closed) and it joins at least one open end. Open ends of an unrepaired
 * leak are blocked. With `cover`, the piece replaces an existing ordinary pipe.
 */
export function canPlaceShape(board: Board, k: string, shape: Shape, rot: number, cover = false): boolean {
  const here = board[k];
  if (cover ? !isCoverable(here) : here) return false;
  const m = shapeMask(shape, rot);
  let connects = 0;
  for (let d = 0; d < 4; d++) {
    const n = board[neighbor(k, d)];
    if (!n) continue;
    const open = (m & bit(d)) !== 0;
    const theirs = (tileMask(n) & bit(opp(d))) !== 0;
    if (open !== theirs) return false;
    if (open) {
      if (isBlocking(n)) return false;
      connects++;
    }
  }
  return connects > 0;
}

/** Keys of the pieces joined to the piece at k. */
export function links(board: Board, k: string): string[] {
  const t = board[k];
  if (!t) return [];
  const m = tileMask(t);
  const out: string[] = [];
  for (let d = 0; d < 4; d++) {
    if (!(m & bit(d))) continue;
    const nk = neighbor(k, d);
    const n = board[nk];
    if (n && tileMask(n) & bit(opp(d))) out.push(nk);
  }
  return out;
}

/** Pipes from the valve to each piece along the shortest route (valve = 0). */
function distances(board: Board, skip?: string): Map<string, number> {
  const dist = new Map<string, number>([[VALVE_KEY, 0]]);
  const queue = [VALVE_KEY];
  for (let qi = 0; qi < queue.length; qi++) {
    const k = queue[qi];
    for (const n of links(board, k)) {
      if (n !== skip && !dist.has(n)) {
        dist.set(n, dist.get(k)! + 1);
        queue.push(n);
      }
    }
  }
  return dist;
}

export interface BoardStats {
  dist: Map<string, number>;
  laid: number;
  leaks: number;
  /** Longest main line that could be capped right now. */
  reach: number;
  finished: boolean;
  mainLine: number;
}

export function analyze(board: Board): BoardStats {
  const dist = distances(board);
  let laid = 0;
  let leaks = 0;
  let reach = 0;
  let finished = false;
  let mainLine = 0;
  for (const [k, t] of Object.entries(board)) {
    if (t.shape === 'spout') {
      finished = true;
      mainLine = Math.max(0, (dist.get(k) ?? 1) - 1);
      continue;
    }
    if (t.shape !== 'valve') laid++;
    if (isBlocking(t)) {
      leaks++;
      continue;
    }
    const m = tileMask(t);
    for (let d = 0; d < 4; d++) {
      if (m & bit(d) && !board[neighbor(k, d)]) reach = Math.max(reach, dist.get(k) ?? 0);
    }
  }
  return { dist, laid, leaks, reach, finished, mainLine };
}

/** Empty cells in front of a usable open end. */
export function socketCells(board: Board): Set<string> {
  const out = new Set<string>();
  for (const [k, t] of Object.entries(board)) {
    if (isBlocking(t) || t.shape === 'spout') continue;
    const m = tileMask(t);
    for (let d = 0; d < 4; d++) {
      const nk = neighbor(k, d);
      if (m & bit(d) && !board[nk]) out.add(nk);
    }
  }
  return out;
}

export function boardBounds(board: Board) {
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  for (const k of Object.keys(board)) {
    const { x, y } = parseKey(k);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

// ---------------------------------------------------------------- cards

export const isLeakCard = (k: PlayKind): boolean => k.startsWith('leaky_');
export const isPipeCard = (k: PlayKind): boolean =>
  k === 'straight' || k === 'elbow' || k === 'tee' || k === 'cross';

export function cardShape(kind: PlayKind): Shape | null {
  switch (kind) {
    case 'straight':
    case 'leaky_straight':
      return 'straight';
    case 'elbow':
    case 'leaky_elbow':
      return 'elbow';
    case 'tee':
    case 'leaky_tee':
      return 'tee';
    case 'cross':
      return 'cross';
    case 'spout':
      return 'spout';
    default:
      return null;
  }
}

export type CardRole = 'build' | 'sabotage' | 'finish';

export const CARD_INFO: Record<CardKind | 'spout', { name: string; short: string; role: CardRole; desc: string }> = {
  straight: { name: 'Straight', short: 'STRAIGHT', role: 'build', desc: 'Extends your pipeline.' },
  elbow: { name: 'Elbow', short: 'ELBOW', role: 'build', desc: 'Turns your pipeline 90 degrees.' },
  tee: { name: 'T', short: 'T', role: 'build', desc: 'Splits your pipeline three ways.' },
  cross: { name: 'Cross', short: 'CROSS', role: 'build', desc: 'Opens all four sides.' },
  leaky_straight: {
    name: 'Leaky Straight',
    short: 'LEAKY',
    role: 'sabotage',
    desc: "Place on the end of an opponent's pipeline or on top of one of their pipes.",
  },
  leaky_elbow: {
    name: 'Leaky Elbow',
    short: 'LEAKY',
    role: 'sabotage',
    desc: "Place on the end of an opponent's pipeline or on top of one of their pipes.",
  },
  leaky_tee: {
    name: 'Leaky T',
    short: 'LEAKY',
    role: 'sabotage',
    desc: "Place on the end of an opponent's pipeline or on top of one of their pipes.",
  },
  spout: {
    name: 'Spout',
    short: 'SPOUT',
    role: 'finish',
    desc: 'Finishes your pipeline. Needs no leaks and a long enough main line.',
  },
};

/** Cards per deck "set". Larger games shuffle in extra sets. */
export const DECK_SET: Record<CardKind, number> = {
  straight: 14,
  elbow: 16,
  tee: 8,
  cross: 3,
  leaky_straight: 4,
  leaky_elbow: 4,
  leaky_tee: 2,
};

export const deckSets = (players: number) => (players <= 2 ? 1 : players <= 4 ? 2 : 3);

export interface TargetOpts {
  /** The board belongs to the player who is placing. */
  own: boolean;
  minLength: number;
  /** The board's owner has finished or left; nothing can be played there. */
  closed?: boolean;
}

/**
 * Legal cells for a piece on one board, mapped to the rotations that fit there.
 * Pipes, wrenches and the spout go on your own board; leaks go on opponents'.
 */
export function findTargets(kind: PlayKind, board: Board, opts: TargetOpts): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (opts.closed) return out;

  if (kind === 'wrench') {
    if (!opts.own) return out;
    for (const [k, t] of Object.entries(board)) if (isBlocking(t)) out.set(k, [t.rot]);
    return out;
  }

  if (kind === 'spout') {
    if (!opts.own) return out;
    const st = analyze(board);
    if (st.leaks > 0 || st.finished) return out;
    for (const k of socketCells(board)) {
      const { x, y } = parseKey(k);
      // The spout only takes water coming in from the left.
      const rots = [SPOUT_ROT].filter(
        (r) => canPlaceShape(board, k, 'spout', r) && (st.dist.get(key(x + DX[r], y + DY[r])) ?? -1) >= opts.minLength,
      );
      if (rots.length) out.set(k, rots);
    }
    return out;
  }

  const shape = cardShape(kind);
  if (!shape) return out;
  const leak = isLeakCard(kind);
  if (leak === opts.own) return out; // leaks only on opponents, pipes only on your own line
  for (const k of socketCells(board)) {
    const rots = uniqueRotations(shape).filter((r) => canPlaceShape(board, k, shape, r));
    if (rots.length) out.set(k, rots);
  }
  if (leak) {
    for (const [k, t] of Object.entries(board)) {
      if (!isCoverable(t)) continue;
      const rots = uniqueRotations(shape).filter((r) => canPlaceShape(board, k, shape, r, true));
      if (rots.length) out.set(k, rots);
    }
  }
  return out;
}

/** Pieces that come off if the piece at k is unscrewed (it plus anything cut off from the valve). */
export function unscrewSet(board: Board, k: string): string[] {
  const t = board[k];
  if (!t || t.shape === 'valve' || t.shape === 'spout') return [];
  const reach = distances(board, k);
  return Object.keys(board).filter((x) => x === k || !reach.has(x));
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
