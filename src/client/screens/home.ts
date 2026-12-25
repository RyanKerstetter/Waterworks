// Title screen: name, create a lobby, or join one by code / shared link.

import { DEFAULT_LENGTH, LENGTH_OPTIONS, lengthLabel, MAX_PLAYERS, MIN_PLAYERS } from '../../shared/rules';
import { h } from '../dom';
import type { Result } from '../net';
import { showRules, toast } from '../ui';

export interface HomeActions {
  create(name: string, maxPlayers: number, minLength: number): Promise<Result>;
  join(code: string, name: string): Promise<Result>;
  dismissInvite(): void;
}

export const savedName = () => localStorage.getItem('waterworks.name') ?? '';

export function segmented(
  values: number[],
  initial: number,
  onPick: (v: number) => void,
  disabled = (_v: number) => false,
  label = (v: number) => String(v),
) {
  const wrap = h('div', { class: 'seg', role: 'radiogroup' });
  const buttons = values.map((v) =>
    h(
      'button',
      {
        type: 'button',
        class: v === initial ? 'on' : '',
        disabled: disabled(v),
        onclick: () => {
          if (v === initial) return;
          buttons.forEach((b, i) => b.classList.toggle('on', values[i] === v));
          initial = v;
          onPick(v);
        },
      },
      label(v),
    ),
  );
  wrap.append(...buttons);
  return wrap;
}

export class HomeScreen {
  readonly kind = 'home';
  readonly el: HTMLElement;

  constructor(actions: HomeActions, inviteCode: string | null) {
    let maxPlayers = 4;
    let minLength = DEFAULT_LENGTH;
    let busy = false;

    const nameInput = h('input', { class: 'input big', maxlength: 16, placeholder: 'Your name', value: savedName(), autocomplete: 'nickname' });
    const codeInput = h('input', {
      class: 'input big code-input',
      maxlength: 5,
      placeholder: 'CODE',
      value: inviteCode ?? '',
      autocomplete: 'off',
      spellcheck: false,
      oninput: () => (codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '')),
    });

    const needName = (): string | null => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.classList.remove('shake');
        void nameInput.offsetWidth;
        nameInput.classList.add('shake');
        nameInput.focus();
        toast('Enter a name first.', 'bad');
        return null;
      }
      localStorage.setItem('waterworks.name', name);
      return name;
    };

    const run = async (fn: () => Promise<Result>) => {
      if (busy) return;
      busy = true;
      this.el.classList.add('busy');
      const r = await fn();
      busy = false;
      this.el.classList.remove('busy');
      if (!r.ok) toast(r.error, 'bad', 4500);
    };

    const create = () => {
      const name = needName();
      if (name) void run(() => actions.create(name, maxPlayers, minLength));
    };
    const join = () => {
      const name = needName();
      if (!name) return;
      const code = codeInput.value.trim();
      if (code.length < 5) {
        toast('Lobby codes are 5 characters.', 'bad');
        codeInput.focus();
        return;
      }
      void run(() => actions.join(code, name));
    };

    const logo = h('div', { class: 'logo' }, h('h1', null, 'WATERWORKS'));
    const nameRow = h('label', { class: 'field' }, h('span', { class: 'label' }, 'Name'), nameInput);

    let body: HTMLElement;
    if (inviteCode) {
      body = h(
        'div',
        { class: 'home-panels single' },
        h(
          'section',
          { class: 'panel home-card invite' },
          h('h2', { class: 'plate' }, 'Join lobby'),
          h('div', { class: 'code-plate big' }, inviteCode),
          nameRow,
          h('button', { class: 'btn water wide', onclick: join }, 'Join'),
          h('button', { class: 'btn plain small', onclick: () => actions.dismissInvite() }, 'Back to main menu'),
        ),
      );
      nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && join());
    } else {
      body = h(
        'div',
        { class: 'home-panels' },
        h(
          'section',
          { class: 'panel home-card' },
          h('h2', { class: 'plate' }, 'Create lobby'),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'label' }, 'Players'),
            segmented(
              Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => i + MIN_PLAYERS),
              maxPlayers,
              (v) => (maxPlayers = v),
            ),
          ),
          h('div', { class: 'field' }, h('span', { class: 'label' }, 'Pipeline length'), segmented(LENGTH_OPTIONS, minLength, (v) => (minLength = v), undefined, lengthLabel)),
          h('button', { class: 'btn wide', onclick: create }, 'Create lobby'),
        ),
        h(
          'section',
          { class: 'panel home-card' },
          h('h2', { class: 'plate' }, 'Join lobby'),
          h('label', { class: 'field' }, h('span', { class: 'label' }, 'Lobby code'), codeInput),
          h('button', { class: 'btn water wide', onclick: join }, 'Join'),
        ),
      );
      codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && join());
    }

    this.el = h(
      'div',
      { class: 'screen home' },
      logo,
      inviteCode ? null : h('div', { class: 'name-wrap' }, nameRow),
      body,
      h('div', { class: 'home-foot' }, h('button', { class: 'btn steel small', onclick: () => showRules() }, 'How to play')),
    );
    setTimeout(() => (!nameInput.value ? nameInput.focus() : null), 50);
  }

  update() {}
}
