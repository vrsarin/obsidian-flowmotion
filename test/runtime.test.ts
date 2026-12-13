// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { buildModel } from '../src/model';
import { mountModel } from '../src/runtime/mount';

describe('browser runtime', () => {
  it('mounts a model using standard DOM APIs', async () => {
    const model = await buildModel('nodes: [{ id: a }]');
    const container = document.createElement('div');
    vi.stubGlobal('createEl', undefined);
    try {
      const mounted = mountModel(container, model, { theme: 'light', autoplay: false });
      expect(container.querySelector('.fm-wrap svg')).not.toBeNull();
      expect(container.querySelector('.fm-card-header button')).not.toBeNull();
      mounted.destroy();
      expect(container.querySelector('.fm-wrap')).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('updates diagram sizing and keeps fullscreen styles across screen changes', async () => {
    const model = await buildModel('nodes: [{ id: a }]');
    const container = document.createElement('div');
    const mounted = mountModel(container, { ...model, view: { ...model.view, width: '600px' } }, { height: '50vh', autoplay: false, controls: 'always' });
    const wrap = container.querySelector<HTMLElement>('.fm-wrap')!;
    const svg = container.querySelector<SVGSVGElement>('svg')!;
    const label = container.querySelector<HTMLElement>('.fm-zoom-label')!;
    expect(wrap.style.getPropertyValue('--fm-wrap-width')).toBe('600px');
    expect(svg.style.getPropertyValue('--fm-diagram-max-height')).toBe('50vh');
    expect(label.textContent).toBe('Fit');
    expect(mounted.fitted).toBe(true);
    mounted.toggleFit();
    expect(mounted.fitted).toBe(false);
    expect(label.textContent).toBe('100%');
    expect(svg.style.getPropertyValue('--fm-diagram-max-height')).toBe('none');
    expect(svg.style.getPropertyValue('--fm-diagram-width')).toMatch(/^\d+px$/);
    expect(container.querySelector('.fm-stage')!.classList.contains('fm-zoomed')).toBe(true);
    container.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click();
    expect(label.textContent).toBe('125%');
    container.querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')!.click();
    container.querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')!.click();
    expect(label.textContent).toBe('75%');
    mounted.toggleFit();
    expect(svg.style.getPropertyValue('--fm-diagram-max-height')).toBe('50vh');
    expect(label.textContent).toBe('Fit');
    mounted.destroy();
  });

  it('synchronizes playback controls while playing, paused, and seeking', async () => {
    const model = await buildModel('nodes: [{ id: a }]\nevents: [{ id: work, type: process, node: a, duration: 1000 }]');
    const container = document.createElement('div');
    const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    try {
      const mounted = mountModel(container, model, { autoplay: false });
      const play = container.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!;
      const scrub = container.querySelector<HTMLInputElement>('input[aria-label="Timeline"]')!;
      const beat = container.querySelector<HTMLElement>('.fm-beat')!;
      const fill = container.querySelector<HTMLElement>('.fm-track-fill')!;

      play.click();
      expect(play.getAttribute('aria-label')).toBe('Pause');
      play.click();
      expect(play.getAttribute('aria-label')).toBe('Play');
      scrub.value = '250'; scrub.dispatchEvent(new Event('input'));
      expect(beat.textContent).toBe('Beat 1 of 2');
      expect(parseFloat(fill.style.width)).toBeGreaterThan(0);
      expect(scrub.getAttribute('aria-valuetext')).toBe('Beat 1 of 2');
      mounted.destroy();
    } finally {
      request.mockRestore(); cancel.mockRestore();
    }
  });

  it('uses the supplied Obsidian element factory when available', async () => {
    const model = await buildModel('nodes: [{ id: a }]');
    const container = document.createElement('div');
    const spy = vi.spyOn(window, 'createEl');
    try {
      const mounted = mountModel(container, model, { createEl, autoplay: false });
      expect(spy).toHaveBeenCalled();
      expect(container.querySelector('.fm-wrap svg')).not.toBeNull();
      expect(container.querySelector('.fm-card-header button')).not.toBeNull();
      mounted.destroy();
    } finally { spy.mockRestore(); }
  });
});
