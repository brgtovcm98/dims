import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => readFileSync(join(root, relative), 'utf8');

const noteList = read('notes/NoteList.svelte');
const noteEditor = read('notes/NoteEditor.svelte');
const notesDialog = read('notes/ConfirmDialog.svelte');
const appNav = read('components/AppNav.svelte');
const baseCss = read('styles/base.css');
const settings = read('settings/SettingsScreen.svelte');
const noteTypeEditor = read('notetypes/NoteTypeEditor.svelte');

function zIndex(source: string, selector: string): number {
  const match = source.match(
    new RegExp(`${selector.replace('.', '\\.')}\\s*\\{[^}]*z-index:\\s*(\\d+)`, 's')
  );
  if (!match) throw new Error(`z-index not found for ${selector}`);
  return Number(match[1]);
}

describe('phone 360px layout guards (H 2절, P04 overflow fix)', () => {
  it('constrains P04 screen/list/select widths and gives the bottom nav room', () => {
    expect(noteList).toMatch(
      /\.notes-screen\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteList).toMatch(
      /\.body\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteList).toMatch(
      /\.filters input,\s*\.filters select,\s*\.bulk input,\s*\.bulk select\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteList).toMatch(/\.bulk\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(noteList).toMatch(
      /\.bulk label\s*\{[^}]*flex:\s*1 1 180px;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteList).toContain('padding-bottom: calc(84px + env(safe-area-inset-bottom));');
    expect(noteList).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(baseCss).toContain('scroll-padding-bottom: calc(84px + env(safe-area-inset-bottom));');
  });

  it('keeps the P04 delete dialog above the bottom nav and scrolls inside the phone sheet', () => {
    const dialogZ = zIndex(notesDialog, '.backdrop');
    const navZ = zIndex(appNav, '.bottom');
    expect(dialogZ).toBeGreaterThan(navZ);
    expect(notesDialog).toMatch(
      /\.dialog\s*\{[^}]*max-width:\s*100%;[^}]*max-height:[^}]*overflow:\s*auto;/s
    );
    expect(notesDialog).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.backdrop\s*\{[^}]*place-items:\s*end center;/
    );
  });

  it('keeps select/form widths constrained in the P04 panel, P07 and P09', () => {
    expect(noteEditor).toMatch(/\.editor\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(noteEditor).toMatch(
      /\.form-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(200px,\s*100%\),\s*1fr\)\);/s
    );
    expect(noteEditor).toMatch(
      /select,\s*input,\s*textarea\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(settings).toMatch(
      /select\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteTypeEditor).toMatch(
      /\.editor-page\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteTypeEditor).toMatch(
      /\.field-table-wrap\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;/s
    );
    expect(noteTypeEditor).toMatch(
      /\.templates-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
  });
});
