// Server-side game engine for Spillway. One instance per running game.
// Every move is validated here; clients only ever send intents.

import { randomInt } from 'node:crypto';
import type { Board, Card, CardKind, GameView, LastMove, MoveType, PlayAction } from '../shared/types';
import {
  analyze,
  cardShape,
  DECK_SET,
  deckSets,
  findTargets,
  HAND_MAX,
  HAND_START,
  isBlocking,
  isLeakCard,
  key,
  newBoard,
  SPOUT_ID,
  unscrewSet,
  WRENCHES,
} from '../shared/rules';

export interface Seat {
  id: string;
  name: string;
  color: string;
}

export type Rand = (maxExclusive: number) => number;

export function shuffle<T>(arr: T[], rand: Rand = randomInt): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const validInt = (n: number) => Number.isInteger(n) && Math.abs(n) < 10_000;

export class Game {
  readonly order: string[];
  readonly seats = new Map<string, Seat>();
  readonly boards = new Map<string, Board>();
  readonly hands = new Map<string, Card[]>();
  readonly wrenches = new Map<string, number>();
  deck: Card[] = [];
  discard: Card[] = [];
  readonly standings: string[] = [];
  readonly left = new Set<string>();
  lastMove: LastMove | null = null;
  turnIdx = 0;
  turn = 1;
  over = false;
  /** The current player used a wrench and must discard to end the turn. */
  mustDiscard = false;
  private seq = 0;
  private cardSeq = 0;

  constructor(
    seats: Seat[],
    readonly minLength: number,
    private readonly rand: Rand = randomInt,
  ) {
    const sets = deckSets(seats.length);
    for (const [kind, count] of Object.entries(DECK_SET) as [CardKind, number][]) {
      for (let i = 0; i < count * sets; i++) this.deck.push({ id: `c${++this.cardSeq}`, kind });
    }
    shuffle(this.deck, rand);
    for (const s of seats) this.seat(s);
    // Random turn order; whoever lands first goes first.
    this.order = shuffle(
      seats.map((s) => s.id),
      rand,
    );
    this.startTurn();
  }

  private seat(s: Seat) {
    this.seats.set(s.id, s);
    this.boards.set(s.id, newBoard());
    this.wrenches.set(s.id, WRENCHES);
    const hand: Card[] = [];
    for (let i = 0; i < HAND_START; i++) {
      const c = this.draw();
      if (c) hand.push(c);
    }
    this.hands.set(s.id, hand);
  }

  // ------------------------------------------------------------ queries

  current(): string | null {
    return this.over ? null : (this.order[this.turnIdx] ?? null);
  }

  isActive(id: string): boolean {
    return this.seats.has(id) && !this.standings.includes(id) && !this.left.has(id);
  }

  /** Seats that count against the lobby's player slots. */
  seatedCount(): number {
    return this.order.filter((id) => !this.left.has(id)).length;
  }

  name(id: string): string {
    return this.seats.get(id)?.name ?? 'Someone';
  }

  // ------------------------------------------------------------ actions
  // Each returns an error message, or null on success.

  play(pid: string, a: PlayAction): string | null {
    const err = this.guard(pid);
    if (err) return err;
    if (this.mustDiscard) return 'Discard a card to finish your turn.';
    if (!a || typeof a !== 'object') return 'Invalid move.';
    const x = Number(a.x);
    const y = Number(a.y);
    const rot = Number(a.rot);
    if (!validInt(x) || !validInt(y) || !Number.isInteger(rot) || rot < 0 || rot > 3) return 'Invalid move.';
    const k = key(x, y);

    if (a.cardId === SPOUT_ID) {
      const board = this.boards.get(pid)!;
      const rots = findTargets('spout', board, { own: true, minLength: this.minLength }).get(k);
      if (!rots?.includes(rot)) return `The spout needs a leak-free pipeline with a main line of at least ${this.minLength}.`;
      board[k] = { shape: 'spout', rot, by: pid };
      this.standings.push(pid);
      const hand = this.hands.get(pid)!;
      this.discard.push(...hand);
      hand.length = 0;
      this.move(pid, pid, k, 'spout');
      this.advance();
      return null;
    }

    const hand = this.hands.get(pid)!;
    const ci = hand.findIndex((c) => c.id === a.cardId);
    if (ci < 0) return "You don't have that card.";
    const card = hand[ci];
    const target = String(a.target);
    const board = this.boards.get(target);
    if (!board) return 'That player is not in the game.';
    const own = target === pid;
    if (!own && !this.isActive(target)) return 'That player is no longer playing.';

    const rots = findTargets(card.kind, board, { own, minLength: this.minLength }).get(k);
    if (!rots || !rots.includes(rot)) {
      return isLeakCard(card.kind) ? "Leaks go on an opponent's pipeline." : "That piece doesn't fit there.";
    }
    hand.splice(ci, 1);
    const leak = isLeakCard(card.kind);
    const covered = board[k];
    if (covered?.card) this.discard.push({ id: `c${++this.cardSeq}`, kind: covered.card });
    board[k] = { shape: cardShape(card.kind)!, rot, by: pid, card: card.kind, ...(leak ? { leaky: true } : {}) };
    this.move(pid, target, k, leak ? 'leak' : 'pipe');
    this.endTurn();
    return null;
  }

  /** Fix a leak with one of your wrench pieces. You must then discard to end the turn. */
  useWrench(pid: string, x: number, y: number): string | null {
    const err = this.guard(pid);
    if (err) return err;
    if (this.mustDiscard) return 'You already used a wrench this turn. Discard a card.';
    if ((this.wrenches.get(pid) ?? 0) <= 0) return 'You have no wrenches left.';
    if (!validInt(x) || !validInt(y)) return 'Invalid move.';
    const board = this.boards.get(pid)!;
    const k = key(x, y);
    const t = board[k];
    if (!isBlocking(t)) return 'Wrenches go on a leak in your own pipeline.';
    t!.repaired = true;
    t!.wrench = true;
    this.wrenches.set(pid, this.wrenches.get(pid)! - 1);
    this.move(pid, pid, k, 'wrench');
    if (this.hands.get(pid)!.length) this.mustDiscard = true;
    else this.endTurn();
    return null;
  }

  discardCard(pid: string, cardId: string): string | null {
    const err = this.guard(pid);
    if (err) return err;
    const hand = this.hands.get(pid)!;
    const ci = hand.findIndex((c) => c.id === cardId);
    if (ci < 0) return "You don't have that card.";
    const [card] = hand.splice(ci, 1);
    this.discard.push(card);
    this.move(pid, pid, null, 'discard');
    this.endTurn();
    return null;
  }

  /** Remove one of your pieces; anything cut off from the valve comes off too. */
  unscrew(pid: string, x: number, y: number): string | null {
    const err = this.guard(pid);
    if (err) return err;
    if (this.mustDiscard) return 'Discard a card to finish your turn.';
    if (!validInt(x) || !validInt(y)) return 'Invalid move.';
    const board = this.boards.get(pid)!;
    const k = key(x, y);
    const gone = unscrewSet(board, k);
    if (!gone.length) return "That piece can't be removed.";
    for (const g of gone) {
      const t = board[g];
      if (t.card) this.discard.push({ id: `c${++this.cardSeq}`, kind: t.card });
      delete board[g];
    }
    this.move(pid, pid, k, 'unscrew');
    this.endTurn();
    return null;
  }

  /** Voluntary pass (only with an empty hand) or an automatic skip for a missing player. */
  pass(pid: string, auto = false): string | null {
    const err = this.guard(pid);
    if (err) return err;
    if (!auto && this.hands.get(pid)!.length > 0) return 'Play or discard a card.';
    this.move(pid, pid, null, 'pass');
    this.endTurn();
    return null;
  }

  /** A player leaves the lobby mid-game. Their cards are discarded. */
  removePlayer(pid: string): void {
    if (!this.seats.has(pid) || this.left.has(pid) || this.over) return;
    const wasCurrent = this.current() === pid;
    this.left.add(pid);
    const hand = this.hands.get(pid)!;
    this.discard.push(...hand);
    hand.length = 0;
    if (wasCurrent) {
      this.mustDiscard = false;
      this.advance();
    } else this.checkOver();
  }

  // ------------------------------------------------------------ view

  view(forId: string, connected: (id: string) => boolean, turnDeadline: number | null): GameView {
    const boards: Record<string, Board> = {};
    for (const [id, b] of this.boards) boards[id] = b;
    return {
      order: this.order,
      current: this.current(),
      turn: this.turn,
      minLength: this.minLength,
      players: this.order.map((id) => {
        const st = analyze(this.boards.get(id)!);
        const seat = this.seats.get(id)!;
        const place = this.standings.indexOf(id);
        return {
          id,
          name: seat.name,
          color: seat.color,
          connected: !this.left.has(id) && connected(id),
          left: this.left.has(id),
          handCount: this.hands.get(id)!.length,
          place: place >= 0 ? place + 1 : null,
          wrenches: this.wrenches.get(id) ?? 0,
          reach: st.reach,
          leaks: st.leaks,
        };
      }),
      boards,
      hand: [...(this.hands.get(forId) ?? [])],
      deckCount: this.deck.length,
      discardCount: this.discard.length,
      discardTop: this.discard.length ? this.discard[this.discard.length - 1].kind : null,
      standings: [...this.standings],
      lastMove: this.lastMove,
      mustDiscard: this.mustDiscard,
      over: this.over,
      turnDeadline,
    };
  }

  // ------------------------------------------------------------ internals

  private guard(pid: string): string | null {
    if (this.over) return 'The game is over.';
    if (!this.isActive(pid)) return "You're not playing in this game.";
    if (this.current() !== pid) return "It's not your turn.";
    return null;
  }

  private move(actor: string, target: string, cell: string | null, type: MoveType) {
    this.lastMove = { seq: ++this.seq, actor, target, cell, type };
  }

  private endTurn() {
    this.mustDiscard = false;
    this.advance();
  }

  /** Draw at the start of every turn. */
  private startTurn() {
    const id = this.current();
    if (!id) return;
    const hand = this.hands.get(id)!;
    if (hand.length < HAND_MAX) {
      const c = this.draw();
      if (c) hand.push(c);
    }
  }

  private draw(): Card | null {
    if (!this.deck.length) {
      if (!this.discard.length) return null;
      this.deck = shuffle(this.discard, this.rand);
      this.discard = [];
    }
    return this.deck.pop() ?? null;
  }

  private advance() {
    if (this.checkOver()) return;
    const n = this.order.length;
    for (let i = 1; i <= n; i++) {
      const j = (this.turnIdx + i) % n;
      if (this.isActive(this.order[j])) {
        this.turnIdx = j;
        this.turn++;
        this.startTurn();
        return;
      }
    }
  }

  private checkOver(): boolean {
    if (this.over) return true;
    const active = this.order.filter((id) => this.isActive(id));
    if (active.length > 1) return false;
    if (active.length === 1) this.standings.push(active[0]);
    this.over = true;
    return true;
  }
}
