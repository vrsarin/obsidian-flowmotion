import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildModel } from '../src/model';

// Every sample in examples/ must build without errors (Phase 2 "done when").
const dir = join(__dirname, '..', 'examples');
const files = readdirSync(dir).filter((f) => /\.(ya?ml|flow|mmd|puml)$/.test(f));

describe('examples/', () => {
  it('finds sample files', () => {
    expect(files.length).toBeGreaterThan(0);
  });
  for (const f of files) {
    it(`renders ${f}`, async () => {
      const model = await buildModel(readFileSync(join(dir, f), 'utf8'));
      expect(model).toBeDefined();
    });
  }
});
