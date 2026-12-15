/**
 * Architecture guard (AGENTS.md, docs/A 3절, docs/I 3절): `src/lib/core` is
 * browser-and-server pure TypeScript. No Node APIs, SvelteKit modules, DB
 * drivers or server modules may be imported there, including by tests and
 * fixtures. The guard lives outside `core` so it can use Node's fs to scan.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE_DIR = resolve(process.cwd(), 'src/lib/core');

function listFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files;
}

const FORBIDDEN = [
  { label: 'Node built-in module', pattern: /\bfrom\s+['"]node:/ },
  {
    label: 'Node API module',
    pattern:
      /\bfrom\s+['"](?:fs|path|os|url|crypto|child_process|http|https|net|tls|stream|util|events|readline|zlib)(?:\/[^'"]*)?['"]/
  },
  { label: 'server module', pattern: /\bfrom\s+['"][^'"]*\/server(?:\/|\.js|['"])/ },
  {
    label: 'SvelteKit module',
    pattern: /\bfrom\s+['"](?:\$app|\$env|\$lib|#lib|@sveltejs\/)/
  },
  { label: 'DB driver', pattern: /\bfrom\s+['"](?:drizzle-orm|better-sqlite3)/ },
  {
    label: 'dynamic import of forbidden module',
    pattern: /\bimport\(\s*['"](?:node:|[^'"]*\/server(?:\/|['"]))/
  }
] as const;

describe('core purity guard', () => {
  it('does not import Node APIs, SvelteKit modules, DB drivers or server modules', () => {
    const violations: string[] = [];
    for (const file of listFiles(CORE_DIR)) {
      const source = readFileSync(file, 'utf8');
      for (const rule of FORBIDDEN) {
        if (rule.pattern.test(source)) {
          violations.push(`${relative(process.cwd(), file)}: ${rule.label}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('does not use server names inside core', () => {
    const named: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.name.includes('server')) named.push(relative(process.cwd(), full));
        if (entry.isDirectory()) walk(full);
      }
    };
    walk(CORE_DIR);
    expect(named).toEqual([]);
  });
});
