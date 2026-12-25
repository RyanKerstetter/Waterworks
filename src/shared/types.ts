// Types shared by the Waterworks server and client.

/**
 * Card shapes. Cards always stay upright and may only be turned end for end (rot 0 or 2),
 * so straights are fixed horizontal or vertical, each elbow keeps its chirality, and a T
 * is always upright (or upside down). A cap closes every open end pointing into its square.
 */
export type PipeShape = 'straight_h' | 'straight_v' | 'elbow_a' | 'elbow_b' | 'tee' | 'cap';
export type Shape = PipeShape | 'valve' | 'spout';
/** Copper never leaks, lead can be leaked on, leaky is lead that is already leaking. */
export type Material = 'copper' | 'lead' | 'leaky';
export type CardKind = `${Material}_${PipeShape}`;
/** Everything a player can select and place: a hand card, their spout, or a wrench piece. */
export type PlayKind = CardKind | 'spout' | 'wrench';

export interface Card {
  id: string;
  kind: CardKind;
}

export interface Tile {
  shape: Shape;
  /** 0 or 2: turned end for end. */
  rot: number;
  material?: Material;
  /** Caps only: the sides it closes off (N/E/S/W bit flags), fixed when placed. */
  mask?: number;
  /** A leak that was fixed, or a pipe laid over a leak. It can't be damaged again. */
  repaired?: boolean;
  /** A wrench piece sits on this repaired pipe. */
  wrench?: boolean;
  /** Id of the player who placed it. */
  by?: string;
  /** The card it came from; goes to the discard pile if covered. */
  card?: CardKind;
}

/** Sparse, unbounded grid: "x,y" -> tile. The valve sits at 0,0. */
export type Board = Record<string, Tile>;

export type Phase = 'lobby' | 'playing' | 'over';

export interface ChatMsg {
  id: number;
  kind: 'chat' | 'system' | 'event';
  from: string | null;
  name: string;
  color: string;
  text: string;
  ts: number;
}

export interface MemberView {
  id: string;
  name: string;
  color: string;
  connected: boolean;
  isHost: boolean;
  /** Watching rather than holding a seat. */
  spectator: boolean;
}

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  connected: boolean;
  /** Left or was removed from the game. */
  left: boolean;
  handCount: number;
  place: number | null;
  wrenches: number;
  reach: number;
  leaks: number;
}

export type MoveType = 'pipe' | 'leak' | 'repair' | 'wrench' | 'spout' | 'discard' | 'pass';

export interface LastMove {
  seq: number;
  actor: string;
  target: string;
  cell: string | null;
  type: MoveType;
}

export interface GameView {
  order: string[];
  current: string | null;
  turn: number;
  minLength: number;
  players: PlayerView[];
  boards: Record<string, Board>;
  /** Your own hand (empty for spectators). */
  hand: Card[];
  deckCount: number;
  discardCount: number;
  discardTop: CardKind | null;
  standings: string[];
  lastMove: LastMove | null;
  /** The current player used a wrench and must now discard. */
  mustDiscard: boolean;
  over: boolean;
  /** When a disconnected player's turn will be skipped (epoch ms). */
  turnDeadline: number | null;
}

export interface LobbyView {
  code: string;
  you: string;
  hostId: string;
  maxPlayers: number;
  minLength: number;
  phase: Phase;
  members: MemberView[];
  game: GameView | null;
}

export interface PlayAction {
  cardId: string;
  target: string;
  x: number;
  y: number;
  rot: number;
}
