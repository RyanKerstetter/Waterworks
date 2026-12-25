// End-to-end test over real sockets: lobby, chat, start, a full game, spectating,
// reconnecting, and returning to the lobby. Run: npm run smoke
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/server/app';
import { cardShape, hasOpenEnd, isBlocking, isLeakCard, isPipeCard, parseKey } from '../src/shared/rules';
import { chooseMove } from './bot';
import type { ChatMsg, LobbyView } from '../src/shared/types';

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

console.log('Health');
const health = await fetch(`${url}/health`, { redirect: 'manual' });
check(health.status === 200 && (await health.text()) === 'ok', 'GET /health answers 200 "ok"');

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
check([ana, bo, cy].every((c) => c.view!.game!.hand.length === (c.view!.you === g0.current ? 6 : 5)), 'everyone is dealt 5 cards; the first player drew up to 6');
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
let repairs = 0;
let wrenches = 0;
let illegalRejected = false;
let reconnectTested = false;
let copperChecked = false;
let handsOk = true;
while (!ana.view!.game!.over && moves < 1500) {
  const g = ana.view!.game!;
  const me = byId(g.current!);
  const v = me.view!.game!;
  const id = me.view!.you;
  let res: { ok: boolean; error?: string } | null = null;

  // Turn start: everyone draws up to 6 (unless the deck is completely empty).
  if (!v.mustDiscard && v.hand.length !== 6 && v.deckCount + v.discardCount > 0) handsOk = false;

  if (!illegalRejected) {
    const pipe = v.hand.find((c) => isPipeCard(c.kind));
    if (pipe) {
      const r = await call(me, 'game:play', { cardId: pipe.id, target: id, x: 8, y: 0, rot: 0 });
      illegalRejected = !r.ok;
      check(!r.ok, `an illegal placement is refused ("${r.error}")`);
    }
  }
  if (!copperChecked) {
    // A leak may never go on top of copper, even the same shape on an open end.
    outer: for (const c of v.hand.filter((h) => isLeakCard(h.kind))) {
      for (const p of v.players) {
        if (p.id === id || p.place != null || p.left) continue;
        const b = v.boards[p.id];
        for (const [k, t] of Object.entries(b)) {
          if (t.material === 'copper' && t.shape === cardShape(c.kind) && hasOpenEnd(b, k) && !Object.values(b).some(isBlocking)) {
            const { x, y } = parseKey(k);
            const r = await call(me, 'game:play', { cardId: c.id, target: p.id, x, y, rot: t.rot });
            check(!r.ok, `a leak on top of copper is refused ("${r.error}")`);
            copperChecked = true;
            break outer;
          }
        }
      }
    }
  }

  const m = chooseMove(v, id);
  if (m.type === 'play') {
    res = await call(me, 'game:play', m);
    if (res.ok && m.target !== id) {
      leaks++;
      if (m.cover) covers++;
    } else if (res.ok && m.cover) repairs++;
  } else if (m.type === 'wrench') {
    res = await call(me, 'game:wrench', { x: m.x, y: m.y });
    if (res.ok) {
      wrenches++;
      await tick(15);
      const after = me.view!.game!;
      if (wrenches === 1) {
        const tile = after.boards[id][`${m.x},${m.y}`];
        check(tile.repaired && tile.wrench, 'the wrench piece sits on the fixed pipe');
        check(after.players.find((p) => p.id === id)!.wrenches === v.players.find((p) => p.id === id)!.wrenches - 1, 'a wrench piece is used up');
        if (after.mustDiscard) {
          check(after.current === id, 'after using a wrench you still have to discard');
          const blocked = await call(me, 'game:play', { cardId: after.hand[0].id, target: id, x: 0, y: 1, rot: 0 });
          check(!blocked.ok, 'you cannot play a card instead of discarding after a wrench');
        }
      }
      if (after.mustDiscard) res = await call(me, 'game:discard', { cardId: after.hand[0].id });
    }
  } else if (m.type === 'discard') res = await call(me, 'game:discard', { cardId: m.cardId });
  else res = await call(me, 'game:pass');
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
check(handsOk, 'every turn starts with 6 cards in hand');
check(copperChecked, 'checked a leak on copper (found a chance to try it)');
const gEnd = ana.view!.game!;
check(gEnd.over, `game finished after ${moves} moves (${leaks} leaks, ${covers} on top of lead, ${repairs} card repairs, ${wrenches} wrenches)`);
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

