import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'styles/tokens.css'),
  'utf8'
);

describe('design tokens', () => {
  it('contains the light palette from the design system', () => {
    expect(css).toContain('--dims-ink: #141414');
    expect(css).toContain('--dims-ink-muted: #63636b');
    expect(css).toContain('--dims-learning: #9a560b');
    expect(css).toContain('--dims-review: #177253');
    expect(css).toContain('--dims-danger: #c23b4b');
    expect(css).toContain('--dims-border: #d4d4d8');
  });

  it('contains the dark palette', () => {
    expect(css).toContain("[data-theme='dark']");
    expect(css).toContain('--dims-canvas: #0b0b0c');
    expect(css).toContain('--dims-paper: #141416');
    expect(css).toContain('--dims-soft: #1c1c1f');
    expect(css).toContain('--dims-active: #27272a');
    expect(css).toContain('--dims-ink: #f4f4f5');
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
});
