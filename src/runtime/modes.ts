/** How a diagram is shown: the diagram, its source text, or both side by side. */
export type ViewMode = 'view' | 'source' | 'split';
export const VIEW_MODES: readonly ViewMode[] = ['view', 'source', 'split'];
export const VIEW_LABEL: Record<ViewMode, string> = { view: 'View', source: 'Source', split: 'Split' };

/** Playback controls: hidden until hover or focus (auto), always shown, or removed. */
export type ControlsSetting = 'auto' | 'always' | 'hidden';

/** Floating view switcher: off, or how much of each button is shown. */
export type SwitcherStyle = 'off' | 'compact' | 'icons' | 'names';

/** A block's `controls: true | false` overrides the setting; no value keeps the setting. */
export function resolveControls(block: boolean | undefined, setting: ControlsSetting): ControlsSetting {
  if (block === true) return 'always';
  if (block === false) return 'hidden';
  return setting;
}

export function isViewMode(value: unknown): value is ViewMode {
  return typeof value === 'string' && (VIEW_MODES as readonly string[]).includes(value);
}
