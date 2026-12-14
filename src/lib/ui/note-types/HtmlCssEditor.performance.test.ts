// @vitest-environment jsdom
/**
 * F7: a 32KB short-line HTML input must not trigger full preview render,
 * analysis, or gutter line rebuild on every keystroke.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import type { NoteTypeField } from '../../shared/types.js';

const calls = vi.hoisted(() => ({ renderFaces: 0, analyze: 0 }));

vi.mock('../../core/render/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../core/render/index.js')>();
  return {
    ...actual,
    renderFaces: (...args: Parameters<typeof actual.renderFaces>) => {
      calls.renderFaces += 1;
      return actual.renderFaces(...args);
    }
  };
});

vi.mock('../../core/notetype/html-template.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../core/notetype/html-template.js')>();
  return {
    ...actual,
    analyzeTemplateCode: (...args: Parameters<typeof actual.analyzeTemplateCode>) => {
      calls.analyze += 1;
      return actual.analyzeTemplateCode(...args);
    }
  };
});

import HtmlCssEditor from './HtmlCssEditor.svelte';

const fields: NoteTypeField[] = [
  { id: 'f1', name: '단어', kind: 'markdown', required: true },
  { id: 'f2', name: '뜻', kind: 'markdown', required: true }
];

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

describe('HtmlCssEditor performance debouncing (F7)', () => {
  it('debounces preview, analysis and gutter updates for rapid 32KB short-line inputs', async () => {
    calls.renderFaces = 0;
    calls.analyze = 0;
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(HtmlCssEditor, {
        target,
        props: {
          fields,
          frontHtml: '{{단어}}',
          backHtml: '{{뜻}}',
          css: ''
        }
      })
    );
    await flush();

    // Initial render/analysis happen once; reset counters before typing.
    calls.renderFaces = 0;
    calls.analyze = 0;
    const area = target.querySelector<HTMLTextAreaElement>('textarea[aria-label="앞면 HTML"]')!;
    const big = '<div></div>\n'.repeat(2700);
    expect(big.length).toBeGreaterThan(30_000);
    expect(target.querySelectorAll('.gutter span')).toHaveLength(1);

    for (let index = 0; index < 10; index += 1) {
      area.value = `${big}${'x'.repeat(index + 1)}`;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
    }

    // No per-keystroke full work while typing.
    expect(calls.renderFaces).toBe(0);
    expect(calls.analyze).toBe(0);
    expect(target.querySelectorAll('.gutter span')).toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush();
    expect(calls.renderFaces).toBe(1);
    expect(calls.analyze).toBe(1);
    expect(target.querySelectorAll('.gutter span').length).toBeGreaterThan(2000);
  });
});
