import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const uiDir = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(uiDir, '..', '..');
const css = readFileSync(join(uiDir, 'styles/tokens.css'), 'utf8');
const definedTokens = new Set(
  [...css.matchAll(/(--dims-[a-z0-9-]+)\s*:/g)].map((match) => match[1]!)
);

function walkSource(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSource(full, out);
    } else if (
      /\.(svelte|css|ts)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.d.ts') &&
      entry.name !== 'tokens.css'
    ) {
      out.push(full);
    }
  }
  return out;
}

const sourceFiles = walkSource(srcDir);

describe('design tokens', () => {
  it('contains the light palette from the design system', () => {
    expect(css).toContain('--dims-ink: #141414');
    expect(css).toContain('--dims-ink-muted: #63636b');
    expect(css).toContain('--dims-body: #3f3f46');
    expect(css).toContain('--dims-learning: #9a560b');
    expect(css).toContain('--dims-review: #177253');
    expect(css).toContain('--dims-danger: #c23b4b');
    expect(css).toContain('--dims-canvas: #f7f7f7');
    expect(css).toContain('--dims-soft: #f4f4f5');
    expect(css).toContain('--dims-tint: #f9f9fa');
    expect(css).toContain('--dims-active: #eaeaea');
    expect(css).toContain('--dims-border: #d4d4d8');
    expect(css).toContain('--dims-line: #e4e4e7');
    expect(css).toContain('--dims-border-danger: #f2c6cc');
  });

  it('contains the dark palette', () => {
    expect(css).toContain("[data-theme='dark']");
    expect(css).toContain('--dims-canvas: #0b0b0c');
    expect(css).toContain('--dims-paper: #141416');
    expect(css).toContain('--dims-soft: #1c1c1f');
    expect(css).toContain('--dims-tint: #18181b');
    expect(css).toContain('--dims-active: #27272a');
    expect(css).toContain('--dims-ink: #f4f4f5');
    expect(css).toContain('--dims-body: #d4d4d8');
    expect(css).toContain('--dims-line: #27272a');
    expect(css).toContain('--dims-border-danger: #5c2a32');
    expect(css).toContain('--dims-on-primary: #111113');
    expect(css).toContain('--dims-review: #3cc293');
    expect(css).toContain('--dims-learning: #f0a14a');
    expect(css).toContain('--dims-danger: #f26b79');
  });

  it('keeps the documented measurements', () => {
    expect(css).toContain('--dims-space-1: 8px');
    expect(css).toContain('--dims-radius: 8px');
    expect(css).toContain('--dims-button-h: 40px');
    expect(css).toContain('--dims-rating-w: 116px');
    expect(css).toContain('--dims-rating-h: 56px');
  });

  it('defines every --dims-* variable used by src (tests excluded)', () => {
    const missing: string[] = [];
    for (const file of sourceFiles) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/var\(\s*(--dims-[a-z0-9-]+)/g)) {
        if (!definedTokens.has(match[1]!)) {
          missing.push(`${relative(srcDir, file)}: ${match[1]}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('has no var(--dims-*, fallback) color fallbacks in components', () => {
    const fallbacks: string[] = [];
    for (const file of sourceFiles) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/var\(\s*(--dims-[a-z0-9-]+)\s*,/g)) {
        fallbacks.push(`${relative(srcDir, file)}: ${match[1]}`);
      }
    }
    expect(fallbacks).toEqual([]);
  });
});
