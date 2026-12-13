import { renderSvg } from '../render/svg';
import { animatedSvg } from '../export/html';
import type { Model } from '../render/model';
import { snapshotObsidianTheme, type ThemeName } from '../render/theme';
import { Player } from './player';
import { iconButton, iconSpan, setIcon, type ElementFactory, type IconFactory } from './dom';
import { popover, type MenuEntry } from './menu';
import type { ControlsSetting } from './modes';

let counter = 0;

/** Where mountModel places its parts when a host (mountView) owns the card. */
export interface CardSlots {
  /** The card: gets the rest pill and the pin, and the auto-hide classes. */
  card: HTMLElement;
  /** The 52 px player bar under the stage. */
  footer: HTMLElement;
}

/** What the player is showing now, for headers, present mode and the outline. */
export interface PlayStatus {
  beat: number;
  beats: number;
  scene?: string;
  caption?: string;
  playing: boolean;
}

export interface MountOptions {
  createEl?: ElementFactory;
  /** Draws Lucide icons (Obsidian's setIcon). Without it, buttons show text stand-ins. */
  icon?: IconFactory;
  theme?: ThemeName;
  /** Playback controls: 'auto' hides them until hover or focus (default), 'always' shows them, 'hidden' removes the player bar. */
  controls?: ControlsSetting;
  /** CSS max-height for the diagram, e.g. "60vh". */
  height?: string;
  autoplay?: boolean;
  speed?: number;
  /** Playback time restored when a view is re-rendered with the same beat sequence. */
  initialTime?: number;
  loop?: boolean;
  /** Word for one stop on the timeline. Inline diagrams that animate without written beats call them steps. */
  stepWord?: 'Beat' | 'Step';
  /** Identifies this embed so a pinned header stays pinned when it is redrawn in the same session. */
  pinKey?: string;
  /** Set by mountView. Without slots, mountModel builds its own small card. */
  slots?: CardSlots;
  /** Captions on the stage start shown (default true). */
  captions?: boolean;
  onCaptions?: (on: boolean) => void;
  /** Called whenever the beat, caption or play state changes. */
  onStatus?: (status: PlayStatus) => void;
}
export interface Mounted {
  player: Player;
  /** Toggle between fitting the card and the drawing's own size. */
  toggleFit(): void;
  readonly fitted: boolean;
  exportSvg(): void;
  exportPng(): void;
  status(): PlayStatus;
  destroy(): void;
}

/** Reveal lays slides out in a fixed pixel box and scales it, so viewport units (vh) are wrong there:
 *  fit the diagram to a share of the slide box instead, leaving room for a title or text around it. */
function slideFitHeight(container: HTMLElement, win: Window & typeof globalThis, svg: SVGSVGElement, hv: string | undefined): string {
  const box = container.closest<HTMLElement>('.slides');
  const slideH = box ? Number.parseFloat(win.getComputedStyle(box).height) : Number.NaN;
  const full = Number.isFinite(slideH) && slideH > 0 ? slideH : 700;
  let want = Infinity;
  if (hv && /^[\d.]+vh$/.test(hv)) want = (Number.parseFloat(hv) / 100) * full;
  else if (hv && /^[\d.]+px$/.test(hv)) want = Number.parseFloat(hv);
  // Give the diagram what the slide has left after its title and text; never less than a third, never more than 85%.
  const slide = container.closest<HTMLElement>('section');
  let room = full * 0.72;
  if (slide && slide.scrollHeight > 0) {
    svg.classList.add('fm-measure'); // collapses the diagram so its height is not counted
    const others = slide.scrollHeight; // everything on the slide except the diagram
    svg.classList.remove('fm-measure');
    room = full - others - 24;
  }
  return `${Math.round(Math.min(want, Math.max(full * 0.33, Math.min(room, full * 0.85))))}px`;
}

/** In slides the bar floats over the diagram (it fades in on hover) and is drawn at screen size:
 *  Reveal scales the whole slide, which would otherwise make the controls huge. Returns a cleanup. */
function unscaleBarInSlide(win: Window & typeof globalThis, wrap: HTMLElement, bar: HTMLElement, refit: () => void): () => void {
  wrap.classList.add('fm-in-slide');
  const fix = () => {
    const s = wrap.offsetWidth ? wrap.getBoundingClientRect().width / wrap.offsetWidth : 1;
    const k = Number.isFinite(s) && s > 0 ? s : 1;
    bar.classList.add('fm-bar-scaled');
    bar.style.transform = `scale(${1 / k})`;
    bar.style.width = `${k * 100}%`;
  };
  fix();
  win.setTimeout(refit, 400); // after fonts and the slide layout settle
  win.addEventListener('resize', fix); win.addEventListener('resize', refit);
  const ResizeObserverCtor = win.ResizeObserver;
  const ro = typeof ResizeObserverCtor === 'function' ? new ResizeObserverCtor(fix) : undefined;
  ro?.observe(wrap);
  return () => { win.removeEventListener('resize', fix); win.removeEventListener('resize', refit); ro?.disconnect(); };
}

/** Pause when offscreen; resume only if it was playing before. Returns the observer, if the browser has one. */
function pauseWhenHidden(win: Window & typeof globalThis, wrap: HTMLElement, player: () => Player, refit: () => void): IntersectionObserver | undefined {
  let resumeOnVisible = false;
  const IntersectionObserverCtor = win.IntersectionObserver;
  if (typeof IntersectionObserverCtor !== 'function') return undefined;
  const io = new IntersectionObserverCtor((entries) => {
    const visible = entries.some((e) => e.isIntersecting);
    const p = player();
    if (!visible && p.playing) { resumeOnVisible = true; p.pause(); }
    else if (visible && resumeOnVisible) { resumeOnVisible = false; p.play(); }
    if (visible) refit();
  });
  io.observe(wrap);
  return io;
}

/** Returns the action that saves the animated SVG. Errors show under the diagram. */
function exportAction(create: ElementFactory, wrap: HTMLElement, model: Model, opts: MountOptions): () => void {
  const win = wrap.ownerDocument.defaultView ?? window;
  const exportError = create('div');
  exportError.className = 'fm-error';
  exportError.hidden = true;
  exportError.setAttribute('role', 'alert');
  wrap.appendChild(exportError);
  return () => {
    exportError.hidden = true;
    try {
      const theme = opts.theme === 'light' || opts.theme === 'dark' ? opts.theme : snapshotObsidianTheme(wrap);
      const blob = new Blob([animatedSvg(model, theme)], { type: 'image/svg+xml' });
      const url = win.URL.createObjectURL(blob);
      let link: HTMLAnchorElement | undefined;
      try {
        link = create('a');
        link.href = url;
        link.download = `${model.id.replace(/[^A-Za-z0-9_-]/g, '-')}.svg`;
        link.click();
      } finally {
        link?.remove();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      console.error('FlowMotion: SVG export failed', error);
      exportError.textContent = `SVG export failed: ${error instanceof Error ? error.message : String(error)}`;
      exportError.hidden = false;
    }
  };
}

/** Export the current diagram as a PNG without loading remote assets or sending content anywhere. */
function exportPngAction(create: ElementFactory, wrap: HTMLElement, model: Model, opts: MountOptions, time: () => number): () => void {
  const doc = wrap.ownerDocument;
  const win = doc.defaultView ?? window;
  const error = create('div');
  error.className = 'fm-error';
  error.hidden = true;
  error.setAttribute('role', 'alert');
  wrap.appendChild(error);
  return () => {
    error.hidden = true;
    const theme = opts.theme === 'light' || opts.theme === 'dark' ? opts.theme : snapshotObsidianTheme(wrap);
    const source = new Blob([renderSvg(model, { theme, idPrefix: `fm-export-${++counter}`, at: time() })], { type: 'image/svg+xml' });
    const sourceUrl = win.URL.createObjectURL(source);
    const image = new win.Image();
    image.onerror = () => {
      win.URL.revokeObjectURL(sourceUrl);
      error.textContent = 'PNG export failed: the diagram could not be rasterized.';
      error.hidden = false;
    };
    image.onload = () => {
      try {
        const canvas = doc.createElement('canvas');
        const scale = 2;
        canvas.width = Math.ceil(image.naturalWidth * scale);
        canvas.height = Math.ceil(image.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is unavailable.');
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          try {
            if (!blob) throw new Error('The browser could not create a PNG.');
            const url = win.URL.createObjectURL(blob);
            const link = create('a');
            link.href = url;
            link.download = `${model.id.replace(/[^A-Za-z0-9_-]/g, '-')}.png`;
            link.click();
            link.remove();
            win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
          } catch (e) {
            error.textContent = `PNG export failed: ${e instanceof Error ? e.message : String(e)}`;
            error.hidden = false;
          }
        }, 'image/png');
      } catch (e) {
        error.textContent = `PNG export failed: ${e instanceof Error ? e.message : String(e)}`;
        error.hidden = false;
      } finally {
        win.URL.revokeObjectURL(sourceUrl);
      }
    };
    image.src = sourceUrl;
  };
}

type Zoom = 'fit' | number;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** Fit to the card, or show the drawing at a fixed zoom with scrolling. */
function zoomControl(container: HTMLElement, stage: HTMLElement, svg: SVGSVGElement, create: ElementFactory, model: Model, opts: MountOptions) {
  const win = container.ownerDocument.defaultView ?? window;
  const hv = opts.height ?? model.view?.height;
  const inSlides = !!container.closest('.reveal'); // Obsidian Slides / Reveal.js: always fit the slide
  const box = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const naturalW = box.length === 4 && box[2]! > 0 ? box[2]! : model.layout.width;
  let zoom: Zoom = !inSlides && model.view?.mode === 'normal' ? 1 : 'fit';
  const el = create('div');
  el.className = 'fm-zoom';
  const label = create('span');
  label.className = 'fm-zoom-label';
  label.setAttribute('aria-live', 'polite');
  const step = (dir: 1 | -1) => {
    const now = zoom === 'fit' ? (stage.clientWidth && naturalW ? stage.clientWidth / naturalW : 1) : zoom;
    const next = dir > 0 ? ZOOMS.find((z) => z > now + 0.01) : [...ZOOMS].reverse().find((z) => z < now - 0.01);
    apply(next ?? (dir > 0 ? ZOOMS.at(-1)! : ZOOMS[0]!));
  };
  const out = iconButton(create, 'Zoom out', 'minus', () => step(-1), opts.icon);
  const inn = iconButton(create, 'Zoom in', 'plus', () => step(1), opts.icon);
  el.append(out, label, inn);
  const fitHeight = (): string | undefined => (inSlides ? slideFitHeight(container, win, svg, hv) : hv);
  const apply = (z: Zoom) => {
    zoom = z;
    stage.classList.toggle('fm-zoomed', z !== 'fit');
    svg.style.setProperty('--fm-diagram-max-height', z === 'fit' ? (fitHeight() ?? '75vh') : 'none');
    svg.style.setProperty('--fm-diagram-width', z === 'fit' ? '100%' : `${Math.round(naturalW * z)}px`);
    label.textContent = z === 'fit' ? 'Fit' : `${Math.round(z * 100)}%`;
  };
  apply(zoom);
  if (inSlides) el.remove();
  return {
    el: inSlides ? undefined : el, inSlides,
    get fitted() { return zoom === 'fit'; },
    toggle: () => apply(zoom === 'fit' ? 1 : 'fit'),
    refit: () => { if (inSlides && zoom === 'fit') apply('fit'); },
  };
}

/** Beat starts: storyboard captions when there are any, otherwise every boundary before the end. */
function beatStarts(model: Model, total: number): number[] {
  const caps = model.timeline.items.filter((i) => i.type === 'caption' && !i.skipped).map((i) => i.start);
  const list = caps.length ? caps : model.timeline.boundaries.filter((b) => b < total);
  return [...new Set(list)].sort((a, b) => a - b);
}

function playerBar(create: ElementFactory, svg: SVGSVGElement, model: Model, opts: MountOptions, reduced: boolean, onSync: () => void) {
  const interactive = model.view?.interactive === true;
  const icon = opts.icon;
  let player: Player;
  const bar = create('div');
  bar.className = 'fm-player';
  const play = create('button');
  play.type = 'button';
  play.className = 'fm-btn fm-play';
  const playIcon = iconSpan(create, interactive ? 'step-forward' : 'play', icon);
  play.append(playIcon);
  play.setAttribute('aria-label', interactive ? 'Play next beat' : 'Play');
  play.title = interactive ? 'Play next beat (N)' : 'Play (Space)';
  play.addEventListener('click', () => (interactive ? player.playNext(reduced) : player.toggle()));
  const back = iconButton(create, 'Previous beat', 'skip-back', () => player.stepBack(), icon);
  const fwd = iconButton(create, 'Next beat', 'skip-forward', () => player.stepForward(), icon);
  back.title = 'Previous beat (←)'; fwd.title = 'Next beat (→)';

  // Scene menu: storyboards with named scenes.
  const chapters = model.timeline.chapters ?? [];
  let scene: HTMLSelectElement | undefined;
  const sceneWrap = create('label');
  sceneWrap.className = 'fm-scene';
  if (chapters.length) {
    scene = create('select');
    scene.className = 'fm-select';
    scene.setAttribute('aria-label', 'Scene');
    chapters.forEach((c, i) => {
      const o = create('option'); o.value = String(i); o.textContent = `${i + 1}  ${c.label}`; scene!.appendChild(o);
    });
    scene.addEventListener('change', () => { player.pause(); player.seek(chapters[Number(scene!.value)]!.start); });
    const of = create('span');
    of.className = 'fm-muted';
    of.textContent = `of ${chapters.length}`;
    sceneWrap.append(scene, of);
  }

  // Track: one line with a notch at each beat; a transparent range input on top keeps keyboard and screen reader access.
  const track = create('div');
  track.className = 'fm-track';
  const rail = create('div');
  rail.className = 'fm-track-rail';
  const fill = create('div');
  fill.className = 'fm-track-fill';
  const thumb = create('div');
  thumb.className = 'fm-track-thumb';
  const scrub = create('input');
  scrub.type = 'range'; scrub.className = 'fm-scrub'; scrub.min = '0'; scrub.value = '0';
  scrub.setAttribute('aria-label', 'Timeline');
  scrub.addEventListener('input', () => { player.pause(); player.seek(Number(scrub.value)); });
  rail.append(fill);
  track.append(rail, thumb, scrub);

  const status = create('span');
  status.className = 'fm-beat';
  status.setAttribute('aria-live', 'polite');

  const speed = create('select');
  speed.className = 'fm-select fm-speed'; speed.setAttribute('aria-label', 'Speed');

  player = new Player(svg, model, { speed: opts.speed, loop: opts.loop, onUpdate: () => onSync() });
  const starts = beatStarts(model, player.total);
  scrub.max = String(Math.round(player.total));
  const sceneStarts = new Set(chapters.slice(1).map((c) => c.start));
  for (const s of starts) {
    if (s <= 0 || !player.total) continue;
    const n = create('span');
    n.className = sceneStarts.has(s) ? 'fm-notch fm-notch-scene' : 'fm-notch';
    n.style.left = `${(s / player.total) * 100}%`;
    rail.append(n);
  }
  const speeds = [0.5, 1, 1.5, 2];
  if (!speeds.includes(player.speed)) speeds.push(player.speed);
  for (const s of speeds.sort((a, b) => a - b)) {
    const o = create('option'); o.value = String(s); o.textContent = `${s}×`;
    if (s === player.speed) o.selected = true;
    speed.appendChild(o);
  }
  speed.addEventListener('change', () => player.setSpeed(Number(speed.value)));

  const beatAt = (t: number) => Math.max(1, starts.filter((s) => s <= t + 1e-6).length);
  const sync = () => {
    if (!interactive) {
      setIcon(playIcon, player.playing ? 'pause' : 'play', icon);
      play.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
      play.title = player.playing ? 'Pause (Space)' : 'Play (Space)';
    } else {
      // Keep the button focusable: while a beat plays it is aria-disabled (no-op); at the end it becomes Restart.
      const atEnd = !player.playing && player.t >= player.total;
      play.setAttribute('aria-disabled', String(player.playing));
      setIcon(playIcon, atEnd ? 'rotate-ccw' : 'step-forward', icon);
      play.setAttribute('aria-label', atEnd ? 'Restart' : 'Play next beat');
      play.title = atEnd ? 'Restart (N)' : 'Play next beat (N)';
    }
    const pct = player.total ? (player.t / player.total) * 100 : 0;
    fill.style.width = `${pct}%`;
    thumb.style.left = `${pct}%`;
    scrub.value = String(Math.round(player.t));
    scrub.setAttribute('aria-valuetext', `${opts.stepWord ?? 'Beat'} ${beatAt(player.t)} of ${starts.length}`);
    status.textContent = `${opts.stepWord ?? 'Beat'} ${beatAt(player.t)} of ${starts.length}`;
    if (scene) {
      let idx = 0;
      chapters.forEach((c, i) => { if (c.start <= player.t + 1e-6) idx = i; });
      scene.value = String(idx);
    }
  };
  bar.append(back, play, fwd);
  if (scene) bar.append(sceneWrap); else sceneWrap.remove();
  bar.append(track, status);
  return { player, bar, speed, starts, beatAt, sync, interactive };
}

function modelSvg(container: HTMLElement, create: ElementFactory, model: Model, opts: MountOptions) {
  const doc = container.ownerDocument;
  const prefix = `fm${++counter}`;
  const stage = create('div');
  stage.className = 'fm-stage';
  const wrap = create('div');
  wrap.className = 'fm-wrap';
  // Parse as XML and import the nodes: no HTML parsing and no innerHTML.
  const theme = opts.theme ?? 'obsidian';
  const parsed = new DOMParser().parseFromString(renderSvg(model, { idPrefix: prefix, theme, transparent: theme === 'obsidian' }), 'image/svg+xml');
  if (parsed.getElementsByTagName('parsererror').length) throw new Error('FlowMotion: the diagram produced invalid SVG');
  wrap.replaceChildren(doc.importNode(parsed.documentElement, true));
  const svg = wrap.querySelector('svg') as SVGSVGElement;
  stage.appendChild(wrap);
  container.appendChild(stage);
  if (model.view?.width) { wrap.style.setProperty('--fm-wrap-width', model.view.width); wrap.classList.add('fm-capped'); }
  return { stage, wrap, svg };
}

/** A card of its own, for hosts without mountView (the standalone HTML export). */
function ownCard(container: HTMLElement, create: ElementFactory): { card: HTMLElement; body: HTMLElement; footer: HTMLElement; actions: HTMLElement } {
  const card = create('div');
  card.className = 'fm-card fm-card-bare';
  const header = create('div');
  header.className = 'fm-card-header';
  const spacer = create('div');
  spacer.className = 'fm-card-heading';
  const actions = create('div');
  actions.className = 'fm-card-actions';
  header.append(spacer, actions);
  const body = create('div');
  body.className = 'fm-card-body';
  const footer = create('div');
  footer.className = 'fm-card-footer';
  card.append(header, body, footer);
  container.appendChild(card);
  return { card, body, footer, actions };
}

/** Render a model into `container`, attach the player and controls. Call destroy() to release everything. */
/** Embeds whose controls the reader pinned, for the life of the app session. */
const pinnedEmbeds = new Set<string>();
/** The chrome fades this long after the pointer stops moving while a diagram plays. */
export const IDLE_MS = 2000;

export function mountModel(container: HTMLElement, model: Model, opts: MountOptions = {}): Mounted {
  const win = container.ownerDocument.defaultView ?? window;
  // Obsidian factories may attach elements immediately; unused controls must be removed.
  const create: ElementFactory = opts.createEl ?? ((tag) => container.createEl(tag));
  const own = opts.slots ? undefined : ownCard(container, create);
  const card = opts.slots?.card ?? own!.card;
  const footer = opts.slots?.footer ?? own!.footer;
  const { stage, wrap, svg } = modelSvg(own?.body ?? container, create, model, opts);
  const zoom = zoomControl(container, stage, svg, create, model, opts);
  const reduced = typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const controls: ControlsSetting = opts.controls ?? 'auto';

  // Caption chip on the stage (storyboards). The SVG draws its own caption when the file asks for a footer.
  const captionItems = model.timeline.items.filter((i) => i.type === 'caption' && !i.skipped && i.label);
  const caption = create('div');
  caption.className = 'fm-caption';
  caption.setAttribute('aria-live', 'polite');
  const hasCaptions = captionItems.length > 0 && !model.view?.footer;
  let captionsOn = opts.captions ?? true;

  let idleSync: (() => void) | undefined;
  // Idle progress line under the stage after the chrome fades.
  const progress = create('div');
  progress.className = 'fm-progress';
  progress.setAttribute('aria-hidden', 'true');
  const sync = () => {
    bar.sync();
    const t = bar.player.t;
    progress.style.setProperty('--fm-progress', String(bar.player.total > 0 ? Math.min(1, t / bar.player.total) : 0));
    const cap = captionItems.filter((i) => i.start <= t + 1e-6 && t < i.end).at(-1);
    caption.textContent = cap?.label ?? '';
    caption.hidden = !hasCaptions || !captionsOn || !cap;
    pill.sync();
    idleSync?.();
    opts.onStatus?.(status());
  };
  const bar = playerBar(create, svg, model, opts, reduced, () => sync());
  const { player } = bar;
  if (opts.initialTime && opts.initialTime > 0) player.seek(Math.min(opts.initialTime, player.total));
  const animated = player.total > 0 && model.timeline.items.some((i) => !i.skipped); // no beats at all: a static diagram
  const showPlayer = animated && controls !== 'hidden';

  const status = (): PlayStatus => {
    const t = player.t;
    const chapters = model.timeline.chapters ?? [];
    const sc = chapters.filter((c) => c.start <= t + 1e-6).at(-1);
    return { beat: bar.beatAt(t), beats: bar.starts.length, scene: sc?.label, caption: caption.hidden ? undefined : caption.textContent ?? undefined, playing: player.playing };
  };

  const ccBtn = iconButton(create, 'Captions', 'captions', () => setCaptions(!captionsOn), opts.icon);
  ccBtn.title = 'Captions (C)';
  const setCaptions = (on: boolean) => {
    captionsOn = on;
    ccBtn.setAttribute('aria-pressed', String(on));
    sync();
    opts.onCaptions?.(on);
  };
  ccBtn.setAttribute('aria-pressed', String(captionsOn));

  // Rest pill (auto-hide): play button, beat dots and "N / M". CSS shows it only while the chrome is hidden.
  const pillEl = create('button');
  pillEl.type = 'button';
  pillEl.className = 'fm-rest-pill';
  const pillPlay = iconSpan(create, 'play', opts.icon);
  pillPlay.classList.add('fm-rest-play');
  const dots = create('span');
  dots.className = 'fm-dots';
  dots.setAttribute('aria-hidden', 'true');
  const count = create('span');
  count.className = 'fm-rest-count';
  pillEl.append(pillPlay, dots, count);
  pillEl.addEventListener('click', () => (bar.interactive ? player.playNext(reduced) : player.toggle()));
  const pill = {
    sync: () => {
      const n = bar.starts.length, b = bar.beatAt(player.t);
      setIcon(pillPlay, player.playing ? 'pause' : 'play', opts.icon);
      pillEl.setAttribute('aria-label', `${player.playing ? 'Pause' : 'Play'}. ${opts.stepWord ?? 'Beat'} ${b} of ${n}`);
      if (n <= 12) {
        while (dots.childElementCount < n) { const d = create('span'); d.className = 'fm-dot'; dots.append(d); }
        Array.from(dots.children).forEach((d, i) => d.classList.toggle('is-done', i < b));
      }
      count.textContent = `${b} / ${n}`;
    },
  };

  // Pin: keeps the chrome visible. Sits bottom-right at rest and at the end of the player bar on hover.
  const pin = iconButton(create, 'Keep controls visible', 'pin', () => setPinned(!card.classList.contains('fm-pinned')), opts.icon);
  pin.classList.add('fm-pin');
  const pinKey = opts.pinKey;
  const setPinned = (on: boolean) => {
    card.classList.toggle('fm-pinned', on);
    pin.setAttribute('aria-pressed', String(on));
    if (pinKey) { if (on) pinnedEmbeds.add(pinKey); else pinnedEmbeds.delete(pinKey); }
  };
  if (pinKey && pinnedEmbeds.has(pinKey)) card.classList.add('fm-pinned');
  pin.setAttribute('aria-pressed', String(card.classList.contains('fm-pinned')));

  if (hasCaptions) stage.append(caption); else caption.remove();
  if (zoom.el) stage.append(zoom.el);

  const added: HTMLElement[] = [];
  if (showPlayer) {
    if (hasCaptions) bar.bar.append(ccBtn); else ccBtn.remove();
    bar.bar.append(bar.speed);
    footer.append(bar.bar);
    added.push(bar.bar);
    if (controls === 'auto') { card.append(pillEl, pin); added.push(pillEl, pin); }
    else { pillEl.remove(); pin.remove(); }
  } else {
    for (const el of [bar.bar, ccBtn, pillEl]) el.remove();
    // A static diagram (no beats) has no pill and no player; the pin keeps the header up.
    if (!animated && controls === 'auto') { card.append(pin); added.push(pin); } else pin.remove();
  }
  card.classList.toggle('fm-has-player', showPlayer);
  card.classList.toggle('fm-static', !animated);
  card.classList.toggle('fm-has-pin', controls === 'auto' && (showPlayer || !animated));
  card.classList.toggle('fm-breakout', !!model.view?.width);
  if (model.view?.width) card.style.setProperty('--fm-wrap-width', model.view.width);

  // Idle: while playing, the chrome fades after IDLE_MS without pointer movement, leaving the caption and a progress line.
  let idleTimer: number | undefined;
  const wake = () => {
    card.classList.remove('fm-idle');
    if (idleTimer) win.clearTimeout(idleTimer);
    idleTimer = undefined;
    if (player.playing && controls === 'auto') idleTimer = win.setTimeout(() => { idleTimer = undefined; card.classList.add('fm-idle'); }, IDLE_MS);
  };
  const idleEvents = ['pointermove', 'pointerdown', 'keydown', 'focusin'] as const;
  if (showPlayer && controls === 'auto') for (const ev of idleEvents) card.addEventListener(ev, wake);
  let wasPlaying = false;
  idleSync = () => { if (player.playing !== wasPlaying) { wasPlaying = player.playing; wake(); } };
  if (showPlayer && controls === 'auto') { stage.append(progress); added.push(progress); } else progress.remove();

  const exportSvg = exportAction(create, stage, model, opts);
  const exportPng = exportPngAction(create, stage, model, opts, () => player.t);

  // Keyboard: works while the diagram has focus, so typing in the note never triggers it.
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', animated ? 'Diagram. Arrow keys step through beats, Space plays or pauses.' : 'Diagram');
  const onKey = (e: KeyboardEvent) => {
    if (!animated || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (t && t !== wrap && t !== card && !t.classList.contains('fm-stage')) return;
    switch (e.key) {
      case 'ArrowRight': if (bar.interactive) player.playNext(reduced); else player.stepForward(); break;
      case 'ArrowLeft': player.stepBack(); break;
      case ' ': if (bar.interactive) player.playNext(reduced); else player.toggle(); break;
      case 'n': case 'N': player.playNext(reduced); break;
      case 'c': case 'C': if (!hasCaptions) return; setCaptions(!captionsOn); break;
      default: return;
    }
    e.preventDefault();
  };
  card.addEventListener('keydown', onKey);

  // A card of its own (HTML export): fit, full screen and a small menu.
  let menu: ReturnType<typeof popover> | undefined;
  const onContext = (e: MouseEvent) => {
    if (!menu || menu.owns(e.target)) return;
    e.preventDefault();
    const r = card.getBoundingClientRect();
    if (e.clientX || e.clientY) menu.open(e.clientX - r.left, e.clientY - r.top);
    else menu.open(16, 16);
  };
  if (own) {
    const entries = (): MenuEntry[] => [
      ...(animated ? [{ label: player.playing ? 'Pause' : 'Play', icon: player.playing ? 'pause' : 'play', run: () => player.toggle() }, 'separator' as const] : []),
      { label: 'Export animated SVG', icon: 'download', run: exportSvg },
      { label: 'Export PNG', icon: 'image', run: exportPng },
    ];
    menu = popover(create, card, entries, (open) => card.classList.toggle('fm-menu-open', open), opts.icon);
    const more = iconButton(create, 'More options', 'more-horizontal', () => {
      const r = card.getBoundingClientRect(), a = more.getBoundingClientRect();
      menu!.open(a.right - r.left - 220, a.bottom - r.top + 4);
    }, opts.icon);
    const fit = iconButton(create, 'Fit to card', 'scan', () => zoom.toggle(), opts.icon);
    const full = iconButton(create, 'Full screen', 'maximize-2', () => {
      if (card.ownerDocument.fullscreenElement === card) void card.ownerDocument.exitFullscreen();
      else void card.requestFullscreen?.().catch(() => undefined);
    }, opts.icon);
    own.actions.append(fit, full, more);
    card.classList.toggle('fm-auto', controls === 'auto');
    card.addEventListener('contextmenu', onContext);
  }

  const unscale = zoom.inSlides ? unscaleBarInSlide(win, card, footer, zoom.refit) : undefined;
  const io = pauseWhenHidden(win, stage, () => player, zoom.refit);

  if (!bar.interactive && reduced) player.seek(player.total); // reduced motion: show the finished state, no autoplay
  else if (!bar.interactive && (opts.autoplay ?? model.animation.autoplay)) player.play();
  sync();

  return {
    player,
    toggleFit: () => zoom.toggle(),
    get fitted() { return zoom.fitted; },
    exportSvg, exportPng, status,
    destroy() {
      if (idleTimer) win.clearTimeout(idleTimer);
      for (const ev of idleEvents) card.removeEventListener(ev, wake);
      unscale?.(); io?.disconnect(); player.destroy(); menu?.destroy();
      card.removeEventListener('keydown', onKey);
      card.removeEventListener('contextmenu', onContext);
      for (const el of added) el.remove();
      if (own) own.card.remove(); else stage.remove();
    },
  };
}
