// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildModel } from '../src/model';
import { mountView, type ViewOptions } from '../src/runtime/views';
import { mountModel } from '../src/runtime/mount';

const ANIMATED = 'nodes: [{ id: a }, { id: b }]\nedges: [{ id: e, from: a, to: b }]\nevents: [{ id: p1, type: process, node: a, duration: 1000 }, { id: p2, type: process, node: b, duration: 1000 }]';
const STORY = readFileSync('examples/scene-presentation.flow', 'utf8');
const STORY_CHIP = STORY.replace('footer: true\n', '');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
});

async function view(src: string, opts: ViewOptions = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const mounted = mountView(container, await buildModel(src), src, { autoplay: false, ...opts });
  const card = container.querySelector<HTMLElement>('.fm-card')!;
  return { container, card, mounted };
}

const labels = (root: ParentNode) =>
  Array.from(root.querySelectorAll('.fm-menu [role^="menuitem"] .fm-menu-label')).map((l) => l.firstChild?.textContent);
const item = (root: ParentNode, label: string) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('.fm-menu [role^="menuitem"]')).find((b) => b.querySelector('.fm-menu-label')?.firstChild?.textContent === label)!;
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));

describe('card header', () => {
  it('shows the title, badge, file link and subtitle', async () => {
    const onRevealSource = vi.fn();
    const onOpenEditor = vi.fn();
    const { card } = await view(ANIMATED, { title: 'Order flow', badge: 'YAML', fileLabel: 'flows/order.flow', subtitle: 'in this note · lines 3–9', onRevealSource, onOpenEditor });
    expect(card.querySelector('.fm-card-title')!.textContent).toBe('Order flow');
    expect(card.querySelector('.fm-card-badge')!.textContent).toBe('YAML');
    expect(card.querySelector('.fm-card-subtitle')!.textContent).toContain('lines 3–9');
    const link = card.querySelector<HTMLAnchorElement>('.fm-card-file')!;
    expect(link.title).toBe('Open flows/order.flow');
    link.click();
    expect(onRevealSource).toHaveBeenCalledOnce();
    card.querySelector<HTMLButtonElement>('.fm-card-header [aria-label="Open in web editor"]')!.click();
    expect(onOpenEditor).toHaveBeenCalledOnce();
  });

  it('switches modes with the segmented control and number keys', async () => {
    const onMode = vi.fn();
    const { card, mounted } = await view(ANIMATED, { switcher: 'names', onMode });
    const segs = Array.from(card.querySelectorAll<HTMLButtonElement>('.fm-seg:not(.fm-seg-tool)'));
    expect(segs.map((s) => s.getAttribute('aria-label'))).toEqual(['View', 'Source', 'Split']);
    expect(segs[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(card.classList.contains('fm-auto')).toBe(true);
    segs[1]!.click();
    expect(mounted.mode).toBe('source');
    expect(card.dataset.mode).toBe('source');
    expect(card.classList.contains('fm-auto')).toBe(false);
    expect(card.querySelector<HTMLButtonElement>('[aria-label="Fit to card"]')!.hidden).toBe(true);
    key(card, '3');
    expect(mounted.mode).toBe('split');
    key(card, '1');
    expect(mounted.mode).toBe('view');
    key(card, '2', { ctrlKey: true });
    expect(mounted.mode).toBe('view');
    const select = card.querySelector('select')!;
    key(select, '2');
    expect(mounted.mode).toBe('view');
    key(card, 'z');
    expect(onMode).toHaveBeenCalledTimes(3);
  });

  it('opens a compact switcher menu', async () => {
    const { card, mounted } = await view(ANIMATED, { switcher: 'compact' });
    const btn = card.querySelector<HTMLButtonElement>('.fm-switch-compact .fm-seg')!;
    expect(btn.getAttribute('aria-label')).toBe('View: View');
    btn.click();
    expect(card.classList.contains('fm-menu-open')).toBe(true);
    item(card, 'Split').click();
    expect(mounted.mode).toBe('split');
    expect(card.querySelector('.fm-switch-compact .fm-seg')!.getAttribute('aria-label')).toBe('View: Split');
  });

  it('shows a hint that opens help when the switcher is off', async () => {
    const { card, mounted } = await view(ANIMATED, { switcher: 'off' });
    card.querySelector<HTMLButtonElement>('.fm-hint')!.click();
    expect(document.querySelector('.fm-dialog')).not.toBeNull();
    mounted.destroy();
    expect(document.querySelector('.fm-dialog')).toBeNull();
  });

  it('keeps the header out of a .flow tab', async () => {
    const { card } = await view(ANIMATED, { inTab: true, switcher: 'off' });
    expect(card.classList.contains('fm-in-tab')).toBe(true);
    expect(card.classList.contains('fm-auto')).toBe(false);
    expect(card.querySelector('.fm-hint')).toBeNull();
  });
});

describe('card menu (S13)', () => {
  it('lists tasks first, then file actions and exports', async () => {
    const calls: string[] = [];
    const cb = (n: string) => () => calls.push(n);
    const model = await buildModel(ANIMATED);
    const container = document.createElement('div');
    document.body.append(container);
    const mounted = mountView(container, model, ANIMATED, {
      autoplay: false, onOpenEditor: cb('editor'), onEditBlock: cb('edit'), onCopyPath: cb('path'), onCopySource: cb('copy'),
      onCopyEmbed: cb('embed'), onRevealSource: cb('reveal'), onReplaceFile: cb('replace'),
    });
    const card = container.querySelector<HTMLElement>('.fm-card')!;
    card.querySelector('.fm-wrap')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    expect(card.querySelector('.fm-menu-heading')!.textContent).toBe('What do you want to do?');
    expect(labels(card)).toEqual([
      'Watch how it works', 'Read or edit the text', 'Match a box to its text', 'Show it to people', 'Use the full web editor…', 'Which one do I need?',
      'Edit block in note', 'Copy path of diagram file', 'Copy source', 'Copy embed', 'Reveal file', 'Export animated SVG', 'Export PNG',
      'Replace with downloaded file…',
    ]);
    expect(item(card, 'Watch how it works').classList.contains('is-current')).toBe(true);
    expect(item(card, 'Watch how it works').querySelector('.fm-here')!.textContent).toBe('You are here');
    for (const l of ['Edit block in note', 'Copy path of diagram file', 'Copy source', 'Copy embed', 'Reveal file', 'Replace with downloaded file…', 'Use the full web editor…']) {
      card.querySelector('.fm-wrap')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      item(card, l).click();
    }
    expect(calls).toEqual(['edit', 'path', 'copy', 'embed', 'reveal', 'replace', 'editor']);
    card.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.click();
    item(card, 'Read or edit the text').click();
    expect(mounted.mode).toBe('source');
    // Source text keeps the native menu.
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    card.querySelector('.fm-source')!.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    mounted.destroy();
  });

  it('opens help from the menu', async () => {
    const { card } = await view(ANIMATED);
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    item(card, 'Which one do I need?').click();
    expect(document.querySelector('#fm-help-title')!.textContent).toBe('Which view do I need?');
  });
});

describe('help dialog (S14)', () => {
  it('chooses with number keys, traps focus and closes with Escape', async () => {
    const { card, mounted } = await view(ANIMATED, { onOpenEditor: vi.fn() });
    key(card, '?');
    const tiles = Array.from(document.querySelectorAll<HTMLButtonElement>('.fm-tile'));
    expect(tiles).toHaveLength(5);
    expect(document.activeElement).toBe(tiles[0]);
    expect(tiles[0]!.querySelector('.fm-here')).not.toBeNull();
    key(document, 'Tab');
    expect(document.activeElement).toBe(tiles[1]);
    key(document, 'Tab', { shiftKey: true });
    key(document, 'Tab', { shiftKey: true });
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Close');
    key(document, '2');
    expect(document.querySelector('.fm-dialog')).toBeNull();
    expect(mounted.mode).toBe('source');

    mounted.help();
    key(document, 'Escape');
    expect(document.querySelector('.fm-dialog')).toBeNull();

    mounted.help();
    document.querySelector('.fm-dialog-backdrop')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.querySelector('.fm-dialog')).toBeNull();

    mounted.help();
    document.querySelector<HTMLButtonElement>('.fm-dialog [aria-label="Close"]')!.click();
    expect(document.querySelector('.fm-dialog')).toBeNull();

    mounted.help();
    document.querySelectorAll<HTMLButtonElement>('.fm-tile')[2]!.click();
    expect(mounted.mode).toBe('split');
  });
});

describe('present (S10)', () => {
  it('goes full screen from Source, shows a HUD and comes back', async () => {
    const onPresent = vi.fn();
    const { card, mounted } = await view(STORY, { mode: 'source', onPresent });
    const request = vi.fn().mockResolvedValue(undefined);
    card.requestFullscreen = request;
    key(card, 'p');
    expect(mounted.mode).toBe('view');
    expect(request).toHaveBeenCalledOnce();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => card });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(card.classList.contains('fm-present')).toBe(true);
    expect(onPresent).toHaveBeenLastCalledWith(true);
    expect(card.querySelector('.fm-hud')!.textContent).toMatch(/Beat 1 of \d+/);
    expect(card.querySelector('[aria-label="Present"]')!.getAttribute('aria-pressed')).toBe('true');
    const exit = vi.fn().mockResolvedValue(undefined);
    (document as unknown as { exitFullscreen: unknown }).exitFullscreen = exit;
    key(card, '4');
    expect(exit).toHaveBeenCalled();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(card.classList.contains('fm-present')).toBe(false);
    expect(onPresent).toHaveBeenLastCalledWith(false);
  });

  it('does nothing without the Fullscreen API', async () => {
    const { card, mounted } = await view(ANIMATED);
    (card as { requestFullscreen?: unknown }).requestFullscreen = undefined;
    mounted.present();
    expect(card.classList.contains('fm-present')).toBe(false);
  });
});

describe('player chrome', () => {
  it('drives captions, scenes, pin, rest pill and keys', async () => {
    const onCaptions = vi.fn();
    const { card, mounted } = await view(STORY_CHIP, { onCaptions, controls: 'auto' });
    expect(card.classList.contains('fm-has-player')).toBe(true);
    expect(card.classList.contains('fm-has-pin')).toBe(true);
    const caption = card.querySelector<HTMLElement>('.fm-caption')!;
    const cc = card.querySelector<HTMLButtonElement>('[aria-label="Captions"]')!;
    expect(cc.getAttribute('aria-pressed')).toBe('true');
    const scene = card.querySelector<HTMLSelectElement>('select[aria-label="Scene"]')!;
    expect(scene.options.length).toBeGreaterThan(1);
    scene.value = '1'; scene.dispatchEvent(new Event('change'));
    expect(mounted.currentTime).toBeGreaterThan(0);
    expect(caption.hidden).toBe(false);
    cc.click();
    expect(caption.hidden).toBe(true);
    expect(onCaptions).toHaveBeenLastCalledWith(false);
    const wrap = card.querySelector<HTMLElement>('.fm-wrap')!;
    key(wrap, 'c');
    expect(onCaptions).toHaveBeenLastCalledWith(true);
    const t0 = mounted.currentTime;
    key(wrap, 'ArrowRight');
    expect(mounted.currentTime).toBeGreaterThan(t0);
    key(wrap, 'ArrowLeft');
    key(wrap, ' ');
    key(wrap, ' ');
    key(wrap, 'N');
    key(wrap, 'q');
    const pill = card.querySelector<HTMLButtonElement>('.fm-rest-pill')!;
    expect(pill.querySelector('.fm-rest-count')!.textContent).toMatch(/^\d+ \/ \d+$/);
    expect(pill.querySelectorAll('.fm-dot').length).toBeGreaterThan(0);
    const before = pill.getAttribute('aria-label')!.split('.')[0];
    pill.click();
    expect(pill.getAttribute('aria-label')!.split('.')[0]).not.toBe(before);
    pill.click();
    const pin = card.querySelector<HTMLButtonElement>('.fm-pin')!;
    pin.click();
    expect(card.classList.contains('fm-pinned')).toBe(true);
    expect(pin.getAttribute('aria-pressed')).toBe('true');
    card.querySelector<HTMLButtonElement>('[aria-label="Fit to card"]')!.click();
    expect(card.querySelector('.fm-zoom-label')!.textContent).toBe('100%');
    mounted.destroy();
    expect(card.isConnected).toBe(false);
  });

  it('uses a step-forward play button in interactive mode', async () => {
    const container = document.createElement('div');
    const m = mountModel(container, await buildModel(`interactive: true\n${STORY}`), { autoplay: false, controls: 'always' });
    const wrap = container.querySelector<HTMLElement>('.fm-wrap')!;
    vi.spyOn(m.player, 'playNext');
    key(wrap, 'ArrowRight');
    key(wrap, ' ');
    expect(m.player.playNext).toHaveBeenCalledTimes(2);
    expect(m.status().beats).toBeGreaterThan(1);
    m.destroy();
  });

  it('hides the player when controls are hidden', async () => {
    const { card } = await view(ANIMATED, { controls: 'hidden' });
    expect(card.querySelector('.fm-player')).toBeNull();
    expect(card.querySelector('.fm-rest-pill')).toBeNull();
    expect(card.classList.contains('fm-has-player')).toBe(false);
  });
});

describe('source pane', () => {
  it('numbers lines from firstLine and wires copy and edit', async () => {
    const onCopySource = vi.fn();
    const onOpenEditor = vi.fn();
    const { card } = await view('nodes:\n  - id: a\n', { mode: 'source', firstLine: 9, sourceLabel: 'note.md', onCopySource, onOpenEditor });
    const pre = card.querySelector<HTMLElement>('pre.fm-source')!;
    expect(pre.style.getPropertyValue('counter-reset')).toBe('fm-line 8');
    expect(pre.querySelectorAll('.fm-line')).toHaveLength(2);
    expect(card.querySelector('.fm-source-name')!.textContent).toBe('note.md');
    expect(card.querySelector('.fm-source-badge')!.textContent).toContain('Read-only');
    card.querySelector<HTMLButtonElement>('.fm-source-header [aria-label="Copy source"]')!.click();
    card.querySelector<HTMLButtonElement>('.fm-link-btn')!.click();
    expect(onCopySource).toHaveBeenCalledOnce();
    expect(onOpenEditor).toHaveBeenCalledOnce();
  });
});
