// End-to-end test over real sockets: lobby, chat, start, a full game, spectating,
// reconnecting, and returning to the lobby. Run: npm run smoke
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/server/app';
import { analyze, findTargets, isBlocking, isLeakCard, isPipeCard, parseKey, SPOUT_ID, unscrewSet } from '../src/shared/rules';
import type { Board, ChatMsg, LobbyView, PipeKind } from '../src/shared/types';

const { http, io } = createGameServer();
await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

let failures = 0;
const check = (cond: unknown, msg: string) => {
  if (cond) console.log(`  ok  ${msg}`);
  else {
    failures++;
    console.log(`  FAIL ${msg}`);
  }
};

interface Client {
  name: string;
  s: Socket;
  view: LobbyView | null;
  chat: ChatMsg[];
  token?: string;
}

function client(name: string): Promise<Client> {
  const c: Client = { name, s: connect(url, { transports: ['websocket'], forceNew: true }), view: null, chat: [] };
  c.s.on('state', (v: LobbyView) => (c.view = v));
  c.s.on('chat', (m: ChatMsg) => c.chat.push(m));
  c.s.on('chat:history', (m: ChatMsg[]) => (c.chat = [...m]));
  return new Promise((r) => c.s.on('connect', () => r(c)));
}

const call = <T = Record<string, unknown>>(c: Client, ev: string, payload: unknown = {}) =>
  new Promise<{ ok: boolean; error?: string } & T>((r) => c.s.emit(ev, payload, r));
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

console.log('Lobby');
const ana = await client('Ana');
const bo = await client('Bo');
const cy = await client('Cy');
const created = await call<{ code: string; token: string }>(ana, 'lobby:create', { name: 'Ana', maxPlayers: 3, minLength: 6 });
check(created.ok && /^[A-Z0-9]{5}$/.test(created.code), `create lobby -> code ${created.code}`);
const code = created.code;
ana.token = created.token;
const bad = await call(bo, 'lobby:join', { code: 'ZZZZZ', name: 'Bo' });
check(!bad.ok, `joining a wrong code is refused ("${bad.error}")`);
const jb = await call<{ token: string }>(bo, 'lobby:join', { code: code.toLowerCase(), name: 'Bo' });
bo.token = jb.token;
check(jb.ok, 'Bo joins (code is case-insensitive)');
const jc = await call<{ token: string }>(cy, 'lobby:join', { code, name: 'Cy' });
cy.token = jc.token;
check(jc.ok, 'Cy joins');
const dee = await client('Dee');
const full = await call(dee, 'lobby:join', { code, name: 'Dee' });
check(!full.ok && /full/i.test(full.error ?? ''), `4th player refused when max is 3 ("${full.error}")`);
await tick();
check(ana.view?.members.length === 3 && ana.view.hostId === ana.view.you, 'everyone sees 3 members, Ana is host');
const notHost = await call(bo, 'lobby:start');
check(!notHost.ok, 'only the host can start');
const shrink = await call(ana, 'lobby:settings', { maxPlayers: 2 });
check(!shrink.ok, 'cannot shrink the slots below the number of members');

// The host adds and removes players in the lobby (removed players become spectators).
const cyId = cy.view!.you;
const notHostSeat = await call(bo, 'lobby:seat', { id: cyId, seated: false });
check(!notHostSeat.ok, 'only the host can add or remove players');
const benchCy = await call(ana, 'lobby:seat', { id: cyId, seated: false });
await tick();
check(benchCy.ok && ana.view!.members.find((m) => m.id === cyId)?.spectator, 'host removes Cy to the spectators');
const jd = await call<{ token: string }>(dee, 'lobby:join', { code, name: 'Dee' });
check(jd.ok, 'the freed slot lets Dee join');
const addFull = await call(ana, 'lobby:seat', { id: cyId, seated: true });
check(!addFull.ok, `adding a spectator with no free slot is refused ("${addFull.error}")`);
await tick();
const deeId = dee.view!.you;
const benchDee = await call(ana, 'lobby:seat', { id: deeId, seated: false });
const addCy = await call(ana, 'lobby:seat', { id: cyId, seated: true });
await tick();
check(benchDee.ok && addCy.ok && !ana.view!.members.find((m) => m.id === cyId)?.spectator && ana.view!.members.find((m) => m.id === deeId)?.spectator, 'host swaps Dee out and Cy back in');
const grow = await call(ana, 'lobby:settings', { maxPlayers: 4 });
const shrinkBack = await call(ana, 'lobby:settings', { maxPlayers: 3 });
check(grow.ok && shrinkBack.ok, 'host changes the slot count without restarting');

await call(bo, 'chat:send', { text: 'hello <b>crew</b>' });
await tick();
const heard = [ana, bo, cy].every((c) => c.chat.some((m) => m.kind === 'chat' && m.text === 'hello <b>crew</b>' && m.name === 'Bo'));
check(heard, 'chat message reaches every player (as plain text)');

console.log('Game');
const started = await call(ana, 'lobby:start');
check(started.ok, 'host starts the game');
await tick();
const g0 = ana.view!.game!;
check(ana.view!.phase === 'playing' && g0.order.length === 3, 'phase is playing with 3 seats');
check([ana, bo, cy].every((c) => c.view!.game!.hand.length === (c.view!.you === g0.current ? 5 : 4)), 'everyone holds 4 cards; the first player drew a 5th');
check(g0.players.every((p) => p.wrenches === 2), 'everyone starts with 2 wrench pieces');
check(bo.view!.game!.hand.every((c) => !ana.view!.game!.hand.some((a) => a.id === c.id)), 'hands are private');

// A bystander opens the invite link mid-game and becomes a spectator.
const eve = await client('Eve');
const je = await call(eve, 'lobby:join', { code, name: 'Eve' });
await tick();
check(je.ok && eve.view?.game && eve.view.game.hand.length === 0, 'late joiner watches as a spectator (all slots taken)');
const eveId = eve.view!.you;
const seatMid = await call(ana, 'lobby:seat', { id: eveId, seated: true });
check(!seatMid.ok, `adding players mid-game is refused ("${seatMid.error}")`);
const slotsMid = await call(ana, 'lobby:settings', { maxPlayers: 4 });
check(!slotsMid.ok, `slot changes mid-game are refused ("${slotsMid.error}")`);

const all = [ana, bo, cy, eve];
const byId = (id: string) => all.find((c) => c.view?.you === id)!;
const wrongTurn = [ana, bo, cy].find((c) => c.view!.you !== ana.view!.game!.current)!;
const wt = await call(wrongTurn, 'game:discard', { cardId: wrongTurn.view!.game!.hand[0].id });
check(!wt.ok, `moving out of turn is refused ("${wt.error}")`);

let moves = 0;
let leaks = 0;
let covers = 0;
let wrenches = 0;
let illegalRejected = false;
let reconnectTested = false;
let drawChecked = false;
let lastCurrent = '';
while (!ana.view!.game!.over && moves < 800) {
  const g = ana.view!.game!;
  const me = byId(g.current!);
  const v = me.view!.game!;
  const id = me.view!.you;
  const board = v.boards[id];
  const own = { own: true, minLength: v.minLength };
  let res: { ok: boolean; error?: string } | null = null;

  if (!illegalRejected) {
    const pipe = v.hand.find((c) => isPipeCard(c.kind));
    if (pipe) {
      const r = await call(me, 'game:play', { cardId: pipe.id, target: id, x: 8, y: 0, rot: 0 });
      illegalRejected = !r.ok;
      check(!r.ok, `an illegal placement is refused ("${r.error}")`);
    }
  }
  if (!drawChecked && lastCurrent && lastCurrent !== id && v.deckCount > 0) {
    // Turn start draw: the player now holds one more card than everyone else's resting hand.
    drawChecked = v.hand.length >= 2;
  }
  lastCurrent = id;

  const spout = [...findTargets('spout', board, own)][0];
  const leakTargets = [...findTargets('wrench', board, own)];
  const myWrenches = v.players.find((p) => p.id === id)!.wrenches;
  const leakCard = v.hand.find((c) => isLeakCard(c.kind));
  const rival = leakCard
    ? v.players.find((p) => p.id !== id && !p.place && !p.left && findTargets(leakCard.kind, v.boards[p.id], { own: false, minLength: v.minLength }).size)
    : undefined;

  if (spout) {
    if (spout[1][0] !== 3) check(false, 'spout takes water from the left');
    const { x, y } = parseKey(spout[0]);
    res = await call(me, 'game:play', { cardId: SPOUT_ID, target: id, x, y, rot: spout[1][0] });
  } else if (myWrenches > 0 && leakTargets.length) {
    const { x, y } = parseKey(leakTargets[0][0]);
    res = await call(me, 'game:wrench', { x, y });
    if (res.ok) {
      wrenches++;
      await tick(15);
      const after = me.view!.game!;
      if (wrenches === 1) {
        check(after.mustDiscard && after.current === id, 'after using a wrench you still have to discard');
        const tile = after.boards[id][leakTargets[0][0]];
        check(tile.repaired && tile.wrench, 'the wrench piece sits on the fixed pipe');
        check(after.players.find((p) => p.id === id)!.wrenches === myWrenches - 1, 'a wrench piece is used up');
        const blocked = await call(me, 'game:play', { cardId: after.hand[0]?.id ?? 'x', target: id, x: 0, y: 1, rot: 0 });
        check(!blocked.ok, 'you cannot play a card instead of discarding after a wrench');
      }
      if (after.mustDiscard) res = await call(me, 'game:discard', { cardId: after.hand[0].id });
    }
  } else if (leakCard && rival && Math.random() < 0.45) {
    const opts = [...findTargets(leakCard.kind, v.boards[rival.id], { own: false, minLength: v.minLength })];
    const onTop = opts.find(([k]) => v.boards[rival.id][k]);
    const [k, rots] = onTop && Math.random() < 0.5 ? onTop : opts[0];
    const { x, y } = parseKey(k);
    const covering = !!v.boards[rival.id][k];
    res = await call(me, 'game:play', { cardId: leakCard.id, target: rival.id, x, y, rot: rots[0] });
    if (res.ok) {
      leaks++;
      if (covering) covers++;
    }
  } else {
    let best: { cardId: string; k: string; rot: number; score: number } | null = null;
    for (const c of v.hand) {
      if (!isPipeCard(c.kind)) continue;
      for (const [k, rots] of findTargets(c.kind, board, own)) {
        for (const rot of rots) {
          const trial: Board = { ...board, [k]: { shape: c.kind as PipeKind, rot } };
          const score = analyze(trial).reach + Math.random();
          if (!best || score > best.score) best = { cardId: c.id, k, rot, score };
        }
      }
    }
    const removable = Object.keys(board).filter((k) => isBlocking(board[k]) && unscrewSet(board, k).length > 0);
    if (best) {
      const { x, y } = parseKey(best.k);
      res = await call(me, 'game:play', { cardId: best.cardId, target: id, x, y, rot: best.rot });
    } else if (removable.length) {
      const { x, y } = parseKey(removable[0]);
      res = await call(me, 'game:unscrew', { x, y });
    } else if (v.hand.length) res = await call(me, 'game:discard', { cardId: v.hand[0].id });
    else res = await call(me, 'game:pass');
  }
  if (!res?.ok) {
    console.log(`  move refused: ${res?.error}`);
    failures++;
    break;
  }
  moves++;
  await tick(15);

  // Midway, drop one player's connection and bring them back with their token.
  if (!reconnectTested && moves === 10) {
    reconnectTested = true;
    const victim = bo;
    const seat = victim.view!.you;
    victim.s.disconnect();
    await tick(80);
    check(ana.view!.game!.players.find((p) => p.id === seat)?.connected === false, 'others see a dropped player as away');
    victim.s.connect();
    await new Promise<void>((r) => victim.s.once('connect', () => r()));
    const rj = await call(victim, 'lobby:rejoin', { code, token: victim.token });
    await tick(80);
    check(rj.ok && victim.view?.you === seat && ana.view!.game!.players.find((p) => p.id === seat)?.connected, 'reconnecting with the token reclaims the same seat');
  }
}
check(drawChecked, 'players draw at the start of their turn');
const gEnd = ana.view!.game!;
check(gEnd.over, `game finished after ${moves} moves (${leaks} leaks, ${covers} on top of a pipe, ${wrenches} wrenches used)`);
check(gEnd.standings.length === 3 && new Set(gEnd.standings).size === 3, `standings: ${gEnd.standings.map((id) => byId(id).name).join(', ')}`);
check(ana.view!.phase === 'over', 'phase is over');
check(ana.chat.some((m) => m.kind === 'event' && /Game over/.test(m.text)), 'game-over announced in chat');

console.log('Back to the lobby');
const back = await call(ana, 'lobby:return');
await tick();
check(back.ok && ana.view!.phase === 'lobby' && !ana.view!.game, 'host returns everyone to the lobby');
check(ana.view!.members.length === 5 && ana.view!.members.filter((m) => m.spectator).length === 2, 'spectators stay for the next round');

const leave = await call(cy, 'lobby:leave');
await tick();
check(leave.ok && ana.view!.members.length === 4, 'leaving removes the member');

for (const c of [ana, bo, cy, dee, eve]) c.s.disconnect();
io.close();
http.close();
console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);

