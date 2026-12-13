// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { buildModel } from '../src/model';
import { isViewMode, resolveControls } from '../src/runtime/modes';
import { popover, type MenuEntry } from '../src/runtime/menu';
import { mountView } from '../src/runtime/views';
import type { ElementFactory } from "../src/runtime/dom";

const create: ElementFactory = (tag) => document.createElement(tag);
const SRC = 'nodes: [{ id: a }]';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('modes', () => {
  it('resolves block overrides over the setting', () => {
    expect(resolveControls(true, 'auto')).toBe('always');
    expect(resolveControls(false, 'always')).toBe('hidden');
    expect(resolveControls(undefined, 'auto')).toBe('auto');
  });

  it('accepts only known view modes', () => {
    expect(isViewMode('split')).toBe(true);
    expect(isViewMode('fullscreen')).toBe(false);
    expect(isViewMode(3)).toBe(false);
  });
});

describe('popover menu', () => {
  function setup(entries: MenuEntry[], onChange = vi.fn()) {
    const host = document.createElement('div');
    document.body.append(host);
    const trigger = document.createElement('button');
    host.append(trigger);
    trigger.focus();
    const menu = popover(create, host, () => entries, onChange);
    return { host, trigger, menu, onChange };
  }
  const items = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));

  it('opens with menu items, radios with aria-checked, and separators', () => {
    const run = vi.fn();
    const { host, menu, onChange } = setup([
      { label: 'Copy', run },
      'separator',
      { label: 'View', run, checked: true },
      { label: 'Source', run, checked: false },
    ]);
    menu.open(10, 20);
    expect(menu.isOpen).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(host.querySelector('hr')).not.toBeNull();
    const list = items(host);
    expect(list[0]!.getAttribute('role')).toBe('menuitem');
    expect(list[1]!.getAttribute('role')).toBe('menuitemradio');
    expect(list[1]!.getAttribute('aria-checked')).toBe('true');
    expect(list[2]!.getAttribute('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(list[0]!);
  });

  it('moves focus with arrow keys and wraps at both ends', () => {
    const { host, menu } = setup([{ label: 'A', run: vi.fn() }, { label: 'B', run: vi.fn() }]);
    menu.open(0, 0);
    const el = host.querySelector<HTMLElement>('.fm-menu')!;
    const list = items(host);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(list[1]!);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(list[0]!);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(list[1]!);
  });

  it('closes on Escape and returns focus to the opener', () => {
    const { trigger, menu } = setup([{ label: 'A', run: vi.fn() }]);
    menu.open(0, 0);
    const el = trigger.parentElement!.querySelector<HTMLElement>('.fm-menu')!;
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.isOpen).toBe(false);
    expect(el.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Tab without moving focus back', () => {
    const { host, menu, onChange } = setup([{ label: 'A', run: vi.fn() }]);
    menu.open(0, 0);
    host.querySelector<HTMLElement>('.fm-menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(menu.isOpen).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('runs a chosen item and closes', () => {
    const run = vi.fn();
    const { host, menu } = setup([{ label: 'Go', run }]);
    menu.open(0, 0);
    items(host)[0]!.click();
    expect(run).toHaveBeenCalledOnce();
    expect(menu.isOpen).toBe(false);
  });

  it('closes on a pointer press outside but not inside', () => {
    const { host, menu } = setup([{ label: 'A', run: vi.fn() }]);
    menu.open(0, 0);
    items(host)[0]!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.isOpen).toBe(true);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.isOpen).toBe(false);
  });

  it('reports ownership, ignores close when already closed, and cleans up on destroy', () => {
    const { host, menu, onChange } = setup([{ label: 'A', run: vi.fn() }]);
    menu.close();
    expect(onChange).not.toHaveBeenCalled();
    menu.open(5, -3);
    const el = host.querySelector<HTMLElement>('.fm-menu')!;
    expect(el.style.left).toBe('5px');
    expect(el.style.top).toBe('0px');
    expect(menu.owns(items(host)[0]!)).toBe(true);
    expect(menu.owns(document.body)).toBe(false);
    expect(menu.owns(null)).toBe(false);
    menu.open(1, 1); // reopening replaces the items
    expect(items(host)).toHaveLength(1);
    menu.destroy();
    expect(host.querySelector('.fm-menu')).toBeNull();
  });
});

describe('mountView', () => {
  async function model() {
    return buildModel(SRC);
  }

  it('starts in View with a named switcher and reports mode changes', async () => {
    const onMode = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const mounted = mountView(container, await model(), SRC, { onMode });
    expect(mounted.mode).toBe('view');
    const sw = container.querySelector('.fm-switcher')!;
    expect(sw.classList.contains('fm-switch-names')).toBe(true);
    const source = sw.querySelectorAll<HTMLButtonElement>("button")[1]!;
    expect(source.textContent).toContain('Source');
    expect(source.getAttribute('aria-pressed')).toBe('false');
    source.click();
    expect(mounted.mode).toBe('source');
    expect(onMode).toHaveBeenCalledWith('source');
    expect(source.getAttribute('aria-pressed')).toBe('true');
    mounted.show('source'); // unchanged: no second callback
    expect(onMode).toHaveBeenCalledTimes(1);
    mounted.destroy();
    expect(container.querySelector('.fm-view')).toBeNull();
  });

  it('shows the source text read-only in a labelled region', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const mounted = mountView(container, await model(), '<b>x</b>', { mode: 'source' });
    const pre = container.querySelector<HTMLElement>('pre.fm-source')!;
    expect(pre.getAttribute('aria-label')).toBe('Source');
    expect(pre.querySelector('code')!.textContent).toBe('<b>x</b>\n');
    expect(pre.querySelectorAll('.fm-line')).toHaveLength(1);
    expect(container.querySelector('b')).toBeNull();
    mounted.destroy();
  });

  it('removes the switcher when off and shows icons only in compact style', async () => {
    const off = document.createElement('div');
    document.body.append(off);
    mountView(off, await model(), SRC, { switcher: 'off' });
    expect(off.querySelector('.fm-switcher')).toBeNull();

    const compact = document.createElement('div');
    document.body.append(compact);
    mountView(compact, await model(), SRC, { switcher: 'compact' });
    const btn = compact.querySelector<HTMLButtonElement>('.fm-switch-compact button')!;
    expect(btn.querySelector('.fm-icon')).not.toBeNull();
    expect(btn.getAttribute('aria-label')).toContain('View');
    expect(btn.getAttribute('aria-haspopup')).toBe('menu');
  });

  it('splits with a draggable, keyboard-resizable divider and double-click reset', async () => {
    const onMode = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const mounted = mountView(container, await model(), SRC, { mode: 'split', onMode });
    const split = container.querySelector<HTMLElement>('.fm-split')!;
    const divider = container.querySelector<HTMLElement>('.fm-split-divider')!;
    expect(divider.getAttribute('aria-valuenow')).toBe('40');
    expect(split.style.getPropertyValue('--fm-split-left')).toBe('40%');

    // Keyboard: arrow keys move by 5, Home/End jump to the limits, other keys do nothing.
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('45');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('35');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('35');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('80');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('20');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('35');

    // Pointer drag within a 200px-wide split.
    vi.spyOn(split, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 200 } as DOMRect);
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 100, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('35'); // not dragging yet
    divider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 150, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('75');
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 0, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('20'); // clamped at the minimum
    divider.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 150, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('20'); // stopped

    divider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('40');
    mounted.destroy();
  });

  it('clamps the split at the maximum and handles pointercancel', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const mounted = mountView(container, await model(), SRC, { mode: 'split' });
    const split = container.querySelector<HTMLElement>('.fm-split')!;
    const divider = container.querySelector<HTMLElement>('.fm-split-divider')!;
    vi.spyOn(split, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 200 } as DOMRect);
    divider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('80');
    divider.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 20, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('80');
    mounted.destroy();
  });

  it('ignores drag moves when the split has no width', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const mounted = mountView(container, await model(), SRC, { mode: 'split' });
    const divider = container.querySelector<HTMLElement>('.fm-split-divider')!;
    divider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    divider.dispatchEvent(new MouseEvent('pointermove', { clientX: 90, bubbles: true }));
    expect(divider.getAttribute('aria-valuenow')).toBe('40');
    mounted.destroy();
  });
});
