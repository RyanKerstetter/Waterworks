// Plays many bot games against the real engine to check that games always finish
// and to see roughly how long they last. Run: npm run sim
import { Game } from '../src/server/game';
import { analyze, findTargets, isBlocking, isLeakCard, isPipeCard, parseKey, SPOUT_ID, socketCells, unscrewSet, VALVE_KEY } from '../src/shared/rules';
import type { Board, PipeKind } from '../src/shared/types';

const rand = (n: number) => Math.floor(Math.random() * n);
const pick = <T>(a: T[]) => a[rand(a.length)];
/** Consecutive turns each bot failed to grow its line. */
const stuck = new Map<string, number>();
let wrenchUses = 0;
let covers = 0;

function botTurn(g: Game, pid: string): void {
  const before = analyze(g.boards.get(pid)!).reach;
  botMove(g, pid);
  if (g.over || !g.isActive(pid)) return;
  const after = analyze(g.boards.get(pid)!).reach;
  stuck.set(pid, after > before ? 0 : (stuck.get(pid) ?? 0) + 1);
}

function botMove(g: Game, pid: string): void {
  const board = g.boards.get(pid)!;
  const hand = g.hands.get(pid)!;
  const own = { own: true, minLength: g.minLength };
  const fail = (e: string | null) => {
    if (e) throw new Error(`bot move rejected: ${e}`);
  };

  // 1. Finish if possible.
  const spout = findTargets('spout', board, own);
  if (spout.size) {
    const [k, rots] = [...spout][0];
    const { x, y } = parseKey(k);
    return fail(g.play(pid, { cardId: SPOUT_ID, target: pid, x, y, rot: rots[0] }));
  }
  const st = analyze(board);

  // 2. Fix a leak with a wrench piece, then discard.
  if (st.leaks && (g.wrenches.get(pid) ?? 0) > 0) {
    const [k] = [...findTargets('wrench', board, own)][0];
    const { x, y } = parseKey(k);
    fail(g.useWrench(pid, x, y));
    wrenchUses++;
    if (g.mustDiscard) fail(g.discardCard(pid, pick(hand).id));
    return;
  }

  // 2b. Out of wrenches: unscrew the leak that costs the fewest pieces.
  if (st.leaks && Math.random() < 0.75) {
    const opts = Object.keys(board)
      .filter((k) => isBlocking(board[k]))
      .map((k) => ({ k, n: unscrewSet(board, k).length }))
      .filter((o) => o.n > 0)
      .sort((a, b) => a.n - b.n);
    if (opts.length) {
      const { x, y } = parseKey(opts[0].k);
      return fail(g.unscrew(pid, x, y));
    }
  }

  // 3. Sometimes sabotage the leader (on the end or on top of a pipe).
  const leakCard = hand.find((c) => isLeakCard(c.kind));
  const rivals = g.order.filter((id) => id !== pid && g.isActive(id));
  const sabotage = () => {
    if (!leakCard) return false;
    const ranked = rivals
      .map((id) => ({ id, st: analyze(g.boards.get(id)!), t: findTargets(leakCard.kind, g.boards.get(id)!, { own: false, minLength: g.minLength }) }))
      .filter((r) => r.t.size)
      .sort((a, b) => b.st.reach - a.st.reach);
    if (!ranked.length) return false;
    const [k, rots] = pick([...ranked[0].t]);
    if (g.boards.get(ranked[0].id)![k]) covers++;
    const { x, y } = parseKey(k);
    fail(g.play(pid, { cardId: leakCard.id, target: ranked[0].id, x, y, rot: pick(rots) }));
    return true;
  };
  if (Math.random() < 0.5 && sabotage()) return;

  // 4. Lay the pipe that grows reach the most.
  let best: { cardId: string; k: string; rot: number; score: number } | null = null;
  for (const c of hand) {
    if (!isPipeCard(c.kind)) continue;
    for (const [k, rots] of findTargets(c.kind, board, own)) {
      for (const rot of rots) {
        const trial: Board = { ...board, [k]: { shape: c.kind as PipeKind, rot } };
        const s = analyze(trial);
        const score = s.reach * 3 + Math.min(socketCells(trial).size, 3) + Math.random();
        if (!best || score > best.score) best = { cardId: c.id, k, rot, score };
      }
    }
  }
  if (best) {
    const { x, y } = parseKey(best.k);
    return fail(g.play(pid, { cardId: best.cardId, target: pid, x, y, rot: best.rot }));
  }

  if (sabotage()) return;

  // 5. Stuck: unscrew a leak, or a random piece after a few dead turns.
  const removable = Object.keys(board).filter((k) => k !== VALVE_KEY && unscrewSet(board, k).length > 0);
  const leaky = removable.filter((k) => isBlocking(board[k]));
  if (leaky.length || ((socketCells(board).size === 0 || (stuck.get(pid) ?? 0) >= 4) && removable.length)) {
    const { x, y } = parseKey(pick(leaky.length ? leaky : removable));
    return fail(g.unscrew(pid, x, y));
  }

  // 6. Otherwise toss something.
  if (hand.length) return fail(g.discardCard(pid, pick(hand).id));
  fail(g.pass(pid));
}

let worst = 0;
for (const players of [2, 3, 4, 5, 6]) {
  for (const minLength of [6, 8, 10, 12]) {
    const turns: number[] = [];
    for (let n = 0; n < 60; n++) {
      const seats = Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `Bot${i}`, color: '#fff' }));
      const g = new Game(seats, minLength, rand);
      stuck.clear();
      let guard = 0;
      while (!g.over) {
        if (++guard > 6000) {
          for (const id of g.order) {
            const b = g.boards.get(id)!;
            const a = analyze(b);
            console.log(id, g.isActive(id), 'reach', a.reach, 'leaks', a.leaks, 'sockets', [...socketCells(b)].join(' '), 'hand', g.hands.get(id)!.map((c) => c.kind).join(','), 'wr', g.wrenches.get(id), 'deck', g.deck.length, g.discard.length);
            console.log(JSON.stringify(b));
          }
          throw new Error(`game did not finish (players=${players}, min=${minLength})`);
        }
        botTurn(g, g.current()!);
      }
      if (g.standings.length !== players) throw new Error('standings incomplete');
      // Every finished spout must take water from the left.
      for (const id of g.standings.slice(0, -1)) {
        const sp = Object.values(g.boards.get(id)!).find((t) => t.shape === 'spout');
        if (!sp || sp.rot !== 3) throw new Error('spout not facing left');
      }
      turns.push(g.turn);
      worst = Math.max(worst, g.turn);
    }
    const avg = turns.reduce((a, b) => a + b, 0) / turns.length;
    console.log(
      `players=${players} min=${String(minLength).padStart(2)}  avg turns=${avg.toFixed(0).padStart(4)}  ` +
        `(~${(avg / players).toFixed(0)} each)  max=${Math.max(...turns)}`,
    );
  }
}
console.log(`All games finished. Longest game: ${worst} turns. Wrenches used: ${wrenchUses}. Leaks played on top of pipes: ${covers}.`);
