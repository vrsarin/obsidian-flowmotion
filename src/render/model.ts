import type { Layout } from '../layout/types';
import type { Timeline } from '../core/timeline';
import type { View } from '../core/view';
import type { AnimationDef } from '../core/types';

/** Everything needed to render and play a diagram. JSON-serializable; no Obsidian or ELK dependency. */
export interface Model { id: string; /** Display title written in the file, if any. */ title?: string; animation: AnimationDef; layout: Layout; timeline: Timeline; view?: View }
