// Deck composition, read from data/deck.json: how many of each card go into a new game.
// The file is read again at the start of every game, so edits apply without a restart.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CardKind, Material, PipeShape } from '../shared/types';
import { MATERIALS, PIPE_SHAPES } from '../shared/rules';

export type DeckCounts = Record<CardKind, number>;

const here = path.dirname(fileURLToPath(import.meta.url));
export const DECK_FILE = path.resolve(here, '../../data/deck.json');

const MAX_PER_CARD = 500;

/** Read and check a deck file. Missing entries count as 0; anything else unexpected is an error. */
export function readDeck(file = DECK_FILE): DeckCounts {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`Can't read ${file}: ${(e as Error).message}`);
  }
  const problem = (msg: string) => new Error(`${file}: ${msg}`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw problem('expected an object like { "copper": { "straight_h": 8, ... }, ... }');

  const counts = {} as DeckCounts;
  for (const m of MATERIALS) for (const s of PIPE_SHAPES) counts[`${m}_${s}`] = 0;

  for (const [m, shapes] of Object.entries(raw)) {
    if (!(MATERIALS as readonly string[]).includes(m)) throw problem(`unknown material "${m}" (use ${MATERIALS.join(', ')})`);
    if (!shapes || typeof shapes !== 'object' || Array.isArray(shapes)) throw problem(`"${m}" should be an object of shape counts`);
    for (const [s, n] of Object.entries(shapes)) {
      if (!(PIPE_SHAPES as readonly string[]).includes(s)) throw problem(`unknown shape "${m}.${s}" (use ${PIPE_SHAPES.join(', ')})`);
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_PER_CARD) {
        throw problem(`"${m}.${s}" should be a whole number from 0 to ${MAX_PER_CARD}`);
      }
      counts[`${m as Material}_${s as PipeShape}`] = n;
    }
  }
  if (deckSize(counts, ['copper', 'lead']) === 0) throw problem('the deck needs at least one copper or lead card');
  return counts;
}

/** Total cards, optionally only of some materials. */
export function deckSize(counts: DeckCounts, materials: readonly Material[] = MATERIALS): number {
  let n = 0;
  for (const m of materials) for (const s of PIPE_SHAPES) n += counts[`${m}_${s}`];
  return n;
}

let lastGood: DeckCounts | null = null;

/**
 * The deck for a new game. The first load throws if the file is bad (so the server won't start);
 * later, a bad edit is reported and the last good deck is used.
 */
export function loadDeck(): DeckCounts {
  try {
    lastGood = readDeck();
  } catch (e) {
    if (!lastGood) throw e;
    console.warn(`${(e as Error).message}\nUsing the previous deck instead.`);
  }
  return lastGood;
}
