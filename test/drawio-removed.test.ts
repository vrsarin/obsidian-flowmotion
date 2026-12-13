import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DiagramError } from '../src/core/types';
import { buildModel } from '../src/model';

describe('draw.io sources are no longer rendered (D-08)', () => {
  for (const name of ['devops.drawio', 'devops-saved.drawio.svg']) {
    it(`${name} is rejected like any other unsupported input`, async () => {
      const source = readFileSync(`test/fixtures/${name}`, 'utf8');
      await expect(buildModel(source)).rejects.toBeInstanceOf(DiagramError);
      await expect(buildModel(source)).rejects.toThrow(/draw\.io diagrams are not supported.*1\.0\.5/);
    });
  }
});
