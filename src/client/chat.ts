// Crew chat, shared by the lobby and game screens (the element moves between them).

import type { ChatMsg } from '../shared/types';
import { clear, h } from './dom';
import { sfx } from './sound';
import { toast } from './ui';

export class ChatPanel {
  readonly el: HTMLElement;
  private list: HTMLElement;
  private input: HTMLInputElement;
  private seen = new Set<number>();
  private me = '';

  constructor(private send: (text: string) => Promise<string | null>) {
    this.list = h('div', { class: 'chat-list', 'aria-live': 'polite' });
    this.input = h('input', {
      class: 'input',
      maxlength: 300,
      placeholder: 'Message…',
      autocomplete: 'off',
    });
    const form = h(
      'form',
      {
        class: 'chat-form',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          const text = this.input.value.trim();
          if (!text) return;
          this.input.value = '';
          const err = await this.send(text);
          if (err) {
            toast(err, 'bad');
            this.input.value = text;
          }
        },
      },
      this.input,
      h('button', { class: 'btn small water', type: 'submit' }, 'Send'),
    );
    this.el = h('section', { class: 'panel chat' }, h('h2', { class: 'plate' }, 'Chat'), this.list, form);
  }

  setMe(id: string) {
    this.me = id;
  }

  setHistory(msgs: ChatMsg[]) {
    clear(this.list);
    this.seen.clear();
    msgs.forEach((m) => this.add(m, true));
    this.list.scrollTop = this.list.scrollHeight;
  }

  add(m: ChatMsg, quiet = false) {
    if (this.seen.has(m.id)) return;
    this.seen.add(m.id);
    const nearBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 60;
    const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const el =
      m.kind === 'chat'
        ? h(
            'div',
            { class: `msg msg-chat${m.from === this.me ? ' mine' : ''}`, title: time },
            h('span', { class: 'who', style: { color: m.color } }, m.name),
            h('span', { class: 'text' }, m.text),
          )
        : h('div', { class: `msg msg-${m.kind}`, title: time }, m.text);
    this.list.append(el);
    while (this.list.children.length > 200) this.list.firstElementChild?.remove();
    if (nearBottom || m.from === this.me) this.list.scrollTop = this.list.scrollHeight;
    if (!quiet && m.kind === 'chat' && m.from !== this.me) sfx.chat();
  }
}
