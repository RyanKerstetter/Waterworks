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

export function showRules(minLength?: number) {
  const card = (k: Parameters<typeof cardSVG>[0]) => h('div', { class: 'rules-card', html: cardSVG(k, minLength ?? 8) });
  const need = minLength ? `${minLength} pipe cards` : 'the standard number of pipe cards (15 for 2 players, 12 for 3, 10 for 4, 8 for 5 or more)';
  const content = h(
    'div',
    { class: 'rules' },
    h('h2', { class: 'plate' }, 'How to play'),
    h('p', { class: 'lead' }, 'Be the first to build a complete, leak-free pipeline from your spigot to your spout. Water leaves the spigot to the right.'),
    h('div', { class: 'rules-cards' }, card('copper_straight_h'), card('lead_elbow_a'), card('lead_tee'), card('copper_cap'), card('leaky_straight_v'), card('spout')),
    h('h3', null, 'The cards'),
    h(
      'ul',
      null,
      h('li', null, h('b', null, 'Copper '), 'never leaks. ', h('b', null, 'Lead '), 'can be leaked on. ', h('b', null, 'Leaky '), 'cards are lead pipes that already leak.'),
      h('li', null, 'Cards always stay upright. They can be turned end for end, nothing else: a straight is either across or up and down, each elbow always bends its own way, and a T is upright or upside down.'),
      h('li', null, 'Pipes must join properly, and no card may be played that makes a pipeline impossible to finish: for example, leading into a walled-in corner where it can never turn to face the spout, or one too small for the length needed. Only spots that keep a way to win light up.'),
    ),
    h('h3', null, 'Your turn'),
    h('p', null, 'You draw up to 6 cards at the start of your turn. Then play one card (you are back to 5):'),
    h(
      'ul',
      null,
      h('li', null, h('b', null, 'Lay a copper or lead pipe '), 'on an open end of your own pipeline.'),
      h('li', null, h('b', null, 'Play a leak '), "on an opponent's pipeline: on an open end, or on top of their last card if it is lead of exactly the same shape (never on copper). A pipeline can only have one exposed leak at a time."),
      h('li', null, h('b', null, 'Repair your leak '), 'by laying a copper or lead card of the same shape on top of it, or by moving one of your 2 wrenches onto it and then discarding. A repaired pipe can never be damaged again. Until the leak is fixed you cannot add to your pipeline, except to cap an end of a leaky T.'),
      h('li', null, h('b', null, 'Cap an open end. '), "A cap closes every open end pointing into its square. Every T needs one end capped before you finish. Caps don't count toward the length, and you can't cap your last open end."),
      h('li', null, h('b', null, 'Place your spout '), `once you have ${need} in a continuous line, no leaks, and no other open ends. The spout takes water from the left and pours down.`),
      h('li', null, h('b', null, 'Discard a card.')),
    ),
    h('h3', null, 'Controls'),
    h(
      'ul',
      null,
      h('li', null, 'Click a card to select it, then click a highlighted spot to play it. You can also drag it. On a phone, tap a spot to preview, then tap it again to place.'),
      h('li', null, 'Turn a card end for end with the Rotate button, ', h('kbd', null, 'R'), ' or right-click. ', h('kbd', null, 'Esc'), ' or tapping empty board cancels.'),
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
