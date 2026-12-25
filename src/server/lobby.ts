// Lobbies, chat, and the Socket.IO protocol for Waterworks.

import { randomInt, randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import type { ChatMsg, LobbyView, Phase, PlayAction } from '../shared/types';
import { DEFAULT_LENGTH, effectiveLength, LENGTH_OPTIONS, MAX_PLAYERS, MIN_PLAYERS, ordinal } from '../shared/rules';
import { Game } from './game';

const COLORS = ['#e0533d', '#3fa7d6', '#f2b134', '#6cc76a', '#b07cd8', '#ef7fb0', '#4fd1c5', '#ff9f43'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LEN = 5;
const MAX_MEMBERS = 12; // players + spectators
const SKIP_MS = 20_000;
const HOST_HANDOFF_MS = 30_000;
const EMPTY_LOBBY_MS = 10 * 60_000;
const CHAT_KEEP = 150;
const CHAT_MAX_LEN = 300;

interface Member {
  id: string;
  token: string;
  name: string;
  color: string;
  socketId: string | null;
  connected: boolean;
  /** Moved to the spectators by the host. */
  bench: boolean;
  chatTimes: number[];
}

class Lobby {
  members: Member[] = [];
  chat: ChatMsg[] = [];
  game: Game | null = null;
  announced = false;
  chatSeq = 0;
  skipTimer: NodeJS.Timeout | null = null;
  skipFor: string | null = null;
  skipDeadline: number | null = null;
  hostTimer: NodeJS.Timeout | null = null;
  emptyTimer: NodeJS.Timeout | null = null;

  constructor(
    public code: string,
    public hostId: string,
    public maxPlayers: number,
    public minLength: number,
  ) {}

  get phase(): Phase {
    return !this.game ? 'lobby' : this.game.over ? 'over' : 'playing';
  }

  member(id: string | null | undefined): Member | undefined {
    return id ? this.members.find((m) => m.id === id) : undefined;
  }

  /** Is this member holding a seat (in the lobby: within the slot count; in a game: seated and not removed)? */
  isPlayer(m: Member): boolean {
    if (!this.game) return this.lobbyPlayers().includes(m);
    return this.game.seats.has(m.id) && !this.game.left.has(m.id);
  }

  /** Who sits down when the game starts: members not moved to spectators, up to the slot count. */
  lobbyPlayers(): Member[] {
    return this.members.filter((m) => !m.bench).slice(0, this.maxPlayers);
  }

  /** Seats in use, which the slot count may not go below. */
  usedSlots(): number {
    return this.phase === 'playing' ? this.game!.seatedCount() : this.members.filter((m) => !m.bench).length;
  }
}

type Reply = (res: unknown) => void;
interface SocketData {
  code: string | null;
  memberId: string | null;
}

function cleanText(v: unknown, max: number): string {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const cleanName = (v: unknown) => cleanText(v, 16) || 'Player';

function clampInt(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

const fail = (error: string) => ({ ok: false, error });

export class LobbyManager {
  private lobbies = new Map<string, Lobby>();

  constructor(private io: Server) {
    io.on('connection', (socket) => this.attach(socket));
  }

  get lobbyCount() {
    return this.lobbies.size;
  }

  private attach(socket: Socket) {
    const data = socket.data as SocketData;
    data.code = null;
    data.memberId = null;

    const ctx = () => {
      const lobby = data.code ? this.lobbies.get(data.code) : undefined;
      const member = lobby?.member(data.memberId);
      return lobby && member ? { lobby, member } : null;
    };

    const on = (event: string, fn: (payload: Record<string, unknown>, reply: Reply) => void) => {
      socket.on(event, (payload: unknown, ack: unknown) => {
        const reply: Reply = typeof ack === 'function' ? (ack as Reply) : () => {};
        try {
          fn(payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}, reply);
        } catch (e) {
          console.error(`[${event}]`, e);
          reply(fail('Something went wrong on the server. Try again.'));
        }
      });
    };

    /** Host-only handler with the lobby in hand. */
    const hostOnly = (event: string, fn: (lobby: Lobby, host: Member, p: Record<string, unknown>, reply: Reply) => void) => {
      on(event, (p, reply) => {
        const c = ctx();
        if (!c) return reply(fail("You're not in a lobby."));
        if (c.member.id !== c.lobby.hostId) return reply(fail('Only the host can do that.'));
        fn(c.lobby, c.member, p, reply);
      });
    };

    const bind = (lobby: Lobby, member: Member) => {
      if (member.socketId && member.socketId !== socket.id) {
        const old = this.io.sockets.sockets.get(member.socketId);
        if (old) {
          (old.data as SocketData).code = null;
          (old.data as SocketData).memberId = null;
          old.leave(lobby.code);
          old.emit('kicked', { reason: 'You opened this lobby in another tab.' });
        }
      }
      data.code = lobby.code;
      data.memberId = member.id;
      member.socketId = socket.id;
      member.connected = true;
      socket.join(lobby.code);
      if (lobby.emptyTimer) {
        clearTimeout(lobby.emptyTimer);
        lobby.emptyTimer = null;
      }
      if (lobby.hostId === member.id && lobby.hostTimer) {
        clearTimeout(lobby.hostTimer);
        lobby.hostTimer = null;
      }
      socket.emit('chat:history', lobby.chat);
    };

    const leaveCurrent = () => {
      const c = ctx();
      if (c) this.removeMember(c.lobby, c.member, 'left');
      if (data.code) socket.leave(data.code);
      data.code = null;
      data.memberId = null;
    };

    on('lobby:create', (p, reply) => {
      leaveCurrent();
      const maxPlayers = clampInt(p.maxPlayers, MIN_PLAYERS, MAX_PLAYERS, 4);
      const minLength = LENGTH_OPTIONS.includes(Number(p.minLength)) ? Number(p.minLength) : DEFAULT_LENGTH;
      const lobby = new Lobby(this.newCode(), '', maxPlayers, minLength);
      this.lobbies.set(lobby.code, lobby);
      const m = this.addMember(lobby, cleanName(p.name));
      lobby.hostId = m.id;
      bind(lobby, m);
      this.system(lobby, `${m.name} created the lobby.`);
      reply({ ok: true, code: lobby.code, token: m.token });
      this.broadcast(lobby);
    });

    on('lobby:join', (p, reply) => {
      const code = cleanText(p.code, 10).toUpperCase();
      const lobby = this.lobbies.get(code);
      if (!lobby) return reply(fail(`No lobby with the code "${code}".`));
      if (data.code === lobby.code && ctx()) return reply(fail("You're already in this lobby."));
      if (lobby.phase !== 'playing' && lobby.usedSlots() >= lobby.maxPlayers) {
        return reply(fail(`That lobby is full (${lobby.maxPlayers} players).`));
      }
      if (lobby.members.length >= MAX_MEMBERS) return reply(fail('That lobby is full.'));
      leaveCurrent();
      const m = this.addMember(lobby, cleanName(p.name));
      bind(lobby, m);
      // Someone joining mid-game watches until the next round.
      this.system(lobby, lobby.phase === 'playing' ? `${m.name} is spectating.` : `${m.name} joined.`);
      reply({ ok: true, code: lobby.code, token: m.token });
      this.afterChange(lobby);
    });

    on('lobby:rejoin', (p, reply) => {
      const code = cleanText(p.code, 10).toUpperCase();
      const token = String(p.token ?? '');
      const lobby = this.lobbies.get(code);
      const m = lobby?.members.find((x) => x.token === token);
      if (!lobby || !m) return reply(fail('That lobby has closed.'));
      const wasAway = !m.connected;
      bind(lobby, m);
      if (wasAway && lobby.phase === 'playing' && lobby.game?.isActive(m.id)) this.system(lobby, `${m.name} reconnected.`);
      reply({ ok: true, code: lobby.code, token: m.token });
      this.afterChange(lobby);
    });

    on('lobby:leave', (_p, reply) => {
      leaveCurrent();
      reply({ ok: true });
    });

    hostOnly('lobby:settings', (lobby, _host, p, reply) => {
      if (p.maxPlayers !== undefined) {
        if (lobby.phase === 'playing') return reply(fail('Player slots can be changed in the lobby.'));
        const n = clampInt(p.maxPlayers, MIN_PLAYERS, MAX_PLAYERS, lobby.maxPlayers);
        const used = lobby.usedSlots();
        if (n < used) return reply(fail(`There are already ${used} players.`));
        lobby.maxPlayers = n;
      }
      if (p.minLength !== undefined) {
        if (lobby.phase === 'playing') return reply(fail("The pipeline length can't change mid-game."));
        if (LENGTH_OPTIONS.includes(Number(p.minLength))) lobby.minLength = Number(p.minLength);
      }
      reply({ ok: true });
      this.broadcast(lobby);
    });

    hostOnly('lobby:kick', (lobby, host, p, reply) => {
      const target = lobby.member(String(p.id ?? ''));
      if (!target || target.id === host.id) return reply(fail('No such player.'));
      const sock = target.socketId ? this.io.sockets.sockets.get(target.socketId) : undefined;
      if (sock) {
        (sock.data as SocketData).code = null;
        (sock.data as SocketData).memberId = null;
        sock.leave(lobby.code);
        sock.emit('kicked', { reason: 'The host removed you from the lobby.' });
      }
      this.removeMember(lobby, target, 'kicked');
      reply({ ok: true });
    });

    /** Host moves a member between the players and the spectators (lobby only). */
    hostOnly('lobby:seat', (lobby, _host, p, reply) => {
      if (lobby.phase === 'playing') return reply(fail('Players can be added or removed in the lobby.'));
      const m = lobby.member(String(p.id ?? ''));
      if (!m) return reply(fail('No such player.'));
      if (p.seated && m.bench) {
        if (lobby.usedSlots() >= lobby.maxPlayers) return reply(fail('No free slots. Add a slot first.'));
        m.bench = false;
      } else if (!p.seated) m.bench = true;
      reply({ ok: true });
      this.broadcast(lobby);
    });

    hostOnly('lobby:start', (lobby, _host, _p, reply) => {
      if (lobby.phase !== 'lobby') return reply(fail('A game is already running.'));
      const players = lobby.lobbyPlayers();
      if (players.length < MIN_PLAYERS) return reply(fail(`You need at least ${MIN_PLAYERS} players to start.`));
      lobby.game = new Game(
        players.map((m) => ({ id: m.id, name: m.name, color: m.color })),
        effectiveLength(lobby.minLength, players.length),
      );
      lobby.announced = false;
      this.event(lobby, `Game started. ${lobby.game.name(lobby.game.order[0])} goes first.`);
      reply({ ok: true });
      this.afterChange(lobby);
    });

    hostOnly('lobby:return', (lobby, _host, _p, reply) => {
      if (!lobby.game) return reply({ ok: true });
      const ended = lobby.phase === 'playing';
      lobby.game = null;
      this.clearSkip(lobby);
      // Anyone past the slot count (e.g. joined mid-game) waits as a spectator; the host can add them.
      let seats = 0;
      for (const m of lobby.members) if (!m.bench && ++seats > lobby.maxPlayers) m.bench = true;
      if (ended) this.event(lobby, 'The host ended the game.');
      reply({ ok: true });
      this.broadcast(lobby);
    });

    on('chat:send', (p, reply) => {
      const c = ctx();
      if (!c) return reply(fail("You're not in a lobby."));
      const text = cleanText(p.text, CHAT_MAX_LEN);
      if (!text) return reply(fail('Type a message first.'));
      const now = Date.now();
      c.member.chatTimes = c.member.chatTimes.filter((t) => now - t < 5000);
      if (c.member.chatTimes.length >= 6) return reply(fail("You're sending messages too fast."));
      c.member.chatTimes.push(now);
      this.pushChat(c.lobby, { kind: 'chat', from: c.member.id, name: c.member.name, color: c.member.color, text });
      reply({ ok: true });
    });

    const gameAction = (event: string, fn: (g: Game, m: Member, p: Record<string, unknown>) => string | null) => {
      on(event, (p, reply) => {
        const c = ctx();
        if (!c || !c.lobby.game) return reply(fail('No game is running.'));
        const before = c.lobby.game.standings.length;
        const err = fn(c.lobby.game, c.member, p);
        if (err) return reply(fail(err));
        reply({ ok: true });
        this.announce(c.lobby, before);
        this.afterChange(c.lobby);
      });
    };
    gameAction('game:play', (g, m, p) => g.play(m.id, p as unknown as PlayAction));
    gameAction('game:wrench', (g, m, p) => g.useWrench(m.id, Number(p.x), Number(p.y)));
    gameAction('game:discard', (g, m, p) => g.discardCard(m.id, String(p.cardId ?? '')));
    gameAction('game:pass', (g, m) => g.pass(m.id));

    socket.on('disconnect', () => {
      const c = ctx();
      if (!c) return;
      const { lobby, member } = c;
      if (member.socketId !== socket.id) return;
      member.connected = false;
      member.socketId = null;
      if (lobby.phase === 'playing' && lobby.game?.isActive(member.id)) this.system(lobby, `${member.name} disconnected.`);
      if (lobby.hostId === member.id && !lobby.hostTimer) {
        lobby.hostTimer = setTimeout(() => {
          lobby.hostTimer = null;
          const host = lobby.member(lobby.hostId);
          if (host && !host.connected) this.handOffHost(lobby);
        }, HOST_HANDOFF_MS);
      }
      if (!lobby.members.some((m) => m.connected) && !lobby.emptyTimer) {
        lobby.emptyTimer = setTimeout(() => this.closeLobby(lobby), EMPTY_LOBBY_MS);
      }
      this.afterChange(lobby);
    });
  }

  // ------------------------------------------------------------ helpers

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LEN; i++) code += CODE_CHARS[randomInt(CODE_CHARS.length)];
      if (!this.lobbies.has(code)) return code;
    }
  }

  private addMember(lobby: Lobby, name: string): Member {
    let unique = name;
    for (let n = 2; lobby.members.some((m) => m.name.toLowerCase() === unique.toLowerCase()); n++) {
      unique = `${name.slice(0, 13)} ${n}`;
    }
    const used = new Set(lobby.members.map((m) => m.color));
    if (lobby.game) for (const s of lobby.game.seats.values()) used.add(s.color);
    const color = COLORS.find((c) => !used.has(c)) ?? COLORS[lobby.members.length % COLORS.length];
    const m: Member = {
      id: randomUUID().slice(0, 8),
      token: randomUUID(),
      name: unique,
      color,
      socketId: null,
      connected: false,
      bench: false,
      chatTimes: [],
    };
    lobby.members.push(m);
    return m;
  }

  private removeMember(lobby: Lobby, member: Member, why: 'left' | 'kicked') {
    lobby.members = lobby.members.filter((m) => m !== member);
    if (lobby.game?.seats.has(member.id)) {
      const before = lobby.game.standings.length;
      lobby.game.removePlayer(member.id);
      this.announce(lobby, before);
    }
    if (!lobby.members.length) return this.closeLobby(lobby);
    if (lobby.hostId === member.id) this.handOffHost(lobby);
    this.system(lobby, why === 'kicked' ? `${member.name} was removed by the host.` : `${member.name} left.`);
    this.afterChange(lobby);
  }

  private handOffHost(lobby: Lobby) {
    const next =
      lobby.members.find((m) => m.connected && m.id !== lobby.hostId) ?? lobby.members.find((m) => m.id !== lobby.hostId);
    if (!next) return;
    lobby.hostId = next.id;
    this.system(lobby, `${next.name} is now the host.`);
    this.broadcast(lobby);
  }

  private closeLobby(lobby: Lobby) {
    this.clearSkip(lobby);
    if (lobby.hostTimer) clearTimeout(lobby.hostTimer);
    if (lobby.emptyTimer) clearTimeout(lobby.emptyTimer);
    this.lobbies.delete(lobby.code);
  }

  private pushChat(lobby: Lobby, m: Omit<ChatMsg, 'id' | 'ts'>) {
    const msg: ChatMsg = { ...m, id: ++lobby.chatSeq, ts: Date.now() };
    lobby.chat.push(msg);
    if (lobby.chat.length > CHAT_KEEP) lobby.chat = lobby.chat.slice(-CHAT_KEEP);
    this.io.to(lobby.code).emit('chat', msg);
  }

  private system(lobby: Lobby, text: string) {
    this.pushChat(lobby, { kind: 'system', from: null, name: '', color: '', text });
  }

  private event(lobby: Lobby, text: string) {
    this.pushChat(lobby, { kind: 'event', from: null, name: '', color: '', text });
  }

  /** Post finishes and the final result to chat. */
  private announce(lobby: Lobby, before: number) {
    const g = lobby.game;
    if (!g) return;
    if (g.over && g.stalled && !lobby.announced) this.event(lobby, 'Out of pipe: nobody can add to their pipeline any more. The remaining places go by pipeline length.');
    for (let i = before; i < g.standings.length; i++) this.event(lobby, `${g.name(g.standings[i])} finished ${ordinal(i + 1)}.`);
    if (g.over && !lobby.announced) {
      lobby.announced = true;
      this.event(lobby, 'Game over.');
    }
  }

  private afterChange(lobby: Lobby) {
    const g = lobby.game;
    const cur = g && !g.over ? g.current() : null;
    const m = lobby.member(cur);
    if (cur && (!m || !m.connected)) {
      if (lobby.skipFor !== cur || !lobby.skipTimer) {
        this.clearSkip(lobby);
        lobby.skipFor = cur;
        lobby.skipDeadline = Date.now() + SKIP_MS;
        lobby.skipTimer = setTimeout(() => {
          lobby.skipTimer = null;
          if (lobby.game === g && g && g.current() === cur) {
            const before = g.standings.length;
            g.pass(cur, true);
            this.announce(lobby, before);
          }
          lobby.skipFor = null;
          this.afterChange(lobby);
        }, SKIP_MS);
      }
    } else {
      this.clearSkip(lobby);
    }
    this.broadcast(lobby);
  }

  private clearSkip(lobby: Lobby) {
    if (lobby.skipTimer) clearTimeout(lobby.skipTimer);
    lobby.skipTimer = null;
    lobby.skipFor = null;
    lobby.skipDeadline = null;
  }

  private broadcast(lobby: Lobby) {
    for (const m of lobby.members) {
      if (m.socketId) this.io.to(m.socketId).emit('state', this.view(lobby, m));
    }
  }

  private view(lobby: Lobby, m: Member): LobbyView {
    return {
      code: lobby.code,
      you: m.id,
      hostId: lobby.hostId,
      maxPlayers: lobby.maxPlayers,
      minLength: lobby.minLength,
      phase: lobby.phase,
      members: lobby.members.map((x) => ({
        id: x.id,
        name: x.name,
        color: x.color,
        connected: x.connected,
        isHost: x.id === lobby.hostId,
        spectator: !lobby.isPlayer(x),
      })),
      game: lobby.game ? lobby.game.view(m.id, (id) => lobby.member(id)?.connected ?? false, lobby.skipDeadline) : null,
    };
  }
}
