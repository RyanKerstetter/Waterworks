import './styles.css';
import type { ChatMsg, LobbyView } from '../shared/types';
import { installDefs } from './art';
import { ChatPanel } from './chat';
import { call, socket } from './net';
import { GameScreen } from './screens/game';
import { HomeScreen, savedName } from './screens/home';
import { LobbyScreen } from './screens/lobby';
import { unlockAudio } from './sound';
import { connectionBanner, toast } from './ui';

installDefs();
unlockAudio();

const root = document.getElementById('app')!;

// ---------------------------------------------------------------- session
// sessionStorage is per tab, so several tabs can hold different seats for testing,
// while a refresh keeps your seat.

interface Session {
  code: string;
  token: string;
}
const SESSION_KEY = 'waterworks.session';
const session = {
  load(): Session | null {
    try {
      return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  save(s: Session) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  },
  clear() {
    sessionStorage.removeItem(SESSION_KEY);
  },
};

// ---------------------------------------------------------------- invite links
// While you're in a workshop the address bar shows ?lobby=CODE, so copying it
// and sending it to a friend brings them straight in.

function readInvite(): string | null {
  const p = new URLSearchParams(location.search);
  const raw = (p.get('lobby') ?? p.get('join') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  return raw.length === 5 ? raw : null;
}

function setAddress(code: string | null) {
  const want = code ? `/?lobby=${code}` : '/';
  if (location.pathname + location.search !== want) history.replaceState(null, '', want);
}

let invite = readInvite();
let autoJoinTried = false;

// ---------------------------------------------------------------- app state

let view: LobbyView | null = null;

interface Screen {
  kind: string;
  el: HTMLElement;
  update(v: LobbyView | null): void;
  destroy?(): void;
}
let screen: Screen | null = null;

const chat = new ChatPanel(async (text) => {
  const r = await call('chat:send', { text });
  return r.ok ? null : r.error;
});

type JoinResult = Awaited<ReturnType<typeof call<{ code: string; token: string }>>>;

const actions = {
  async create(name: string, maxPlayers: number, minLength: number) {
    const r: JoinResult = await call('lobby:create', { name, maxPlayers, minLength });
    if (r.ok) session.save({ code: r.code, token: r.token });
    return r;
  },
  async join(code: string, name: string) {
    const r: JoinResult = await call('lobby:join', { code, name });
    if (r.ok) {
      session.save({ code: r.code, token: r.token });
      invite = null;
    }
    return r;
  },
  dismissInvite() {
    invite = null;
    setAddress(null);
    render(true);
  },
  async leave() {
    await call('lobby:leave');
    session.clear();
    invite = null;
    view = null;
    render();
  },
};

function render(force = false) {
  const kind = !view ? 'home' : view.phase === 'lobby' ? 'lobby' : 'game';
  if (force || !screen || screen.kind !== kind) {
    screen?.destroy?.();
    root.replaceChildren();
    screen =
      kind === 'home'
        ? new HomeScreen(actions, invite)
        : kind === 'lobby'
          ? new LobbyScreen(chat, actions)
          : new GameScreen(chat, actions);
    root.append(screen.el);
  }
  screen.update(view);
  setAddress(view ? view.code : invite);
  document.title = view ? `Waterworks · ${view.code}` : 'Waterworks · a pipe-laying card game';
}

// ---------------------------------------------------------------- socket

socket.on('state', (v: LobbyView) => {
  view = v;
  chat.setMe(v.you);
  render();
});
socket.on('chat:history', (msgs: ChatMsg[]) => chat.setHistory(msgs));
socket.on('chat', (m: ChatMsg) => chat.add(m));
socket.on('kicked', (p: { reason?: string }) => {
  session.clear();
  view = null;
  invite = null;
  render(true);
  toast(p?.reason ?? 'You were removed from the workshop.', 'bad', 5000);
});

socket.on('connect', async () => {
  connectionBanner(false);
  const s = session.load();
  // Reclaim our seat after a refresh or a dropped connection.
  if (s && (!invite || s.code === invite)) {
    const r = await call('lobby:rejoin', s);
    if (r.ok) return;
    session.clear();
    if (view) {
      view = null;
      render(true);
    }
    if (!invite) {
      toast(r.error, 'bad');
      return;
    }
  }
  // Arrived via an invite link with a name we remember: walk right in.
  const name = savedName();
  if (invite && !view && name && !autoJoinTried) {
    autoJoinTried = true;
    const code = invite;
    const r = await actions.join(code, name);
    if (!r.ok) {
      toast(r.error, 'bad', 5000);
      invite = null;
      render(true);
    }
  }
});

socket.on('disconnect', () => connectionBanner(true));

render();
