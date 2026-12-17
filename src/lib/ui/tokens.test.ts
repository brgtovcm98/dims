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

// Intentional literal colours for user content or SVG may be listed here.
// User HTML/CSS templates live in stored note-type data, not in src; app UI
// files must use --dims-* tokens instead.
const colorLiteralAllowlist = new Set<string>([]);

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
    expect(css).toContain('--dims-surface-tint: #f9f9fa');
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
    expect(css).toContain('--dims-surface-tint: #18181b');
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

  it('defines the Figma Alert Banner 3-tone tokens (light and dark)', () => {
    expect(css).toContain('--dims-banner-min-h: 38px;');
    expect(css).toContain('--dims-banner-pad-x: 14px;');
    expect(css).toContain('--dims-banner-pad-y: 8px;');
    expect(css).toContain('--dims-banner-radius: 8px;');
    expect(css).toContain('--dims-banner-font-size: 13px;');
    expect(css).toContain('--dims-banner-font-weight: 500;');
    expect(css).toContain('--dims-banner-line-height: 1.45;');
    expect(css).toContain('--dims-banner-action-font-size: 12px;');
    expect(css).toContain('--dims-banner-action-font-weight: 700;');
    expect(css).toContain('--dims-banner-action-line-height: 1.45;');
    for (const [token, light, dark] of [
      ['--dims-banner-neutral-bg', '#f4f4f5', '#1c1c1f'],
      ['--dims-banner-neutral-border', '#d4d4d8', '#3f3f46'],
      ['--dims-banner-neutral-color', '#141414', '#f4f4f5'],
      ['--dims-banner-warning-bg', '#fdf6ec', '#2e271c'],
      ['--dims-banner-warning-border', '#f2d9b1', '#564026'],
      ['--dims-banner-warning-color', '#9a560b', '#f0a14a'],
      ['--dims-banner-action-bg', '#141414', '#f4f4f5'],
      ['--dims-banner-action-color', '#ffffff', '#111113']
    ] as const) {
      expect(themeColor('light', token), `light ${token}`).toBe(light);
      expect(themeColor('dark', token), `dark ${token}`).toBe(dark);
    }
  });

  it('keeps the documented measurements', () => {
    expect(css).toContain('--dims-space-1: 8px');
    expect(css).toContain('--dims-radius: 8px');
    expect(css).toContain('--dims-button-h: 40px');
    expect(css).toContain('--dims-button-radius: 8px;');
    expect(css).toContain('--dims-button-pad-x: 16px;');
    expect(css).toContain('--dims-button-pad-y: 8px;');
    expect(css).toContain('--dims-button-font-size: 14px;');
    expect(css).toContain('--dims-button-font-weight: 500;');
    expect(css).toContain('--dims-button-font-weight-bold: 700;');
    expect(css).toContain('--dims-button-line-height: 1.5;');
    expect(css).toContain('--dims-button-letter-spacing: -0.07px;');
    expect(css).toContain('--dims-button-reveal-h: 48px;');
    expect(css).toContain('--dims-rating-w: 116px');
    expect(css).toContain('--dims-rating-h: 56px');
    expect(css).toContain('--dims-check-size-sm: 16px');
    expect(css).toContain('--dims-check-size-md: 18px');
    expect(css).toContain('--dims-check-radius: 4px');
    expect(css).toContain('--dims-switch-w: 40px');
    expect(css).toContain('--dims-switch-h: 22px');
    expect(css).toContain('--dims-text-14: 14px');
    expect(css).toContain('--dims-text-22: 22px');
    expect(css).toContain('--dims-text-26: 26px');
    expect(css).toContain('--dims-text-28: 28px');
    expect(css).toContain('--dims-leading-tight: 1.25');
    expect(css).toContain('--dims-leading-snug: 1.35');
    expect(css).toContain('--dims-leading-normal: 1.5');
    expect(css).toContain('--dims-leading-metric: 1.2;');
    expect(css).toContain('--dims-font-weight-bold: 700');
    expect(css).toContain('--dims-field-inline-h: 38px');
    expect(css).toContain('--dims-field-pad-x: 12px');
    expect(css).toContain('--dims-field-box-radius: 12px');
    expect(css).toContain('--dims-field-box-header-h: 48px');
    expect(css).toContain('--dims-radius-card: 12px;');
    expect(css).toContain('--dims-radius-summary: 16px;');
    expect(css).toContain('--dims-page-w: 936px;');
    expect(css).toContain('--dims-page-pad-x: 60px;');
    expect(css).toContain('--dims-table-header-h: 48px;');
    expect(css).toContain('--dims-table-header-h-compact: 44px;');
    expect(css).toContain('--dims-table-row-h: 64px;');
    expect(css).toContain('--dims-table-row-h-compact: 56px;');
    expect(css).toContain('--dims-table-row-h-note: 84px;');
    expect(css).toContain('--dims-table-cell-pad-x: 12px;');
    expect(css).toContain('--dims-table-cell-pad-y: 8px;');
    expect(css).toContain('--dims-table-header-font-size: 13px;');
    expect(css).toContain('--dims-table-header-font-weight: 500;');
    expect(css).toContain('--dims-table-header-line-height: 1.45;');
    expect(css).toContain('--dims-table-header-bg: var(--dims-canvas);');
    expect(css).toContain('--dims-table-header-color: var(--dims-ink-muted);');
    expect(css).toContain('--dims-table-divider-width: 1px;');
    expect(css).toContain('--dims-table-divider-color: var(--dims-line);');
  });

  it('defines control borders for light and dark themes', () => {
    expect(themeColor('light', '--dims-border-control')).toBe('#d4d4d8');
    expect(themeColor('dark', '--dims-border-control')).toBe('#3f3f46');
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

function themeBlock(theme: 'light' | 'dark'): string {
  if (theme === 'dark') {
    return css.slice(css.indexOf(":root[data-theme='dark']"));
  }
  return css.slice(0, css.indexOf(":root[data-theme='dark']"));
}

function themeColor(theme: 'light' | 'dark', token: string): string {
  const match = themeBlock(theme).match(new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  if (!match) throw new Error(`missing ${token} in ${theme} theme`);
  return match[1]!;
}

function srgbLuminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(foreground: string, background: string): number {
  const lighter = Math.max(srgbLuminance(foreground), srgbLuminance(background));
  const darker = Math.min(srgbLuminance(foreground), srgbLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

describe('design token contrast', () => {
  it('keeps button fills and semantic status text at WCAG AA (4.5:1) in light and dark', () => {
    const pairs = [
      ['--dims-ink', '--dims-on-primary'],
      ['--dims-danger', '--dims-on-danger'],
      ['--dims-danger', '--dims-paper'],
      ['--dims-learning', '--dims-surface-warning'],
      ['--dims-review', '--dims-surface-success'],
      ['--dims-danger', '--dims-surface-alert'],
      ['--dims-check-mark', '--dims-check-checked-bg'],
      ['--dims-banner-neutral-color', '--dims-banner-neutral-bg'],
      ['--dims-banner-warning-color', '--dims-banner-warning-bg'],
      ['--dims-banner-action-color', '--dims-banner-action-bg']
    ] as const;

    for (const theme of ['light', 'dark'] as const) {
      for (const [foreground, background] of pairs) {
        const ratio = contrastRatio(themeColor(theme, foreground), themeColor(theme, background));
        expect(
          ratio,
          `${theme} ${foreground} on ${background} is ${ratio.toFixed(2)}:1`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps the dark Warning banner text at WCAG AA (4.5:1)', () => {
    const ratio = contrastRatio(
      themeColor('dark', '--dims-banner-warning-color'),
      themeColor('dark', '--dims-banner-warning-bg')
    );
    expect(
      ratio,
      `dark --dims-banner-warning-color on --dims-banner-warning-bg is ${ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('uses the Figma content-inverse values for danger button text', () => {
    expect(themeColor('light', '--dims-on-danger')).toBe('#ffffff');
    expect(themeColor('dark', '--dims-on-danger')).toBe('#111113');
  });
});

describe('design token guards', () => {
  it('keeps literal colours inside tokens.css only', () => {
    const violations: string[] = [];
    const literalPattern = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g;
    for (const file of sourceFiles) {
      const relativePath = relative(srcDir, file);
      if (colorLiteralAllowlist.has(relativePath)) continue;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(literalPattern)) {
        violations.push(`${relativePath}: ${match[0]}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('uses only shadow tokens for box-shadow outside tokens.css', () => {
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/box-shadow\s*:\s*([^;}]+)/g)) {
        const value = match[1]!.trim();
        if (value === 'none' || /^var\(--dims-shadow-[a-z-]+\)$/.test(value)) continue;
        violations.push(`${relative(srcDir, file)}: box-shadow: ${value}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
