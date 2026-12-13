// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildModel } from '../src/model';
import { mountSource, mountView, type ViewOptions } from '../src/runtime/views';
import { IDLE_MS } from '../src/runtime/mount';

const ANIMATED = 'nodes: [{ id: a }, { id: b }]\nedges: [{ id: e, from: a, to: b }]\nevents: [{ id: p1, type: process, node: a, duration: 1000 }, { id: p2, type: process, node: b, duration: 1000 }]';
const STATIC = 'classDiagram\n  class A';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren(); });

async function view(src: string, opts: ViewOptions = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const mounted = mountView(container, await buildModel(src), src, { autoplay: false, ...opts });
  return { container, card: container.querySelector<HTMLElement>('.fm-card')!, mounted };
}
const key = (t: EventTarget, k: string) => t.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

describe('switcher toolbar (S15)', () => {
  it('is a toolbar with roving focus, Present, Web editor and Help', async () => {
    const onOpenEditor = vi.fn();
    const { card } = await view(ANIMATED, { switcher: 'names', onOpenEditor, keyHints: true, largerControls: true });
    const tb = card.querySelector<HTMLElement>('.fm-switcher')!;
    expect(tb.getAttribute('role')).toBe('toolbar');
    expect(card.classList.contains('fm-larger')).toBe(true);
    const buttons = Array.from(tb.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['View', 'Source', 'Split', 'Present', 'Open in web editor', 'Which view do I need?']);
    expect(tb.querySelector('[role="separator"]')).not.toBeNull();
    expect(tb.querySelectorAll('.fm-key').length).toBeGreaterThanOrEqual(5);
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);
    buttons[0]!.focus();
    key(buttons[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons[1]!.tabIndex).toBe(0);
    expect(buttons[0]!.tabIndex).toBe(-1);
    key(buttons[1]!, 'End');
    expect(document.activeElement).toBe(buttons[5]);
    key(buttons[5]!, 'ArrowRight');
    expect(document.activeElement).toBe(buttons[0]);
    key(buttons[0]!, 'Home');
    key(buttons[0]!, 'x');
    expect(document.activeElement).toBe(buttons[0]);
    buttons[4]!.click();
    expect(onOpenEditor).toHaveBeenCalledOnce();
    buttons[5]!.click();
    expect(document.body.querySelector('[role="dialog"]')!.textContent).toContain('the web editor is optional');
  });

  it('ignores arrow keys when focus is outside the toolbar', async () => {
    const { card } = await view(ANIMATED, { switcher: 'icons' });
    const tb = card.querySelector<HTMLElement>('.fm-switcher')!;
    key(tb, 'ArrowRight');
    expect(card.querySelectorAll('.fm-seg-tool').length).toBe(2); // no web editor without a handler
  });
});

describe('hint chip (S13)', () => {
  it('shows with the switcher off, retires when the host says so, and can be turned off', async () => {
    const used = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const { card } = await view(ANIMATED, { switcher: 'off', onMenuUsed: used });
    expect(card.querySelector('.fm-hint')).not.toBeNull();
    const more = card.querySelector<HTMLButtonElement>('[aria-label="More options"]')!;
    more.click();
    expect(used).toHaveBeenCalledTimes(1);
    expect(card.querySelector('.fm-hint')).not.toBeNull();
    more.click();
    more.click();
    more.click();
    expect(card.querySelector('.fm-hint')).toBeNull();
    const off = await view(ANIMATED, { switcher: 'off', hint: false });
    expect(off.card.querySelector('.fm-hint')).toBeNull();
  });
});

describe('source-only card (S07) and status (S12)', () => {
  it('marks the error line, shows a status line in Source and goes back', async () => {
    const onBack = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const { card } = mountSource(host, 'a\nb\nc', { errorLine: 2, firstLine: 10, onBack });
    expect(card.querySelectorAll('.fm-line-error')).toHaveLength(1);
    expect(card.querySelector('.fm-line-error')!.getAttribute('aria-current')).toBe('true');
    card.querySelector<HTMLButtonElement>('.fm-link-btn')!.click();
    expect(onBack).toHaveBeenCalledOnce();
    const { card: plain } = mountSource(host, 'x');
    expect(plain.querySelector('.fm-line-error')).toBeNull();
    const { card: vc, mounted } = await view(ANIMATED, { badge: 'flowchart' });
    mounted.show('source');
    expect(vc.querySelector('.fm-source-status')!.textContent).toBe('✓ flowchart · 2 nodes · 2 steps');
  });
});

describe('calm controls (A3, A4)', () => {
  it('fades the chrome after 2 s idle while playing and wakes on pointer movement', async () => {
    const { card, mounted } = await view(ANIMATED, { controls: 'auto' });
    vi.useFakeTimers();
    expect(card.classList.contains('fm-idle')).toBe(false);
    mounted.show('view');
    card.querySelector<HTMLButtonElement>('.fm-rest-pill')!.click(); // plays
    vi.advanceTimersByTime(IDLE_MS + 10);
    expect(card.classList.contains('fm-idle')).toBe(true);
    card.dispatchEvent(new Event('pointermove', { bubbles: true }));
    expect(card.classList.contains('fm-idle')).toBe(false);
    vi.advanceTimersByTime(IDLE_MS + 10);
    expect(card.classList.contains('fm-idle')).toBe(true);
    mounted.destroy();
  });

  it('gives a static diagram a pin and no player or pill', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const model = await buildModel(STATIC);
    mountView(container, { ...model, timeline: { ...model.timeline, items: [] } }, STATIC, { autoplay: false, controls: 'auto' });
    const card = container.querySelector<HTMLElement>('.fm-card')!;
    expect(card.classList.contains('fm-static')).toBe(true);
    expect(card.querySelector('.fm-rest-pill')).toBeNull();
    expect(card.querySelector('.fm-player')).toBeNull();
    const pin = card.querySelector<HTMLButtonElement>('.fm-pin')!;
    pin.click();
    expect(card.classList.contains('fm-pinned')).toBe(true);
  });

  it('remembers a pin for the same embed and uses Step for inline diagrams', async () => {
    const a = await view(ANIMATED, { controls: 'auto', pinKey: 'note.md\nx', stepWord: 'Step' });
    a.card.querySelector<HTMLButtonElement>('.fm-pin')!.click();
    expect(a.card.querySelector('.fm-beat')!.textContent).toMatch(/^Step 1 of/);
    a.mounted.destroy();
    const b = await view(ANIMATED, { controls: 'auto', pinKey: 'note.md\nx' });
    expect(b.card.classList.contains('fm-pinned')).toBe(true);
    b.card.querySelector<HTMLButtonElement>('.fm-pin')!.click();
    expect(b.card.classList.contains('fm-pinned')).toBe(false);
    const c = await view(ANIMATED, { controls: 'auto', pinKey: 'note.md\nx' });
    expect(c.card.classList.contains('fm-pinned')).toBe(false);
  });

  it('marks a diagram with a width as breakout', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const model = await buildModel(ANIMATED);
    mountView(container, { ...model, view: { ...model.view, width: '900px' } }, ANIMATED, { autoplay: false });
    const card = container.querySelector<HTMLElement>('.fm-card')!;
    expect(card.classList.contains('fm-breakout')).toBe(true);
    expect(card.style.getPropertyValue('--fm-wrap-width')).toBe('900px');
  });
});
