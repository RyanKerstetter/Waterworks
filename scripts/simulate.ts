// Plays many bot games against the real engine to check that games always finish,
// that finished pipelines follow the rules, and to see roughly how long games last.
// Run: npm run sim
import { Game } from '../src/server/game';
import { analyze, canStillWin, effectiveLength, isBlocking, socketCells } from '../src/shared/rules';
import { chooseMove, spoutInlet } from './bot';

const rand = (n: number) => Math.floor(Math.random() * n);
const GAMES = Number(process.argv[2]) || 40;
const counts = { leaks: 0, covers: 0, repairs: 0, wrenches: 0, caps: 0 };
let worst = 0;
let stalls = 0;
let outOfPipe = 0;

for (const players of [2, 3, 4, 5, 6]) {
  const minLength = effectiveLength(0, players);
  const turns: number[] = [];
  for (let n = 0; n < GAMES; n++) {
    const seats = Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `Bot${i}`, color: '#fff' }));
    const g = new Game(seats, minLength, rand);
    let guard = 0;
    while (!g.over) {
      if (++guard > 3000) break;
      const pid = g.current()!;
      const v = g.view(pid, () => true, null);
      const hand = g.hands.get(pid)!.length;
      if (!g.mustDiscard && hand !== 6 && g.deck.length + g.discard.length > 0) throw new Error(`start of turn hand is ${hand}, not 6`);
      const m = chooseMove(v, pid);
      let err: string | null;
      if (m.type === 'play') {
        const before = g.boards.get(m.target)![`${m.x},${m.y}`];
        err = g.play(pid, m);
        if (!err && v.hand.find((c) => c.id === m.cardId)?.kind.endsWith('_cap')) counts.caps++;
        if (!err && m.target !== pid) {
          counts.leaks++;
          if (before) {
            counts.covers++;
            if (before.material !== 'lead') throw new Error('leak played on top of a non-lead pipe');
          }
        }
        if (!err && m.target === pid && before) counts.repairs++;
      } else if (m.type === 'wrench') {
        err = g.useWrench(pid, m.x, m.y);
        if (!err) counts.wrenches++;
      } else if (m.type === 'discard') err = g.discardCard(pid, m.cardId);
      else err = g.pass(pid);
      if (err) throw new Error(`bot move rejected (${m.type}): ${err}`);
      for (const b of g.boards.values()) {
        if (Object.values(b).filter(isBlocking).length > 1) throw new Error('more than one exposed leak');
        if (!analyze(b).finished && !canStillWin(b, minLength)) throw new Error('a play left a pipeline that can never be finished');
      }
      if (!g.over && !g.mustDiscard && g.isActive(pid) && g.hands.get(pid)!.length > 5) throw new Error('hand above 5 after playing');
    }
    if (!g.over) { stalls++; continue; }
    if (g.standings.length !== players) throw new Error("standings incomplete");
    if (g.stalled) outOfPipe++;
    for (const id of g.standings) {
      const b = g.boards.get(id)!;
      const a = analyze(b);
      if (!a.finished) continue;
      if (!spoutInlet(b) || !b[spoutInlet(b)!]) throw new Error('spout not fed from the left');
      if (a.mainLine < minLength) throw new Error(`main line ${a.mainLine} < ${minLength}`);
      if (socketCells(b, true).size) throw new Error('finished pipeline still has open ends');
      if (a.leaks) throw new Error('finished pipeline has a leak');
    }
    turns.push(g.turn);
    worst = Math.max(worst, g.turn);
  }
  const avg = turns.reduce((a, b) => a + b, 0) / turns.length;
  console.log(
    `players=${players} length=${String(minLength).padStart(2)}  avg turns=${avg.toFixed(0).padStart(4)}  ` +
      `(~${(avg / players).toFixed(0)} each)  max=${Math.max(...turns)}`,
  );
}
console.log(
  `Hung games: ${stalls}. Ended out of pipe: ${outOfPipe}. Longest finished: ${worst} turns. Leaks ${counts.leaks} (${counts.covers} on top of lead), ` +
    `card repairs ${counts.repairs}, wrenches ${counts.wrenches}, caps ${counts.caps}.`,
);
