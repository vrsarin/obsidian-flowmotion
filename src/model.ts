import { parseDiagram } from './core/parse';
import { buildTimeline } from './core/timeline';
import { DiagramError } from './core/types';
import { layoutDiagram } from './layout/elk';
import { layoutStory } from './layout/flex';
import type { Model } from './render/model';
import { isTextSource, parseText } from './text/parse';
import { detectKind, parseStoryboard } from './story/parse';
import { buildStoryTimeline } from './story/timeline';

export type { Model };

/** YAML text -> renderable model (parse, validate, layout, schedule). Throws DiagramError on invalid input.
 *  Accepts both event diagrams (nodes/flows/events) and storyboards (elements/scenes). */
export async function buildModel(source: string): Promise<Model> {
  // Name the real problem: otherwise a draw.io file fails with a YAML error.
  if (/^\s*</.test(source) && /mxfile|mxGraphModel/.test(source))
    throw new DiagramError(['draw.io diagrams are not supported in FlowMotion 2.0. Use version 1.0.5 to view this file.']);
  if (!isTextSource(source) && detectKind(source) === 'storyboard') {
    const sb = parseStoryboard(source);
    return { id: sb.id, title: sb.title !== 'storyboard' ? sb.title : undefined, animation: { autoplay: true, loop: true, speed: 1 }, layout: layoutStory(sb), timeline: buildStoryTimeline(sb), view: sb.view };
  }
  const d = isTextSource(source) ? parseText(source) : parseDiagram(source);
  return { id: d.id, animation: d.animation, layout: await layoutDiagram(d), timeline: buildTimeline(d), view: d.view };
}
