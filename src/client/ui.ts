// Toasts, dialogs and the rules sheet.

import { cardSVG, ICON } from './art';
import { h } from './dom';

export type ToastKind = 'info' | 'good' | 'bad' | 'water';

export function toast(text: string, kind: ToastKind = 'info', ms = 3200) {
  let host = document.getElementById('toasts');
  if (!host) {
    host = h('div', { id: 'toasts' });
    document.body.append(host);
  }
  const el = h('div', { class: `toast toast-${kind}` }, text);
  host.append(el);
  while (host.children.length > 4) host.firstElementChild?.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 400);
  }, ms);
}

export function connectionBanner(show: boolean) {
  let el = document.getElementById('conn-banner');
  if (show && !el) {
    el = h('div', { id: 'conn-banner' }, 'Lost the connection to the workshop. Reconnecting…');
    document.body.append(el);
  } else if (!show && el) el.remove();
}

function modal(content: HTMLElement, opts: { wide?: boolean; onClose?: () => void } = {}): () => void {
  const close = () => {
    backdrop.remove();
    window.removeEventListener('keydown', onKey);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const backdrop = h(
    'div',
    {
      class: 'modal-backdrop',
      onpointerdown: (e: PointerEvent) => {
        if (e.target === backdrop) close();
      },
    },
    h('div', { class: `modal panel${opts.wide ? ' wide' : ''}` }, content),
  );
  document.body.append(backdrop);
  window.addEventListener('keydown', onKey);
  return close;
}

export function confirmDialog(title: string, body: string, okLabel = 'Do it'): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v: boolean) => {
      if (answered) return;
      answered = true;
      close();
      resolve(v);
    };
    const content = h(
      'div',
      { class: 'confirm' },
      h('h2', { class: 'plate' }, title),
      h('p', null, body),
      h(
        'div',
        { class: 'row end' },
        h('button', { class: 'btn steel', onclick: () => answer(false) }, 'Cancel'),
        h('button', { class: 'btn', onclick: () => answer(true) }, okLabel),
      ),
    );
    const close = modal(content, { onClose: () => answer(false) });
  });
}

export function showRules(minLength = 8) {
  const card = (k: Parameters<typeof cardSVG>[0]) => h('div', { class: 'rules-card', html: cardSVG(k, minLength) });
  const content = h(
    'div',
    { class: 'rules' },
    h('h2', { class: 'plate' }, 'How to play'),
    h('p', { class: 'lead' }, 'Build a pipeline from your spigot to your spout before everyone else. Water leaves the spigot to the right.'),
    h('div', { class: 'rules-cards' }, card('straight'), card('elbow'), card('tee'), card('cross'), card('leaky_elbow'), card('spout')),
    h('h3', null, 'Your turn'),
    h('p', null, 'Draw a card at the start of your turn (this happens automatically). Then do one of these:'),
    h(
      'ul',
      null,
      h('li', null, h('b', null, 'Lay a pipe. '), 'It must connect to an open end of your pipeline, and every side touching another pipe must line up.'),
      h('li', null, h('b', null, 'Play a leak. '), "Click a player to see their board, then place a leaky pipe on the end of their pipeline or on top of one of their pipes. Nothing can be built past a leak until it's fixed."),
      h('li', null, h('b', null, 'Use a wrench, then discard. '), 'You start with 2 wrenches sitting on your spigot. Move one onto a leak in your pipeline to fix it, then discard a card to end your turn.'),
      h('li', null, h('b', null, 'Remove a pipe. '), 'Click the bolt on one of your pipes. Anything cut off from your spigot comes off too.'),
      h('li', null, h('b', null, 'Place your spout. '), `Your pipeline must have no leaks and a main line (shortest route from spigot to spout) of at least ${minLength}. The spout takes water from the left, so it attaches to an end pointing right.`),
      h('li', null, h('b', null, 'Discard a card.')),
    ),
    h('h3', null, 'Controls'),
    h(
      'ul',
      null,
      h('li', null, 'Click a card to select it, then click a highlighted spot to play it. You can also drag it. On a phone, tap a spot to preview, then tap it again to place.'),
      h('li', null, 'Rotate with the Rotate button, ', h('kbd', null, 'R'), ' or right-click. ', h('kbd', null, 'Esc'), ' or tapping empty board cancels.'),
      h('li', null, 'Drag the board to pan; pinch or scroll to zoom. Each board remembers where you left it, and Spigot takes you back to the start.'),
      h('li', null, 'Finished players keep watching. The game ends when one player is left.'),
    ),
    h('div', { class: 'row end' }, h('button', { class: 'btn water', onclick: () => close() }, 'Got it')),
  );
  const close = modal(content, { wide: true });
}

export const iconButton = (icon: string, title: string, onclick: () => void, cls = '') =>
  h('button', { class: `icon-btn ${cls}`, title, 'aria-label': title, html: icon, onclick });

export { ICON };
