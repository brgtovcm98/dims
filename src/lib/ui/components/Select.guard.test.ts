import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const componentsDir = dirname(fileURLToPath(import.meta.url));
const uiDir = resolve(componentsDir, '..');
const routesDir = resolve(componentsDir, '../../../routes');
const selectFile = join(componentsDir, 'Select.svelte');

function walkSvelte(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkSvelte(full, out);
    else if (entry.name.endsWith('.svelte')) out.push(full);
  }
  return out;
}

describe('Select guard', () => {
  it('keeps raw <select> elements inside Select.svelte only', () => {
    const roots = [uiDir, routesDir];
    const violations: string[] = [];
    for (const file of roots.flatMap((root) => walkSvelte(root))) {
      if (file === selectFile) continue;
      const source = readFileSync(file, 'utf8');
      if (/<select\b/.test(source)) {
        violations.push(relative(resolve(uiDir, '../..'), file));
      }
    }
    expect(violations).toEqual([]);
    expect(readFileSync(selectFile, 'utf8')).toMatch(/<select\b/);
  });
});
