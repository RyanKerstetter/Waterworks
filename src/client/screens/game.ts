// The game table. The board is an unbounded, pannable map that fills the window;
// players, scoreboard, chat and your hand float on top of it.
// Click a card (or a wrench) to select it, then click a highlighted spot. Dragging works too.

import type { CardKind, GameView, LobbyView, PlayerView, PlayKind } from '../../shared/types';
import {
  boardBounds,
  CARD_INFO,
  findTargets,
  isBlocking,
  isLeakCard,
  key,
  makeTile,
  ordinal,
  parseKey,
  socketCells,
  SPOUT_ID,
  VALVE_KEY,
} from '../../shared/rules';
import { cardBackSVG, cardSVG, ICON, miniBoardSVG, tileSVG, wrenchSVG } from '../art';
import type { ChatPanel } from '../chat';
import { clear, h } from '../dom';
import { call } from '../net';
import { isMuted, sfx, toggleMute } from '../sound';
import { confirmDialog, showRules, toast } from '../ui';
import { codeChip } from './lobby';

export interface GameActions {
  leave(): Promise<void>;
}

// World units per cell: the same 5:7 shape as a card in the hand.
const CELL_W = 100;
const CELL_H = 140;
const WRENCH_ID = 'WRENCH';

interface Sel {
  id: string; // card id, SPOUT_ID or WRENCH_ID
  kind: PlayKind;
}

interface Press {
  sel: Sel;
  el: HTMLElement;
  x: number;
  y: number;
  pointerId: number;
  dragging: boolean;
  float: HTMLElement | null;
}

interface Cam {
  x: number;
  y: number;
  zoom: number;
}

export class GameScreen {
  readonly kind = 'game';
  readonly el: HTMLElement;

  private v!: LobbyView;
  private g!: GameView;
  private viewing = '';
  private sel: Sel | null = null;
  private targets = new Map<string, number[]>();
  private chosen = new Map<string, number>();
  private pref = 0;
  private hover: string | null = null;
  private overDiscard = false;
  private press: Press | null = null;
  private pan: { id: number; sx: number; sy: number; cx: number; cy: number; moved: boolean } | null = null;
  private pending: LobbyView | null = null;
  private hiddenCard: string | null = null;
  private inflight = false;
  private seenMove = -1;
  private poppedMove = -1;
  private lastCurrent: string | null = null;
  private prevHand = new Set<string>();
  private overlayHidden = false;
  private cam: Cam = { x: 0, y: 0, zoom: 0.8 };
  private cams = new Map<string, Cam>();
  private timer: number;
  private lastWheel = 0;
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; zoom: number; mx: number; my: number; camx: number; camy: number } | null = null;
  private rotateBtn: HTMLButtonElement;

  private viewport = h('div', { class: 'viewport' });
  private grid = h('canvas', { class: 'grid' });
  private gridSizer = new ResizeObserver(() => this.drawGrid());
  private glideRaf = 0;
  private world = h('div', { class: 'world' });
  private tileLayer = h('div', { class: 'layer' });
  private markLayer = h('div', { class: 'layer marks' });
  private bannerEl = h('div', { class: 'turn-banner' });
  private chip = codeChip();
  private playersEl = h('div', { class: 'player-list' });
  private spectatorsEl = h('div', { class: 'spectators' });
  private scoresEl = h('div', { class: 'scores' });
  private viewLabel = h('div', { class: 'view-label' });
  private handEl = h('div', { class: 'hand' });
  private spoutEl = h('div', { class: 'spout-slot' });
  private drawEl = h('div', { class: 'pile draw-pile' });
  private discardEl = h('div', { class: 'pile discard-pile' });
  private overlayEl = h('div', { class: 'overlay', hidden: true });
  private soundBtn: HTMLButtonElement;
  private resultsBtn: HTMLButtonElement;
  private endBtn: HTMLButtonElement;

  constructor(
    chat: ChatPanel,
    private actions: GameActions,
  ) {
    this.world.append(this.tileLayer, this.markLayer);
    this.viewport.append(this.grid, this.world);
    this.gridSizer.observe(this.viewport);

    this.soundBtn = h('button', {
      class: 'icon-btn',
      title: 'Sound on/off',
      html: isMuted() ? ICON.mute : ICON.sound,
      onclick: () => (this.soundBtn.innerHTML = toggleMute() ? ICON.mute : ICON.sound),
    });
    this.resultsBtn = h(
      'button',
      {
        class: 'btn small water',
        onclick: () => {
          this.overlayHidden = false;
          this.renderOverlay();
          this.renderTop();
        },
      },
      'Results',
    );
    this.endBtn = h(
      'button',
      {
        class: 'btn small steel',
        onclick: async () => {
          if (await confirmDialog('End the game?', 'Everyone goes back to the lobby.', 'End game')) {
            const r = await call('lobby:return');
            if (!r.ok) toast(r.error, 'bad');
          }
        },
      },
      'End game',
    );

    // On phones the side panels are drawers; these buttons open them (one at a time).
    const drawerBtn = (label: string, cls: string, other: string) =>
      h(
        'button',
        {
          class: 'btn small steel mobile-only',
          onclick: () => {
            this.el.classList.remove(other);
            this.el.classList.toggle(cls);
          },
        },
        label,
      );
    const top = h(
      'header',
      { class: 'topbar' },
      h('div', { class: 'brand-title' }, 'WATERWORKS'),
      this.chip.el,
      this.bannerEl,
      h(
        'div',
        { class: 'top-actions' },
        drawerBtn('Players', 'show-left', 'show-right'),
        drawerBtn('Chat', 'show-right', 'show-left'),
        this.resultsBtn,
        this.endBtn,
        h('button', { class: 'icon-btn', title: 'How to play', html: ICON.help, onclick: () => showRules(this.g?.minLength) }),
        this.soundBtn,
        h('button', { class: 'icon-btn', title: 'Leave', html: ICON.door, onclick: () => this.leave() }),
      ),
    );

    this.drawEl.innerHTML = cardBackSVG();
    this.drawEl.append(h('span', { class: 'pile-count' }));
    this.discardEl.addEventListener('click', () => this.discardSelected());

    this.rotateBtn = h('button', { class: 'btn small water rotate-btn', hidden: true, onclick: () => this.rotate(1) }, h('span', { html: ICON.rotate }), ' Rotate');
    const zoomBar = h(
      'div',
      { class: 'zoom-bar' },
      this.rotateBtn,
      h('button', { class: 'btn small steel', title: 'Go back to the spigot', onclick: () => this.goToSpigot() }, 'Spigot'),
      h('button', { class: 'icon-btn small', title: 'Zoom in', onclick: () => this.zoomBy(1.2) }, '+'),
      h('button', { class: 'icon-btn small', title: 'Zoom out', onclick: () => this.zoomBy(1 / 1.2) }, '\u2212'),
    );

    this.el = h(
      'div',
      { class: 'screen game' },
      this.viewport,
      top,
      this.viewLabel,
      h('aside', { class: 'float-panel left panel' }, h('h2', { class: 'plate' }, 'Players'), this.playersEl, this.spectatorsEl),
      h('aside', { class: 'float-right' }, h('section', { class: 'panel scores-panel' }, h('h2', { class: 'plate' }, 'Scoreboard'), this.scoresEl), chat.el),
      h(
        'section',
        { class: 'tray' },
        h('div', { class: 'pile-slot' }, this.drawEl, h('div', { class: 'slot-label' }, 'Draw')),
        this.handEl,
        this.spoutEl,
        h('div', { class: 'pile-slot' }, this.discardEl, h('div', { class: 'slot-label' }, 'Discard')),
      ),
      zoomBar,
      this.overlayEl,
    );

    this.viewport.addEventListener('pointerdown', this.onViewDown);
    this.viewport.addEventListener('pointermove', this.onViewMove);
    this.viewport.addEventListener('pointerup', this.onViewUp);
    this.viewport.addEventListener('pointercancel', (e) => {
      this.pan = null;
      this.touches.delete(e.pointerId);
      if (this.touches.size < 2) this.pinch = null;
    });
    // Touch pointers "leave" after every lift; only a mouse leaving should clear the preview.
    this.viewport.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && this.setHover(null));
    this.viewport.addEventListener('wheel', this.onWheel, { passive: false });
    this.el.addEventListener('contextmenu', (e) => {
      if (this.sel) {
        e.preventDefault();
        this.rotate(1);
      }
    });
    window.addEventListener('keydown', this.onKey);
    this.timer = window.setInterval(() => this.g?.turnDeadline && this.renderTop(), 1000);
  }

  destroy() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.glideRaf);
    this.gridSizer.disconnect();
    window.removeEventListener('keydown', this.onKey);
    this.endPress();
  }

  // ------------------------------------------------------------ state

  update(v: LobbyView | null) {
    if (!v?.game) return;
    if (this.press?.dragging) {
      this.pending = v;
      return;
    }
    this.apply(v);
  }

  private apply(v: LobbyView) {
    const first = !this.g;
    this.v = v;
    this.g = v.game!;
    this.chip.set(v.code);
    if (!this.viewing || !this.g.boards[this.viewing]) this.viewing = this.isPlayer ? v.you : (this.g.current ?? this.g.order[0]);
    if (!this.inflight) this.hiddenCard = null;
    if (first) {
      this.seenMove = this.g.lastMove?.seq ?? 0;
      this.poppedMove = this.seenMove;
      this.lastCurrent = this.g.current;
      this.prevHand = new Set(this.g.hand.map((c) => c.id));
      requestAnimationFrame(() => this.centerOn(this.viewing, true));
      if (this.myTurn) sfx.turn();
    } else this.notify();
    // Keep a selection only while it is still usable.
    if (this.sel && !this.selValid(this.sel)) this.sel = null;
    this.computeTargets();
    this.renderAll();
    this.prevHand = new Set(this.g.hand.map((c) => c.id));
  }

  private notify() {
    const g = this.g;
    const lm = g.lastMove;
    if (lm && lm.seq > this.seenMove) {
      this.seenMove = lm.seq;
      if (lm.type === 'leak') {
        sfx.leak();
        if (lm.target === this.me) toast(`${this.pname(lm.actor)} put a leak in your pipeline.`, 'bad', 3500);
      } else if (lm.type === 'spout') {
        sfx.win();
        const place = this.player(lm.actor)?.place ?? 0;
        toast(lm.actor === this.me ? `You finished ${ordinal(place)}!` : `${this.pname(lm.actor)} finished ${ordinal(place)}.`, 'water', 4000);
      } else if (lm.type === 'wrench' || lm.type === 'repair') sfx.wrench();
      else if (lm.type === 'pipe') sfx.clank();
      else if (lm.type === 'discard') sfx.drip();
    }
    if (g.current !== this.lastCurrent) {
      this.lastCurrent = g.current;
      if (this.myTurn) sfx.turn();
    }
  }

  private get me() {
    return this.v.you;
  }
  private get isPlayer() {
    return this.g.order.includes(this.v.you);
  }
  private get myPlayer(): PlayerView | undefined {
    return this.player(this.me);
  }
  private get active() {
    const p = this.myPlayer;
    return !!p && !p.left && p.place == null;
  }
  private get myTurn() {
    return !this.g.over && this.g.current === this.me;
  }
  private get amHost() {
    return this.v.hostId === this.me;
  }
  private player(id: string | null | undefined): PlayerView | undefined {
    return id ? this.g.players.find((p) => p.id === id) : undefined;
  }
  private pname(id: string | null | undefined) {
    return this.player(id)?.name ?? 'Someone';
  }
  private closed(p: PlayerView) {
    return p.place != null || p.left;
  }

  private targetsOn(kind: PlayKind, id: string) {
    const p = this.player(id);
    if (!p) return new Map<string, number[]>();
    return findTargets(kind, this.g.boards[id], { own: id === this.me, minLength: this.g.minLength, closed: this.closed(p) });
  }

  private rivalsWithTargets(kind: PlayKind): PlayerView[] {
    return this.g.players
      .filter((p) => p.id !== this.me && !this.closed(p) && this.targetsOn(kind, p.id).size > 0)
      .sort((a, b) => b.reach - a.reach);
  }

  private selValid(s: Sel): boolean {
    if (!this.myTurn || !this.active) return false;
    if (s.kind === 'wrench') return !this.g.mustDiscard && (this.myPlayer?.wrenches ?? 0) > 0;
    if (s.id === SPOUT_ID) return !this.g.mustDiscard;
    return this.g.hand.some((c) => c.id === s.id);
  }

  // ------------------------------------------------------------ selection

  private select(s: Sel | null) {
    if (s && (this.sel?.id === s.id || !this.selValid(s))) s = null;
    this.sel = s;
    this.chosen.clear();
    this.hover = null;
    if (s && !this.g.mustDiscard) {
      if (isLeakCard(s.kind)) {
        const viewed = this.player(this.viewing);
        if (this.viewing === this.me || !viewed || this.targetsOn(s.kind, this.viewing).size === 0) {
          const best = this.rivalsWithTargets(s.kind)[0];
          if (best) this.switchView(best.id);
        }
      } else if (this.viewing !== this.me) this.switchView(this.me);
      sfx.tick();
    }
    this.computeTargets();
    this.renderHand();
    this.renderPlayers();
    this.renderMarks();
    this.renderDiscard();
    this.revealTargets();
  }

  /** Visible board area (not under the floating panels), in viewport pixels. */
  private freeArea() {
    const r = this.viewport.getBoundingClientRect();
    const mobile = r.width <= 820;
    const left = mobile ? 0 : Math.min(300, r.width * 0.25);
    const right = mobile ? 0 : Math.min(350, r.width * 0.28);
    const top = mobile ? 100 : 70;
    const bottom = mobile ? 190 : 210;
    return { x0: left, y0: top, x1: r.width - right, y1: r.height - bottom };
  }

  /** If none of the legal spots are on screen, glide to the nearest one so nobody gets lost. */
  private revealTargets() {
    if (!this.targets.size) return;
    const a = this.freeArea();
    const sx = CELL_W * this.cam.zoom;
    const sy = CELL_H * this.cam.zoom;
    const cx = (a.x0 + a.x1) / 2;
    const cy = (a.y0 + a.y1) / 2;
    let best: { x: number; y: number; d: number } | null = null;
    for (const k of this.targets.keys()) {
      const { x, y } = parseKey(k);
      const px = this.cam.x + (x + 0.5) * sx;
      const py = this.cam.y + (y + 0.5) * sy;
      if (px > a.x0 + sx / 3 && px < a.x1 - sx / 3 && py > a.y0 + sy / 3 && py < a.y1 - sy / 3) return;
      const d = Math.hypot(px - cx, py - cy);
      if (!best || d < best.d) best = { x: px, y: py, d };
    }
    if (!best) return;
    const to = { ...this.cam, x: this.cam.x + cx - best.x, y: this.cam.y + cy - best.y };
    this.cams.set(this.viewing, { ...to });
    this.glideTo(to);
  }

  private computeTargets() {
    this.targets = this.sel && !this.g.mustDiscard ? this.targetsOn(this.sel.kind, this.viewing) : new Map();
  }

  private rotFor(k: string): number {
    const rots = this.targets.get(k)!;
    return this.chosen.get(k) ?? (rots.includes(this.pref) ? this.pref : rots[0]);
  }

  private rotate(dir: 1 | -1) {
    if (!this.sel || this.sel.kind === 'wrench') return;
    if (this.hover && this.targets.has(this.hover)) {
      const rots = this.targets.get(this.hover)!;
      if (rots.length < 2) return;
      const cur = this.rotFor(this.hover);
      const next = rots[(rots.indexOf(cur) + dir + rots.length) % rots.length];
      this.chosen.set(this.hover, next);
      this.pref = next;
    } else {
      // Cards can only be turned end for end.
      this.pref = (this.pref + 2) % 4;
      this.chosen.clear();
    }
    sfx.tick();
    this.renderMarks();
  }

  private setHover(k: string | null) {
    if (k === this.hover) return;
    this.hover = k;
    if (this.sel) this.renderMarks();
  }

  private async commit(k: string) {
    const s = this.sel!;
    const { x, y } = parseKey(k);
    const rot = this.rotFor(k);
    const target = this.viewing;
    this.sel = null;
    this.targets = new Map();
    this.hover = null;
    this.inflight = true;
    if (s.kind !== 'wrench' && s.id !== SPOUT_ID) this.hiddenCard = s.id;
    this.renderMarks();
    this.renderHand();
    const r =
      s.kind === 'wrench'
        ? await call('game:wrench', { x, y })
        : await call('game:play', { cardId: s.id, target, x, y, rot });
    this.inflight = false;
    if (!r.ok) {
      this.hiddenCard = null;
      toast(r.error, 'bad');
      sfx.error();
      this.renderHand();
    } else if (s.kind === 'wrench') {
      toast('Now discard a card to end your turn.', 'info', 2600);
    }
  }

  private async discardSelected() {
    if (!this.myTurn || !this.active) return;
    const s = this.sel;
    if (!s || s.kind === 'wrench' || s.id === SPOUT_ID) {
      toast('Select a card first, then click the discard pile.', 'info', 2200);
      return;
    }
    this.sel = null;
    this.inflight = true;
    this.hiddenCard = s.id;
    this.renderMarks();
    this.renderHand();
    const r = await call('game:discard', { cardId: s.id });
    this.inflight = false;
    if (!r.ok) {
      this.hiddenCard = null;
      toast(r.error, 'bad');
      this.renderHand();
    }
  }

  // ------------------------------------------------------------ camera

  private applyCam() {
    const c = this.cam;
    this.world.style.transform = `translate(${c.x}px, ${c.y}px) scale(${c.zoom})`;
    this.drawGrid();
  }

  /** Short eased camera move, redrawing the grid each frame. Any other camera change cancels it. */
  private glideTo(to: Cam) {
    cancelAnimationFrame(this.glideRaf);
    const from = { ...this.cam };
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 300);
      const e = 1 - (1 - t) ** 3;
      this.cam = {
        zoom: from.zoom + (to.zoom - from.zoom) * e,
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
      };
      this.applyCam();
      this.glideRaf = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.glideRaf = requestAnimationFrame(step);
  }

  private stopGlide() {
    cancelAnimationFrame(this.glideRaf);
    this.glideRaf = 0;
  }

  /**
   * The blueprint grid: a line on every cell edge and fainter lines at quarter cells.
   * Drawn on a canvas with every line snapped to a whole device pixel, so none go missing
   * at odd zoom levels (CSS gradient grids drop lines there).
   */
  private drawGrid() {
    const cv = this.grid;
    const r = this.viewport.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(r.width * dpr);
    const H = Math.round(r.height * dpr);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    const lw = Math.max(1, Math.round(dpr));
    const { x, y, zoom } = this.cam;
    const axis = (step: number, offset: number, size: number, vertical: boolean) => {
      const minor = step / 4;
      const first = Math.floor(-offset / minor);
      for (let i = first; offset + i * minor <= size; i++) {
        const p = Math.floor(offset + i * minor);
        if (p < 0) continue;
        const major = ((i % 4) + 4) % 4 === 0;
        if (minor < 5 && !major) continue; // too dense when zoomed far out
        ctx.fillStyle = major ? 'rgba(170, 215, 250, 0.2)' : 'rgba(170, 215, 250, 0.06)';
        if (vertical) ctx.fillRect(p, 0, lw, H);
        else ctx.fillRect(0, p, W, lw);
      }
    };
    axis(CELL_W * zoom * dpr, x * dpr, W, true);
    axis(CELL_H * zoom * dpr, y * dpr, H, false);
  }

  /** Fit a board into the area not covered by panels. */
  private centerOn(id: string, force = false) {
    this.stopGlide();
    const saved = this.cams.get(id);
    if (saved && !force) {
      this.cam = { ...saved };
      this.applyCam();
      return;
    }
    const board = this.g.boards[id];
    if (!board) return;
    const b = boardBounds(board);
    const r = this.viewport.getBoundingClientRect();
    const mobile = r.width <= 820;
    const left = mobile ? 0 : Math.min(300, r.width * 0.25);
    const right = mobile ? 0 : Math.min(350, r.width * 0.28);
    const top = mobile ? 56 : 70;
    const bottom = mobile ? 170 : 200;
    const aw = Math.max(200, r.width - left - right);
    const ah = Math.max(200, r.height - top - bottom);
    const w = (b.maxX - b.minX + 3) * CELL_W;
    const hh = (b.maxY - b.minY + 3) * CELL_H;
    const zoom = Math.max(0.3, Math.min(0.9, aw / w, ah / hh));
    const cx = ((b.minX + b.maxX + 1) / 2) * CELL_W;
    const cy = ((b.minY + b.maxY + 1) / 2) * CELL_H;
    this.cam = { zoom, x: left + aw / 2 - cx * zoom, y: top + ah / 2 - cy * zoom };
    this.cams.set(id, { ...this.cam });
    this.applyCam();
  }

  private zoomBy(f: number, px?: number, py?: number) {
    const r = this.viewport.getBoundingClientRect();
    const ax = px ?? r.width / 2;
    const ay = py ?? r.height / 2;
    this.stopGlide();
    const z = Math.max(0.25, Math.min(1.6, this.cam.zoom * f));
    const k = z / this.cam.zoom;
    this.cam = { zoom: z, x: ax - (ax - this.cam.x) * k, y: ay - (ay - this.cam.y) * k };
    this.cams.set(this.viewing, { ...this.cam });
    this.applyCam();
  }

  private cellAt(clientX: number, clientY: number): string {
    const r = this.viewport.getBoundingClientRect();
    const wx = (clientX - r.left - this.cam.x) / this.cam.zoom;
    const wy = (clientY - r.top - this.cam.y) / this.cam.zoom;
    return key(Math.floor(wx / CELL_W), Math.floor(wy / CELL_H));
  }

  private switchView(id: string) {
    if (!this.g.boards[id]) return;
    this.cams.set(this.viewing, { ...this.cam });
    this.viewing = id;
    this.centerOn(id);
    this.computeTargets();
    this.renderPlayers();
    this.renderWorld();
    this.renderLabel();
  }

  // ------------------------------------------------------------ board input

  private onViewDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.stopGlide();
    try {
      this.viewport.setPointerCapture(e.pointerId);
    } catch {
      // Pointer already gone; panning still works from move events.
    }
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) {
      // Two fingers: pinch to zoom.
      const [a, b] = [...this.touches.values()];
      const r = this.viewport.getBoundingClientRect();
      this.pinch = {
        d: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        zoom: this.cam.zoom,
        mx: (a.x + b.x) / 2 - r.left,
        my: (a.y + b.y) / 2 - r.top,
        camx: this.cam.x,
        camy: this.cam.y,
      };
      this.pan = null;
      return;
    }
    this.pan = { id: e.pointerId, sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y, moved: false };
  };

  private onViewMove = (e: PointerEvent) => {
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      const r = this.viewport.getBoundingClientRect();
      const pc = this.pinch;
      const z = Math.max(0.25, Math.min(1.6, (pc.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pc.d));
      const mx = (a.x + b.x) / 2 - r.left;
      const my = (a.y + b.y) / 2 - r.top;
      const k = z / pc.zoom;
      this.cam = { zoom: z, x: mx - (pc.mx - pc.camx) * k, y: my - (pc.my - pc.camy) * k };
      this.cams.set(this.viewing, { ...this.cam });
      this.applyCam();
      return;
    }
    const p = this.pan;
    if (p && p.id === e.pointerId) {
      const dx = e.clientX - p.sx;
      const dy = e.clientY - p.sy;
      if (!p.moved && Math.hypot(dx, dy) > 4) {
        p.moved = true;
        this.viewport.classList.add('panning');
      }
      if (p.moved) {
        this.cam.x = p.cx + dx;
        this.cam.y = p.cy + dy;
        this.cams.set(this.viewing, { ...this.cam });
        this.applyCam();
        return;
      }
    }
    // Mouse previews by hovering; touch previews by tapping.
    if (e.pointerType === 'mouse') this.setHover(this.cellAt(e.clientX, e.clientY));
  };

  private onViewUp = (e: PointerEvent) => {
    this.touches.delete(e.pointerId);
    if (this.pinch) {
      if (this.touches.size < 2) this.pinch = null;
      this.pan = null;
      return;
    }
    const p = this.pan;
    this.pan = null;
    this.viewport.classList.remove('panning');
    if (!p || p.moved || p.id !== e.pointerId) return;
    const k = this.cellAt(e.clientX, e.clientY);
    if (!this.sel) return;
    if (!this.targets.has(k)) return this.select(null);
    // On touch, the first tap shows the piece there; tapping it again places it.
    if (e.pointerType !== 'mouse' && this.hover !== k) return this.setHover(k);
    void this.commit(k);
  };

  private goToSpigot() {
    const r = this.viewport.getBoundingClientRect();
    const z = this.cam.zoom;
    const mobile = r.width <= 820;
    const left = mobile ? 0 : Math.min(300, r.width * 0.25);
    const right = mobile ? 0 : Math.min(350, r.width * 0.28);
    const cx = left + (r.width - left - right) / 2;
    const cy = 60 + (r.height - 60 - (mobile ? 170 : 200)) / 2;
    this.stopGlide();
    this.cam = { zoom: z, x: cx - CELL_W * 0.5 * z, y: cy - CELL_H * 0.5 * z };
    this.cams.set(this.viewing, { ...this.cam });
    this.applyCam();
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.sel && this.hover && (this.targets.get(this.hover)?.length ?? 0) > 1) {
      const now = performance.now();
      if (now - this.lastWheel > 110) {
        this.lastWheel = now;
        this.rotate(e.deltaY > 0 ? 1 : -1);
      }
      return;
    }
    const r = this.viewport.getBoundingClientRect();
    this.zoomBy(e.deltaY > 0 ? 1 / 1.12 : 1.12, e.clientX - r.left, e.clientY - r.top);
  };

  private onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (e.key === 'Escape' && this.sel) this.select(null);
    else if ((e.key === 'r' || e.key === 'R') && this.sel) this.rotate(e.shiftKey ? -1 : 1);
  };

  // ------------------------------------------------------------ hand input (click or drag)

  private onPieceDown(e: PointerEvent, s: Sel, el: HTMLElement) {
    if (e.button !== 0 || this.press) return;
    e.stopPropagation();
    if (!this.myTurn) {
      el.classList.remove('nope');
      void el.offsetWidth;
      el.classList.add('nope');
      return;
    }
    if (this.inflight) return;
    e.preventDefault();
    this.press = { sel: s, el, x: e.clientX, y: e.clientY, pointerId: e.pointerId, dragging: false, float: null };
    window.addEventListener('pointermove', this.onPressMove);
    window.addEventListener('pointerup', this.onPressUp);
    window.addEventListener('pointercancel', this.onPressCancel);
  }

  private onPressMove = (e: PointerEvent) => {
    const p = this.press;
    if (!p || e.pointerId !== p.pointerId) return;
    if (!p.dragging) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
      p.dragging = true;
      if (this.sel?.id !== p.sel.id) this.select(p.sel);
      if (this.sel?.id !== p.sel.id) return this.endPress();
      const r = p.el.getBoundingClientRect();
      p.float = h('div', { class: 'drag-float', html: p.el.querySelector('svg')?.outerHTML ?? '' });
      p.float.style.width = `${r.width}px`;
      p.float.style.height = `${r.height}px`;
      document.body.append(p.float);
      document.body.classList.add('dragging');
    }
    p.float!.style.left = `${e.clientX}px`;
    p.float!.style.top = `${e.clientY}px`;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const onBoard = !!under?.closest('.viewport');
    this.setHover(onBoard ? this.cellAt(e.clientX, e.clientY) : null);
    p.float!.classList.toggle('over-cell', !!this.hover && this.targets.has(this.hover));
    const overDiscard = !!under?.closest('.discard-pile');
    if (overDiscard !== this.overDiscard) {
      this.overDiscard = overDiscard;
      this.discardEl.classList.toggle('hot', overDiscard);
    }
  };

  private onPressUp = (e: PointerEvent) => {
    const p = this.press;
    if (!p || e.pointerId !== p.pointerId) return;
    if (!p.dragging) {
      this.endPress();
      this.select(this.sel?.id === p.sel.id ? null : p.sel);
      return;
    }
    const k = this.hover;
    const discard = this.overDiscard;
    this.endPress();
    if (k && this.targets.has(k)) void this.commit(k);
    else if (discard) void this.discardSelected();
  };

  private onPressCancel = () => this.endPress();

  private endPress() {
    window.removeEventListener('pointermove', this.onPressMove);
    window.removeEventListener('pointerup', this.onPressUp);
    window.removeEventListener('pointercancel', this.onPressCancel);
    this.press?.float?.remove();
    document.body.classList.remove('dragging');
    this.discardEl.classList.remove('hot');
    this.overDiscard = false;
    this.press = null;
    if (this.pending) {
      const v = this.pending;
      this.pending = null;
      this.apply(v);
    }
  }

  // ------------------------------------------------------------ rendering

  private renderAll() {
    this.renderTop();
    this.renderLabel();
    this.renderPlayers();
    this.renderScores();
    this.renderWorld();
    this.renderHand();
    this.renderOverlay();
    this.applyCam();
  }

  private renderTop() {
    const g = this.g;
    let text: string;
    let cls = '';
    if (g.over) {
      text = 'Game over';
      cls = 'over';
    } else if (this.myTurn) {
      text = 'Your turn';
      cls = 'mine';
    } else text = `${this.pname(g.current)}'s turn`;
    if (g.turnDeadline && !g.over) {
      const s = Math.max(0, Math.ceil((g.turnDeadline - Date.now()) / 1000));
      text += ` (disconnected, skipping in ${s}s)`;
    }
    this.bannerEl.className = `turn-banner ${cls}`;
    this.bannerEl.textContent = text;
    this.resultsBtn.hidden = !(g.over && this.overlayHidden);
    this.endBtn.hidden = !(this.amHost && !g.over);
  }

  private renderLabel() {
    clear(this.viewLabel);
    const p = this.player(this.viewing);
    const own = this.viewing === this.me;
    this.viewLabel.hidden = own || !p;
    if (own || !p) return;
    this.viewLabel.append(
      h('span', { class: 'dot', style: { background: p.color } }),
      `${p.name}'s board`,
    );
    if (this.isPlayer && this.active) {
      this.viewLabel.append(h('button', { class: 'btn small steel', onclick: () => this.switchView(this.me) }, 'Back to mine'));
    }
  }

  private renderPlayers() {
    clear(this.playersEl);
    const g = this.g;
    const leakSel = this.sel && isLeakCard(this.sel.kind) ? this.sel.kind : null;
    const avail = leakSel ? new Set(this.rivalsWithTargets(leakSel).map((p) => p.id)) : null;
    const running = !g.over;
    for (const p of g.players) {
      if (p.left && p.place == null && !running) continue;
      const turn = g.current === p.id && running;
      const status = p.place
        ? h('span', { class: `medal p${Math.min(p.place, 4)}` }, ordinal(p.place))
        : p.left
          ? h('span', { class: 'chip gone' }, 'out')
          : !p.connected
            ? h('span', { class: 'chip off' }, 'away')
            : turn
              ? h('span', { class: 'chip turn' }, 'turn')
              : null;
      const cls = ['player-row', turn && 'current', this.viewing === p.id && 'viewing', p.left && 'left', avail?.has(p.id) && 'target-avail']
        .filter(Boolean)
        .join(' ');
      const row = h(
        'div',
        {
          class: cls,
          'data-id': p.id,
          onclick: () => {
            this.switchView(p.id);
            this.el.classList.remove('show-left');
          },
        },
        h('span', { class: 'stripe', style: { background: p.color } }),
        h(
          'div',
          { class: 'pr-main' },
          h(
            'div',
            { class: 'pr-top' },
            h('span', { class: 'pr-name', style: { color: p.color } }, p.name),
            p.id === this.me ? h('span', { class: 'tag' }, 'you') : null,
            h('span', { class: 'spacer' }),
            status,
          ),
          h('div', { class: 'pr-mini', html: miniBoardSVG(g.boards[p.id], p.color) }),
        ),
      );
      row.addEventListener('pointerenter', () => {
        if (this.press?.dragging && leakSel && p.id !== this.viewing && avail?.has(p.id)) this.switchView(p.id);
      });
      this.playersEl.append(row);
    }

    clear(this.spectatorsEl);
    const watchers = this.v.members.filter((m) => m.spectator);
    if (!watchers.length) return;
    this.spectatorsEl.append(h('div', { class: 'label' }, 'Spectators'));
    for (const m of watchers) {
      this.spectatorsEl.append(h('div', { class: 'spec-row' }, h('span', { style: { color: m.color } }, m.name)));
    }
  }

  private renderScores() {
    clear(this.scoresEl);
    const g = this.g;
    const slots = Math.max(g.standings.length, g.players.filter((p) => !p.left || p.place != null).length);
    for (let i = 0; i < slots; i++) {
      const p = this.player(g.standings[i]);
      this.scoresEl.append(
        h(
          'div',
          { class: `place${p ? ' filled' : ' empty'}${p?.id === this.me ? ' me' : ''}` },
          h('span', { class: `medal p${Math.min(i + 1, 4)}` }, ordinal(i + 1)),
          h('span', { class: 'pl-name', style: p ? { color: p.color } : {} }, p ? p.name : '\u2014'),
        ),
      );
    }
  }

  private renderWorld() {
    clear(this.tileLayer);
    const g = this.g;
    const id = this.viewing;
    const board = g.boards[id];
    const p = this.player(id);
    if (!board || !p) return;
    const own = id === this.me;
    const flow = p.place != null;
    const lm = g.lastMove;

    for (const [k, t] of Object.entries(board)) {
      const { x, y } = parseKey(k);
      const el = h('div', { class: 'tile', html: tileSVG(t, { color: p.color, flow }) });
      el.style.left = `${x * CELL_W}px`;
      el.style.top = `${y * CELL_H}px`;
      if (isBlocking(t)) {
        el.classList.add('leaking');
        el.title = `Leak from ${this.pname(t.by)}`;
      }
      if (t.wrench) el.append(h('div', { class: 'wrench-on', html: wrenchSVG() }));
      if (lm && lm.target === id && lm.cell === k) {
        el.classList.add('last');
        if (lm.seq > this.poppedMove) el.classList.add('pop');
      }
      if (k === VALVE_KEY) this.addWrenchPieces(el, p, own);
      this.tileLayer.append(el);
    }
    if (lm && lm.target === id) this.poppedMove = Math.max(this.poppedMove, lm.seq);
    this.renderMarks();
  }

  /** The wrench pieces sit on top of the valve until used. */
  private addWrenchPieces(valveEl: HTMLElement, p: PlayerView, own: boolean) {
    for (let i = 0; i < p.wrenches; i++) {
      const usable = own && this.myTurn && this.active && !this.g.mustDiscard && p.leaks > 0;
      const w = h('div', {
        class: `wrench-piece w${i}${usable ? ' usable' : ''}${this.sel?.kind === 'wrench' && i === 0 ? ' selected' : ''}`,
        html: wrenchSVG(),
        title: own ? 'Wrench: select it, then click a leak in your pipeline' : 'Wrench',
      });
      if (own) w.addEventListener('pointerdown', (e) => this.onPieceDown(e, { id: WRENCH_ID, kind: 'wrench' }, w));
      valveEl.append(w);
    }
  }

  private renderMarks() {
    clear(this.markLayer);
    const board = this.g.boards[this.viewing];
    const p = this.player(this.viewing);
    if (!board || !p) return;
    const place = (k: string, el: HTMLElement) => {
      const { x, y } = parseKey(k);
      el.style.left = `${x * CELL_W}px`;
      el.style.top = `${y * CELL_H}px`;
      this.markLayer.append(el);
    };
    const s = this.sel;
    this.rotateBtn.hidden = !s || ![...this.targets.values()].some((r) => r.length > 1);
    this.world.classList.toggle('has-sel', !!s);
    this.world.classList.toggle('sabotage', !!s && isLeakCard(s.kind));
    this.world.classList.toggle('repair', s?.kind === 'wrench');
    if (!s || !this.targets.size) {
      if (!this.closed(p)) for (const k of socketCells(board)) place(k, h('div', { class: 'socket' }));
      return;
    }
    for (const k of this.targets.keys()) {
      const hov = k === this.hover;
      const ghost =
        s.kind === 'wrench'
          ? wrenchSVG()
          : s.kind === 'spout'
            ? tileSVG({ shape: 'spout', rot: 0 })
            : tileSVG(makeTile(board, s.kind, k, this.rotFor(k)), { color: p.color });
      const el = h('div', { class: `target${hov ? ' hover' : ''}${board[k] ? ' cover' : ''}`, html: ghost });
      if (hov && (this.targets.get(k)?.length ?? 0) > 1) el.append(h('div', { class: 'rot-hint', html: ICON.rotate, title: 'R or right-click to rotate' }));
      place(k, el);
    }
  }

  private renderHand() {
    clear(this.handEl);
    clear(this.spoutEl);
    const g = this.g;
    this.drawEl.querySelector('.pile-count')!.textContent = String(g.deckCount);
    this.renderDiscard();
    if (!this.isPlayer || !this.active) {
      const mine = this.myPlayer;
      this.handEl.append(
        h('div', { class: 'hand-msg' }, mine?.place ? `You finished ${ordinal(mine.place)}. Spectating.` : 'Spectating'),
      );
      return;
    }
    const n = g.hand.length;
    g.hand.forEach((c, i) => this.handEl.append(this.cardEl(c.id, c.kind, i, n)));
    if (!n && this.myTurn) this.handEl.append(h('button', { class: 'btn small', onclick: () => call('game:pass') }, 'Pass'));
    const spoutReady = this.targetsOn('spout', this.me).size > 0;
    const spout = this.cardEl(SPOUT_ID, 'spout', 0, 1);
    spout.classList.add('spout-card');
    spout.classList.toggle('ready', spoutReady && this.myTurn && !g.mustDiscard);
    this.spoutEl.append(spout);
  }

  private renderDiscard() {
    const g = this.g;
    clear(this.discardEl);
    this.discardEl.append(h('div', { class: 'pile-under' }), h('div', { class: 'pile-under two' }));
    if (g.discardTop) this.discardEl.append(h('div', { class: 'pile-top', html: cardSVG(g.discardTop, g.minLength) }));
    else this.discardEl.append(h('div', { class: 'pile-empty' }));
    this.discardEl.append(h('span', { class: 'pile-count' }, String(g.discardCount)));
    const canDiscard = this.myTurn && this.active && (g.mustDiscard || (!!this.sel && this.sel.kind !== 'wrench' && this.sel.id !== SPOUT_ID));
    this.discardEl.classList.toggle('ready', canDiscard);
    this.discardEl.classList.toggle('empty', !g.discardTop);
    if (!g.discardTop) this.discardEl.querySelectorAll('.pile-under').forEach((e) => e.remove());
  }

  private cardEl(id: string, kind: CardKind | 'spout', i: number, n: number): HTMLElement {
    const info = CARD_INFO[kind];
    const el = h('div', {
      class: ['card', this.myTurn ? 'live' : 'waiting', id === this.hiddenCard && 'gone', this.sel?.id === id && 'selected', !this.prevHand.has(id) && kind !== 'spout' && 'fresh']
        .filter(Boolean)
        .join(' '),
      'data-id': id,
      html: cardSVG(kind, this.g.minLength),
    });
    const fan = n > 1 ? (i - (n - 1) / 2) * 3 : 0;
    el.style.setProperty('--fan', `${fan}deg`);
    el.style.setProperty('--drop', `${Math.abs(fan) * 0.7}px`);
    el.append(h('div', { class: 'tip' }, h('b', null, info.name), h('span', null, kind === 'spout' ? `${info.desc} Main line ${this.g.minLength}+.` : info.desc)));
    el.addEventListener('pointerdown', (e) => this.onPieceDown(e, { id, kind }, el));
    return el;
  }

  private renderOverlay() {
    const g = this.g;
    const show = g.over && !this.overlayHidden;
    this.overlayEl.hidden = !show;
    clear(this.overlayEl);
    if (!show) return;
    const pod = (i: number) => {
      const p = this.player(g.standings[i]);
      if (!p) return h('div', { class: 'pod empty' });
      return h(
        'div',
        { class: `pod pod${i + 1}` },
        h('div', { class: 'pod-valve', html: tileSVG({ shape: 'valve', rot: 0 }, { color: p.color, square: true }) }),
        h('div', { class: 'pod-name', style: { color: p.color } }, p.name),
        h('div', { class: 'pod-block' }, h('span', null, ordinal(i + 1))),
      );
    };
    const rest = g.standings.slice(3).map((id, i) => h('li', null, h('b', null, ordinal(i + 4)), ` ${this.pname(id)}`));
    this.overlayEl.append(
      h(
        'div',
        { class: 'panel results' },
        h('h2', { class: 'plate' }, 'Results'),
        h('div', { class: 'podium' }, pod(1), pod(0), pod(2)),
        rest.length ? h('ol', { class: 'rest' }, rest) : null,
        h(
          'div',
          { class: 'row center wrap' },
          h(
            'button',
            {
              class: 'btn steel',
              onclick: () => {
                this.overlayHidden = true;
                this.renderOverlay();
                this.renderTop();
              },
            },
            'View boards',
          ),
          this.amHost
            ? h(
                'button',
                {
                  class: 'btn water',
                  onclick: async () => {
                    const r = await call('lobby:return');
                    if (!r.ok) toast(r.error, 'bad');
                  },
                },
                'Back to lobby',
              )
            : h('div', { class: 'waiting' }, 'Waiting for the host\u2026'),
          h('button', { class: 'btn steel', onclick: () => this.leave() }, 'Leave'),
        ),
      ),
    );
  }

  // ------------------------------------------------------------ actions

  private async leave() {
    const playing = this.active && !this.g.over;
    if (await confirmDialog('Leave the game?', playing ? 'You will be removed from this game.' : 'You can rejoin with the code.', 'Leave')) {
      await this.actions.leave();
    }
  }
}
