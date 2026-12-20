// Board geometry and placement rules for Spillway, following the classic leaky-pipe rules.
// Pure functions, used by the server (authoritative) and by the client (highlighting legal spots).
// Boards are unbounded: a sparse map from "x,y" to tile, with the spigot (valve) at 0,0.

import type { Board, CardKind, Material, PipeShape, PlayKind, Shape, Tile } from './types';

/** Cards dealt at the start. */
export const HAND_START = 5;
/** At the start of your turn you draw up to this many; after playing one you are back to 5. */
export const HAND_TURN = 6;
export const WRENCHES = 2;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
/** Pipeline length setting: 0 means the standard length for the number of players. */
export const LENGTH_OPTIONS = [0, 8, 10, 12, 15];
export const DEFAULT_LENGTH = 0;
export const SPOUT_ID = 'SPOUT';
export const VALVE_KEY = '0,0';

/** Pipe cards needed between spigot and spout (caps don't count): 2p 15, 3p 12, 4p 10, 5p+ 8. */
export function standardLength(players: number): number {
  return players <= 2 ? 15 : players === 3 ? 12 : players === 4 ? 10 : 8;
}
export const effectiveLength = (setting: number, players: number) => setting || standardLength(players);
export const lengthLabel = (n: number) => (n ? String(n) : 'Standard');

// Directions: 0 = north, 1 = east, 2 = south, 3 = west.
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const opp = (d: number) => (d + 2) % 4;
export const bit = (d: number) => 1 << d;
const N = 1;
const E = 2;
const S = 4;
const W = 8;

export const key = (x: number, y: number) => `${x},${y}`;
export function parseKey(k: string): { x: number; y: number } {
  const i = k.indexOf(',');
  return { x: Number(k.slice(0, i)), y: Number(k.slice(i + 1)) };
}
export const neighbor = (k: string, d: number) => {
  const { x, y } = parseKey(k);
  return key(x + DX[d], y + DY[d]);
};

/** Openings of each shape when upright (rot 0). Caps take theirs from where they are placed. */
const BASE_MASK: Record<Shape, number> = {
  straight_h: E | W,
  straight_v: N | S,
  elbow_a: N | E, // └  (turned end for end: ┐)
  elbow_b: N | W, // ┘  (turned end for end: ┌)
  tee: E | S | W, // ┬  (turned end for end: ┴)
  cap: 0,
  valve: E, // water leaves the spigot to the right
  spout: W, // the spout takes water from the left and pours down
};

/** Cards stay upright: they can only be turned end for end. */
export const ROTATIONS: Record<Shape, number[]> = {
  straight_h: [0],
  straight_v: [0],
  elbow_a: [0, 2],
  elbow_b: [0, 2],
  tee: [0, 2],
  cap: [0],
  valve: [0],
  spout: [0],
};

export function rotMask(mask: number, rot: number): number {
  let m = mask & 15;
  const r = ((rot % 4) + 4) % 4;
  for (let i = 0; i < r; i++) m = ((m << 1) | (m >> 3)) & 15;
  return m;
}

export const shapeMask = (shape: Shape, rot: number) => rotMask(BASE_MASK[shape], rot);
export const tileMask = (t: Tile) => (t.shape === 'cap' ? (t.mask ?? 0) : shapeMask(t.shape, t.rot));
/** An unrepaired leaky pipe or cap. */
export const isBlocking = (t: Tile | null | undefined): boolean => !!t && t.material === 'leaky' && !t.repaired;

export function newBoard(): Board {
  return { [VALVE_KEY]: { shape: 'valve', rot: 0 } };
}

/** Sides of an empty cell that a cap there would close off: open ends pointing into it. */
export function capSides(board: Board, k: string): number {
  let m = 0;
  for (let d = 0; d < 4; d++) {
    const n = board[neighbor(k, d)];
    if (n && n.shape !== 'cap' && n.shape !== 'spout' && tileMask(n) & bit(opp(d))) m |= bit(d);
  }
  return m;
}

/**
 * A piece fits if every side touching another piece lines up (open-to-open or
 * closed-to-closed) and it joins at least one open end.
 */
export function canPlaceShape(board: Board, k: string, shape: Shape, rot: number, mask?: number): boolean {
  const m = shape === 'cap' ? (mask ?? capSides(board, k)) : shapeMask(shape, rot);
  let connects = 0;
  for (let d = 0; d < 4; d++) {
    const n = board[neighbor(k, d)];
    if (!n) continue;
    const open = (m & bit(d)) !== 0;
    const theirs = (tileMask(n) & bit(opp(d))) !== 0;
    if (open !== theirs) return false;
    if (open) connects++;
  }
  return connects > 0;
}

/** Keys of the pieces joined to the piece at k. Water never passes through a cap. */
export function links(board: Board, k: string): string[] {
  const t = board[k];
  if (!t || t.shape === 'cap') return [];
  const m = tileMask(t);
  const out: string[] = [];
  for (let d = 0; d < 4; d++) {
    if (!(m & bit(d))) continue;
    const nk = neighbor(k, d);
    const n = board[nk];
    if (n && n.shape !== 'cap' && tileMask(n) & bit(opp(d))) out.push(nk);
  }
  return out;
}

/** Pipe cards from the spigot to each piece along the shortest route (spigot = 0). */
function distances(board: Board): Map<string, number> {
  const dist = new Map<string, number>([[VALVE_KEY, 0]]);
  const queue = [VALVE_KEY];
  for (let qi = 0; qi < queue.length; qi++) {
    const k = queue[qi];
    for (const n of links(board, k)) {
      if (!dist.has(n)) {
        dist.set(n, dist.get(k)! + 1);
        queue.push(n);
      }
    }
  }
  return dist;
}

/** Empty cells in front of open ends. Open ends of an unrepaired leak count only with `withLeaks`. */
export function socketCells(board: Board, withLeaks = false): Set<string> {
  const out = new Set<string>();
  for (const [k, t] of Object.entries(board)) {
    if (t.shape === 'spout' || t.shape === 'cap' || (!withLeaks && isBlocking(t))) continue;
    const m = tileMask(t);
    for (let d = 0; d < 4; d++) {
      const nk = neighbor(k, d);
      if (m & bit(d) && !board[nk]) out.add(nk);
    }
  }
  return out;
}

/** The piece has an open end: it is a "last card" of the pipeline. */
export function hasOpenEnd(board: Board, k: string): boolean {
  const t = board[k];
  if (!t || t.shape === 'cap' || t.shape === 'spout') return false;
  const m = tileMask(t);
  for (let d = 0; d < 4; d++) if (m & bit(d) && !board[neighbor(k, d)]) return true;
  return false;
}

const BUILD: [Shape, number][] = [
  ['straight_h', 0],
  ['straight_v', 0],
  ['elbow_a', 0],
  ['elbow_a', 2],
  ['elbow_b', 0],
  ['elbow_b', 2],
  ['tee', 0],
  ['tee', 2],
];

/**
 * No card may completely block a pipeline: some open end (past a leak counts, since the
 * leak can be repaired) must still have room for another pipe.
 */
export function canExtend(board: Board): boolean {
  for (const k of socketCells(board, true)) {
    for (const [shape, rot] of BUILD) if (canPlaceShape(board, k, shape, rot)) return true;
  }
  return false;
}

export interface BoardStats {
  dist: Map<string, number>;
  laid: number;
  leaks: number;
  /** Longest route to an open end. */
  reach: number;
  /** Open ends (including past a leak). */
  openEnds: number;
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
    if (t.shape !== 'valve' && t.shape !== 'cap') laid++;
    if (isBlocking(t)) leaks++;
    if (hasOpenEnd(board, k) && !isBlocking(t)) reach = Math.max(reach, dist.get(k) ?? 0);
  }
  return { dist, laid, leaks, reach, openEnds: socketCells(board, true).size, finished, mainLine };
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

export const MATERIALS: Material[] = ['copper', 'lead', 'leaky'];
export const PIPE_SHAPES: PipeShape[] = ['straight_h', 'straight_v', 'elbow_a', 'elbow_b', 'tee', 'cap'];

export const isLeakCard = (k: PlayKind): boolean => k.startsWith('leaky_');
/** A "good" card: copper or lead. */
export const isPipeCard = (k: PlayKind): boolean => k.startsWith('copper_') || k.startsWith('lead_');

export function cardShape(kind: PlayKind): Shape | null {
  if (kind === 'spout') return 'spout';
  if (kind === 'wrench') return null;
  return kind.slice(kind.indexOf('_') + 1) as PipeShape;
}
export function cardMaterial(kind: PlayKind): Material | null {
  if (kind === 'spout' || kind === 'wrench') return null;
  return kind.slice(0, kind.indexOf('_')) as Material;
}

export type CardRole = 'build' | 'sabotage' | 'finish';

const SHAPE_NAME: Record<PipeShape, string> = {
  straight_h: 'Straight (across)',
  straight_v: 'Straight (up and down)',
  elbow_a: 'Elbow',
  elbow_b: 'Elbow',
  tee: 'T',
  cap: 'Cap',
};
const SHAPE_DESC: Record<PipeShape, string> = {
  straight_h: 'Always lies across.',
  straight_v: 'Always stands up and down.',
  elbow_a: 'Bends one way. Can be turned end for end.',
  elbow_b: 'Bends the other way. Can be turned end for end.',
  tee: 'Splits the line. Always upright, but can be turned upside down. One end must be capped.',
  cap: "Closes off every open end pointing into its square. Doesn't count toward the length.",
};
const MATERIAL_DESC: Record<Material, string> = {
  copper: 'Copper never leaks.',
  lead: 'Lead: a leak of the same shape can be played on top of it.',
  leaky: "Play it on an opponent's pipeline: on an open end, or on top of their last card if it's lead of the same shape.",
};

export interface CardInfo {
  name: string;
  short: string;
  role: CardRole;
  desc: string;
}

export const CARD_INFO = {} as Record<CardKind | 'spout', CardInfo>;
for (const m of MATERIALS) {
  for (const s of PIPE_SHAPES) {
    const mat = m === 'leaky' ? 'Leaky' : m === 'copper' ? 'Copper' : 'Lead';
    CARD_INFO[`${m}_${s}`] = {
      name: `${mat} ${SHAPE_NAME[s]}`,
      short: m.toUpperCase(),
      role: m === 'leaky' ? 'sabotage' : 'build',
      desc: `${SHAPE_DESC[s]} ${MATERIAL_DESC[m]}`,
    };
  }
}
CARD_INFO.spout = {
  name: 'Spout',
  short: 'SPOUT',
  role: 'finish',
  desc: 'Finishes your pipeline. Water comes in from the left and pours down. Needs no leaks, no other open ends, and enough pipe cards.',
};

/** The tile a card becomes at k. A cap closes the open ends pointing into its square. */
export function makeTile(board: Board, kind: CardKind, k: string, rot: number, by?: string): Tile {
  const shape = cardShape(kind)!;
  const material = cardMaterial(kind)!;
  const t: Tile = { shape, rot: ROTATIONS[shape].includes(rot) ? rot : 0, material, card: kind };
  if (by) t.by = by;
  if (shape === 'cap') t.mask = board[k]?.shape === 'cap' ? board[k].mask : capSides(board, k);
  return t;
}

export interface TargetOpts {
  /** The board belongs to the player who is placing. */
  own: boolean;
  minLength: number;
  /** The board's owner has finished or left; nothing can be played there. */
  closed?: boolean;
}

/** Placing `tile` at k leaves the pipeline open (or at least not completely blocked). */
function keepsOpen(board: Board, k: string, tile: Tile): boolean {
  return canExtend({ ...board, [k]: tile });
}

/** Empty cells where this card can join the pipeline as a new piece. */
function addTargets(board: Board, kind: CardKind, cells: Iterable<string>, out: Map<string, number[]>) {
  const shape = cardShape(kind)!;
  for (const k of cells) {
    if (board[k]) continue;
    const rots = ROTATIONS[shape].filter(
      (r) => canPlaceShape(board, k, shape, r) && keepsOpen(board, k, makeTile(board, kind, k, r)),
    );
    if (rots.length) out.set(k, rots);
  }
}

/**
 * Legal cells for a piece on one board, mapped to the rotations that fit there.
 * Good pipes, wrenches and the spout go on your own board; leaks go on opponents'.
 */
export function findTargets(kind: PlayKind, board: Board, opts: TargetOpts): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (opts.closed) return out;
  const exposed = Object.entries(board).filter(([, t]) => isBlocking(t));

  if (kind === 'wrench') {
    if (!opts.own) return out;
    for (const [k, t] of exposed) out.set(k, [t.rot]);
    return out;
  }

  if (kind === 'spout') {
    if (!opts.own || exposed.length || analyze(board).finished) return out;
    const sockets = socketCells(board, true);
    // Every other open end (like the spare end of a T) must be capped first.
    if (sockets.size !== 1) return out;
    const [k] = sockets;
    const { x, y } = parseKey(k);
    const dist = analyze(board).dist.get(key(x - 1, y)) ?? -1;
    if (canPlaceShape(board, k, 'spout', 0) && dist >= opts.minLength) out.set(k, [0]);
    return out;
  }

  const shape = cardShape(kind);
  if (!shape) return out;
  const leak = isLeakCard(kind);
  if (leak === opts.own) return out; // leaks only on opponents, good pipes only on your own line

  if (opts.own) {
    if (exposed.length) {
      // You can't add to your pipeline until the leak is fixed. Repair it with a good card
      // of the same shape laid on top...
      for (const [k, t] of exposed) if (t.shape === shape) out.set(k, [t.rot]);
      // ...or, the one exception, cap an open end of a leaky T.
      if (shape === 'cap') {
        const ends = new Set<string>();
        for (const [k, t] of exposed) {
          if (t.shape !== 'tee') continue;
          const m = tileMask(t);
          for (let d = 0; d < 4; d++) {
            const nk = neighbor(k, d);
            if (m & bit(d) && !board[nk]) ends.add(nk);
          }
        }
        addTargets(board, kind as CardKind, ends, out);
      }
      return out;
    }
    addTargets(board, kind as CardKind, socketCells(board), out);
    return out;
  }

  // Leaks: no more than one exposed leak on a pipeline at a time.
  if (exposed.length) return out;
  addTargets(board, kind as CardKind, socketCells(board), out);
  // On top of the last card, if it is lead of exactly the same shape (never copper, never a repaired pipe).
  if (shape !== 'cap') {
    for (const [k, t] of Object.entries(board)) {
      if (t.material === 'lead' && !t.repaired && t.shape === shape && hasOpenEnd(board, k)) out.set(k, [t.rot]);
    }
  }
  return out;
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
