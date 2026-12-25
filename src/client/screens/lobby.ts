// Pre-game lobby: players, settings, chat. The lobby code sits in the header.

import type { LobbyView } from '../../shared/types';
import { effectiveLength, LENGTH_OPTIONS, lengthLabel, MAX_PLAYERS, MIN_PLAYERS } from '../../shared/rules';
import { ICON, tileSVG } from '../art';
import type { ChatPanel } from '../chat';
import { clear, copyText, h } from '../dom';
import { call } from '../net';
import { confirmDialog, showRules, toast } from '../ui';
import { segmented } from './home';

export interface LobbyActions {
  leave(): Promise<void>;
}

/** Small "Code ABCDE" chip; click copies the code. */
export function codeChip(): { el: HTMLButtonElement; set(code: string): void } {
  let code = '';
  const label = h('b');
  const el = h(
    'button',
    {
      class: 'code-chip',
      title: 'Copy lobby code',
      onclick: async () => {
        if (await copyText(code)) toast('Code copied.', 'good', 1600);
      },
    },
    'Code ',
    label,
    h('span', { html: ICON.copy }),
  );
  return {
    el,
    set(c: string) {
      code = c;
      label.textContent = c;
    },
  };
}

export class LobbyScreen {
  readonly kind = 'lobby';
  readonly el: HTMLElement;
  private players = h('div', { class: 'crew' });
  private settings = h('div', { class: 'settings' });
  private startArea = h('div', { class: 'start-area' });
  private chip = codeChip();
  private v!: LobbyView;

  constructor(
    chat: ChatPanel,
    private actions: LobbyActions,
  ) {
    this.el = h(
      'div',
      { class: 'screen lobby' },
      h(
        'header',
        { class: 'lobby-head' },
        h('h1', { class: 'brand-title' }, 'WATERWORKS'),
        this.chip.el,
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn steel small', onclick: () => showRules(this.v ? effectiveLength(this.v.minLength, Math.max(2, this.v.members.filter((m) => !m.spectator).length)) : undefined) }, 'How to play'),
        h(
          'button',
          {
            class: 'btn steel small',
            onclick: async () => {
              if (await confirmDialog('Leave the lobby?', 'You can rejoin with the code while the lobby is open.', 'Leave')) await this.actions.leave();
            },
          },
          'Leave',
        ),
      ),
      h(
        'div',
        { class: 'lobby-body' },
        h(
          'div',
          { class: 'lobby-main' },
          h('section', { class: 'panel crew-panel' }, h('h2', { class: 'plate' }, 'Players'), this.players),
          h('section', { class: 'panel settings-panel' }, h('h2', { class: 'plate' }, 'Settings'), this.settings, this.startArea),
        ),
        h('div', { class: 'lobby-side' }, chat.el),
      ),
    );
  }

  update(v: LobbyView | null) {
    if (!v) return;
    this.v = v;
    this.chip.set(v.code);
    this.renderPlayers();
    this.renderSettings();
  }

  private renderPlayers() {
    const v = this.v;
    const amHost = v.hostId === v.you;
    clear(this.players);
    const seated = v.members.filter((m) => !m.spectator);
    const watching = v.members.filter((m) => m.spectator);
    const free = seated.length < v.maxPlayers;
    const seat = async (id: string, seated: boolean) => {
      const r = await call('lobby:seat', { id, seated });
      if (!r.ok) toast(r.error, 'bad');
    };
    const kick = (m: LobbyView['members'][number]) =>
      h('button', {
        class: 'icon-btn kick',
        title: `Kick ${m.name} from the lobby`,
        html: ICON.door,
        onclick: async () => {
          if (await confirmDialog(`Kick ${m.name}?`, 'They will be removed from the lobby.', 'Kick')) {
            const r = await call('lobby:kick', { id: m.id });
            if (!r.ok) toast(r.error, 'bad');
          }
        },
      });
    const row = (m: LobbyView['members'][number], controls: (HTMLElement | null)[]) =>
      h(
        'div',
        { class: `crew-slot${m.connected ? '' : ' offline'}${m.id === v.you ? ' me' : ''}${m.spectator ? ' watcher' : ''}` },
        h('div', { class: 'slot-valve', html: tileSVG({ shape: 'valve', rot: 0 }, { color: m.color, square: true }) }),
        h(
          'div',
          { class: 'slot-name' },
          h('span', { class: 'nm', style: { color: m.color } }, m.name),
          m.id === v.you ? h('span', { class: 'tag' }, 'you') : null,
          m.isHost ? h('span', { class: 'tag host', html: `${ICON.crown} host` }) : null,
          !m.connected ? h('span', { class: 'tag off' }, 'away') : null,
        ),
        ...controls.filter((c): c is HTMLElement => !!c),
      );

    for (let i = 0; i < v.maxPlayers; i++) {
      const m = seated[i];
      if (!m) {
        this.players.append(h('div', { class: 'crew-slot empty' }, h('div', { class: 'slot-valve empty' }), h('span', null, 'Open slot')));
        continue;
      }
      this.players.append(
        row(m, [
          amHost ? h('button', { class: 'btn small steel', title: 'Move to spectators', onclick: () => seat(m.id, false) }, 'Remove') : null,
          amHost && m.id !== v.you ? kick(m) : null,
        ]),
      );
    }
    if (!watching.length) return;
    this.players.append(h('div', { class: 'label spectator-label' }, 'Spectators'));
    for (const m of watching) {
      this.players.append(
        row(m, [
          amHost
            ? h('button', { class: 'btn small water', disabled: !free, title: free ? 'Add to the game' : 'No free slots', onclick: () => seat(m.id, true) }, 'Add')
            : null,
          amHost && m.id !== v.you ? kick(m) : null,
        ]),
      );
    }
  }

  private renderSettings() {
    const v = this.v;
    const amHost = v.hostId === v.you;
    const set = async (patch: Record<string, number>) => {
      const r = await call('lobby:settings', patch);
      if (!r.ok) toast(r.error, 'bad');
    };
    clear(this.settings);
    this.settings.append(
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'label' }, 'Players'),
        segmented(
          Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => i + MIN_PLAYERS),
          v.maxPlayers,
          (n) => set({ maxPlayers: n }),
          (n) => !amHost || n < v.members.filter((m) => !m.spectator).length,
        ),
      ),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'label' }, 'Pipeline length'),
        segmented(LENGTH_OPTIONS, v.minLength, (n) => set({ minLength: n }), () => !amHost, lengthLabel),
      ),
    );

    clear(this.startArea);
    const players = v.members.filter((m) => !m.spectator).length;
    if (amHost) {
      const btn = h(
        'button',
        {
          class: 'btn water wide start-btn',
          disabled: players < MIN_PLAYERS,
          onclick: async () => {
            btn.disabled = true;
            const r = await call('lobby:start');
            if (!r.ok) {
              toast(r.error, 'bad');
              btn.disabled = false;
            }
          },
        },
        'Start game',
      );
      this.startArea.append(btn);
      if (players < MIN_PLAYERS) this.startArea.append(h('p', { class: 'hint center' }, 'Need at least 2 players.'));
    } else {
      const host = v.members.find((m) => m.isHost);
      this.startArea.append(h('div', { class: 'waiting' }, `Waiting for ${host?.name ?? 'the host'} to start…`));
    }
  }
}
