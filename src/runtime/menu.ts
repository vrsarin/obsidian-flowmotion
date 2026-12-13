import { keyHint, setIcon, type ElementFactory, type IconFactory } from './dom';

export interface MenuItem {
  label: string;
  run: () => void;
  /** Set for a choice (View / Source / Split): shows a check mark. */
  checked?: boolean;
  /** Lucide icon name shown before the label. */
  icon?: string;
  /** Muted name after the label, e.g. the view a task opens ("View"). */
  hint?: string;
  /** Muted second line under the label. */
  detail?: string;
  /** Single-key shortcut shown at the end in a small box. */
  key?: string;
  /** Marks the view already open ("You are here"). */
  current?: boolean;
  disabled?: boolean;
}
/** A muted heading such as "What do you want to do?". */
export interface MenuHeading { heading: string }
export type MenuEntry = MenuItem | MenuHeading | 'separator';

export interface Popover {
  readonly isOpen: boolean;
  open(x: number, y: number): void;
  close(restoreFocus?: boolean): void;
  /** True when the target is inside the menu (so the diagram's own menu handlers can ignore it). */
  owns(target: EventTarget | null): boolean;
  destroy(): void;
}

/**
 * A small menu anchored inside `host` (position: relative). Arrow keys move between items, Escape or Tab closes it,
 * a pointer press outside closes it, and the item that opened it gets focus back on Escape or choice.
 */
export function popover(create: ElementFactory, host: HTMLElement, entries: () => MenuEntry[], onChange: (open: boolean) => void, icon?: IconFactory): Popover {
  const doc = host.ownerDocument;
  const el = create('div');
  el.className = 'fm-menu';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', 'Diagram menu');
  el.hidden = true;
  host.appendChild(el);
  let isOpen = false;
  let returnTo: HTMLElement | null = null;

  const items = (): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)'));

  const onPointerDown = (e: Event) => {
    if (!el.contains(e.target as Node | null)) close(false);
  };

  function close(restoreFocus = false) {
    if (!isOpen) return;
    isOpen = false;
    el.hidden = true;
    doc.removeEventListener('pointerdown', onPointerDown, true);
    onChange(false);
    if (restoreFocus) returnTo?.focus();
  }

  function open(x: number, y: number) {
    if (isOpen) close(false);
    el.replaceChildren();
    const active = doc.activeElement;
    returnTo = active && host.contains(active) ? (active as HTMLElement) : host;
    for (const entry of entries()) {
      if (entry === 'separator') {
        el.appendChild(create('hr'));
        continue;
      }
      if ('heading' in entry) {
        const h = create('div');
        h.className = 'fm-menu-heading';
        h.textContent = entry.heading;
        el.appendChild(h);
        continue;
      }
      el.appendChild(menuItem(create, entry, icon, () => close(true)));
    }
    el.style.left = `${Math.max(0, x)}px`;
    el.style.top = `${Math.max(0, y)}px`;
    el.hidden = false;
    // Keep the menu inside the card when it opens near the right or bottom edge.
    const maxX = host.clientWidth - el.offsetWidth - 8, maxY = host.clientHeight - el.offsetHeight - 8;
    if (maxX > 0 && x > maxX) el.style.left = `${maxX}px`;
    if (maxY > 0 && y > maxY) el.style.top = `${maxY}px`;
    isOpen = true;
    doc.addEventListener('pointerdown', onPointerDown, true);
    onChange(true);
    items()[0]?.focus();
  }

  el.addEventListener('keydown', (e) => {
    const list = items();
    const i = list.indexOf(doc.activeElement as HTMLButtonElement);
    const n = list.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1;
      list[next]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  });

  return {
    get isOpen() { return isOpen; },
    open,
    close,
    owns: (target) => target instanceof Node && el.contains(target),
    destroy() {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      el.remove();
    },
  };
}

function menuItem(create: ElementFactory, entry: MenuItem, icon: IconFactory | undefined, close: () => void): HTMLButtonElement {
  const b = create('button');
  b.type = 'button';
  b.className = 'fm-menu-item';
  if (entry.detail) b.classList.add('fm-menu-rich');
  if (entry.current) b.classList.add('is-current');
  b.disabled = entry.disabled === true;
  if (entry.checked === undefined) b.setAttribute('role', 'menuitem');
  else { b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(entry.checked)); }
  if (entry.icon) {
    const i = create('span');
    i.className = 'fm-icon fm-menu-icon';
    i.setAttribute('aria-hidden', 'true');
    setIcon(i, entry.icon, icon);
    b.append(i);
  }
  const text = create('span');
  text.className = 'fm-menu-text';
  const line = create('span');
  line.className = 'fm-menu-label';
  line.textContent = entry.label;
  text.append(line);
  if (entry.hint) {
    const hint = create('span');
    hint.className = 'fm-menu-hint';
    hint.textContent = ` · ${entry.hint}`;
    line.append(hint);
  }
  if (entry.detail) {
    const detail = create('span');
    detail.className = 'fm-menu-detail';
    detail.textContent = entry.detail;
    text.append(detail);
  }
  b.append(text);
  if (entry.current) {
    const chip = create('span');
    chip.className = 'fm-here';
    chip.textContent = 'You are here';
    b.append(chip);
  } else if (entry.key) b.append(keyHint(create, entry.key));
  b.addEventListener('click', () => { close(); entry.run(); });
  return b;
}
