import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const componentsDir = dirname(fileURLToPath(import.meta.url));
const uiDir = resolve(componentsDir, '..');
const routesDir = resolve(componentsDir, '../../../routes');
const allowedFiles = new Set(
  ['Checkbox.svelte', 'Radio.svelte', 'Switch.svelte'].map((name) => join(componentsDir, name))
);
const rawChoicePattern = /type\s*=\s*["'](?:checkbox|radio)["']/;
// Second PR (feat/ui-checkbox-2) migrates these four call sites and removes this list.
const pendingMigration = new Set(
  [
    'import/ImportSettingsForm.svelte',
    'notetypes/NoteTypeEditorDialogs.svelte',
    'notetypes/NoteTypeFieldTable.svelte',
    'settings/GeneralSettingsSection.svelte'
  ].map((relativePath) => join(uiDir, relativePath))
);

function walkSvelte(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkSvelte(full, out);
    else if (entry.name.endsWith('.svelte')) out.push(full);
  }
  return out;
}

describe('Checkbox guard', () => {
  it('keeps raw checkbox/radio inputs inside Checkbox, Radio and Switch components only', () => {
    const roots = [uiDir, routesDir];
    const violations: string[] = [];
    for (const file of roots.flatMap((root) => walkSvelte(root))) {
      if (allowedFiles.has(file) || pendingMigration.has(file)) continue;
      const source = readFileSync(file, 'utf8');
      if (rawChoicePattern.test(source)) {
        violations.push(relative(resolve(uiDir, '../..'), file));
      }
    }
    expect(violations).toEqual([]);
    for (const file of allowedFiles) {
      expect(readFileSync(file, 'utf8')).toMatch(rawChoicePattern);
    }
  });
});
