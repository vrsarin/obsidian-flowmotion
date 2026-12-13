/** Creates an element. Obsidian's factories may attach it at once, so callers must place or remove every element they make. */
export type ElementFactory = <K extends keyof HTMLElementTagNameMap>(tag: K) => HTMLElementTagNameMap[K];

/** Draws a named Lucide icon into an element. Obsidian passes its own `setIcon`; other hosts get the text fallback. */
export type IconFactory = (el: HTMLElement, name: string) => void;

/** Text stand-ins for hosts without Lucide (tests, the standalone HTML export). */
const FALLBACK: Record<string, string> = {
  play: '▶', pause: '⏸', 'skip-back': '⏮', 'skip-forward': '⏭', 'chevron-down': '▾', 'chevron-up': '▴',
  captions: 'CC', 'maximize-2': '⤢', scan: '⛶', 'external-link': '↗', 'more-horizontal': '⋯', eye: '◉',
  code: '‹›', columns: '◫', monitor: '▭', 'help-circle': '?', pin: '📌', workflow: '◇', lock: '🔒',
  copy: '⧉', 'file-text': '▤', 'alert-triangle': '⚠', 'file-question': '?', minus: '−', plus: '+', x: '×',
  pencil: '✎', 'file-plus': '+', download: '⤓', 'folder-open': '▤', 'list-tree': '☰', info: 'i', 'rotate-ccw': '↺',
  square: '■', 'step-forward': '⏭', image: '▣', link: '🔗',
};

export function setIcon(el: HTMLElement, name: string, icon?: IconFactory): void {
  el.replaceChildren();
  if (icon) icon(el, name);
  else el.textContent = FALLBACK[name] ?? '';
}

/** A square icon button (28 px; 44 px on touch screens). The label is the accessible name and the tooltip. */
export function iconButton(create: ElementFactory, label: string, name: string, onClick: () => void, icon?: IconFactory): HTMLButtonElement {
  const b = create('button');
  b.type = 'button'; b.className = 'fm-btn fm-icon-btn';
  b.setAttribute('aria-label', label); b.title = label;
  const i = create('span');
  i.className = 'fm-icon'; i.setAttribute('aria-hidden', 'true');
  setIcon(i, name, icon);
  b.append(i);
  b.addEventListener('click', onClick);
  return b;
}

/** An inline icon span (decorative). */
export function iconSpan(create: ElementFactory, name: string, icon?: IconFactory): HTMLSpanElement {
  const i = create('span');
  i.className = 'fm-icon'; i.setAttribute('aria-hidden', 'true');
  setIcon(i, name, icon);
  return i;
}

/** A small bordered key hint, e.g. "1" or "?". */
export function keyHint(create: ElementFactory, key: string): HTMLElement {
  const k = create('kbd');
  k.className = 'fm-key';
  k.textContent = key;
  return k;
}
