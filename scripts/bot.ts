// A simple bot used by the simulation and the smoke test. It only sees what a player sees.
import {
  analyze,
  canPlaceShape,
  DX,
  DY,
  findTargets,
  isLeakCard,
  isPipeCard,
  key,
  makeTile,
  parseKey,
  socketCells,
  SPOUT_ID,
} from '../src/shared/rules';
import type { Board, GameView } from '../src/shared/types';

export type BotMove =
  | { type: 'play'; cardId: string; target: string; x: number; y: number; rot: number; cover: boolean }
  | { type: 'wrench'; x: number; y: number }
  | { type: 'discard'; cardId: string }
  | { type: 'pass' };

const rand = (n: number) => Math.floor(Math.random() * n);
const pick = <T>(a: T[]) => a[rand(a.length)];

/** How promising a pipeline is for us. */
function score(b: Board, minLength: number): number {
  const own = { own: true, minLength };
  if (findTargets('spout', b, own).size) return 1e6;
  const a = analyze(b);
  // An end pointing right, long enough, that the spout could go on.
  let spoutSpot = false;
  for (const c of socketCells(b)) {
    const { x, y } = parseKey(c);
    if ((a.dist.get(key(x - 1, y)) ?? -1) >= minLength && canPlaceShape(b, c, 'spout', 0)) spoutSpot = true;
  }
  // Grow the main line towards the right without wasting cards on side branches.
  let east = -99;
  for (const c of socketCells(b)) east = Math.max(east, parseKey(c).x);
  let s = Math.min(a.reach, minLength) * 12 - a.laid * 3 + east * 2;
  if (a.reach >= minLength) {
    s += spoutSpot ? 300 : 0;
    s -= Math.max(0, a.openEnds - 1) * 80; // cap the spare ends
  } else {
    s -= Math.max(0, a.openEnds - 2) * 15;
  }
  return s + Math.random() * 3;
}

export function chooseMove(v: GameView, me: string): BotMove {
  const hand = v.hand;
  const board = v.boards[me];
  const own = { own: true, minLength: v.minLength };
  const discard = (): BotMove => {
    if (!hand.length) return { type: 'pass' };
    // Toss cards we can't use on our own line first.
    const useless = hand.filter((c) => isLeakCard(c.kind) || !findTargets(c.kind, board, own).size);
    return { type: 'discard', cardId: pick(useless.length ? useless : hand).id };
  };
  if (v.mustDiscard) return discard();

  const spout = [...findTargets('spout', board, own)][0];
  if (spout) {
    const { x, y } = parseKey(spout[0]);
    return { type: 'play', cardId: SPOUT_ID, target: me, x, y, rot: 0, cover: false };
  }

  const rivals = v.players.filter((p) => p.id !== me && p.place == null && !p.left).sort((a, b) => b.reach - a.reach);
  const sabotage = (): BotMove | null => {
    for (const c of hand.filter((h) => isLeakCard(h.kind))) {
      for (const r of rivals) {
        const t = [...findTargets(c.kind, v.boards[r.id], { own: false, minLength: v.minLength })];
        if (!t.length) continue;
        const [k, rots] = pick(t);
        const { x, y } = parseKey(k);
        return { type: 'play', cardId: c.id, target: r.id, x, y, rot: pick(rots), cover: !!v.boards[r.id][k] };
      }
    }
    return null;
  };

  const stats = analyze(board);
  const me_ = v.players.find((p) => p.id === me)!;
  if (stats.leaks) {
    const w = [...findTargets('wrench', board, own)][0];
    // Prefer repairing with a card; keep wrenches for when we have none.
    const repairs = hand.flatMap((c) =>
      isPipeCard(c.kind) ? [...findTargets(c.kind, board, own)].map(([k, rots]) => ({ c, k, rot: rots[0] })) : [],
    );
    if (repairs.length) {
      const r = pick(repairs);
      const { x, y } = parseKey(r.k);
      return { type: 'play', cardId: r.c.id, target: me, x, y, rot: r.rot, cover: !!board[r.k] };
    }
    if (w && me_.wrenches > 0) {
      const { x, y } = parseKey(w[0]);
      return { type: 'wrench', x, y };
    }
    return sabotage() ?? discard();
  }

  // Leak mostly on players who are close to finishing.
  const threat = rivals.some((r) => r.reach >= v.minLength - 3);
  if (Math.random() < (threat ? 0.6 : 0.12)) {
    const s = sabotage();
    if (s) return s;
  }

  let best: { move: BotMove; score: number } | null = null;
  for (const c of hand) {
    if (!isPipeCard(c.kind)) continue;
    for (const [k, rots] of findTargets(c.kind, board, own)) {
      for (const rot of rots) {
        const trial: Board = { ...board, [k]: makeTile(board, c.kind, k, rot) };
        const s = score(trial, v.minLength);
        if (!best || s > best.score) {
          const { x, y } = parseKey(k);
          best = { move: { type: 'play', cardId: c.id, target: me, x, y, rot, cover: false }, score: s };
        }
      }
    }
  }
  if (best) return best.move;
  return discard();
}

/** Where the spout's water comes from on a finished board (for checks). */
export function spoutInlet(board: Board): string | null {
  for (const [k, t] of Object.entries(board)) {
    if (t.shape !== 'spout') continue;
    const { x, y } = parseKey(k);
    return key(x + DX[3], y + DY[3]);
  }
  return null;
}
