import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { WindowLike } from 'dompurify';
import { sanitizeHtml, type SanitizeMode } from './sanitize.js';

const { window } = new JSDOM('');
const domWindow = window as unknown as WindowLike;

function sanitize(html: string, mode: SanitizeMode = 'blocks'): string {
  return sanitizeHtml(html, mode, domWindow);
}

describe('DOMPurify rules (blocks mode)', () => {
  it('removes scripts, frames, styles and forms but keeps safe content', () => {
    const output = sanitize(
      '<p>ok</p><script>alert(1)</script><iframe src="x"></iframe>' +
        '<style>body{display:none}</style><form><input></form>'
    );
    expect(output).toBe('<p>ok</p>');
  });

  it('removes event handlers and inline styles', () => {
    const output = sanitize(
      `<img src="/media/${'a'.repeat(64)}" onerror="alert(1)" style="position:fixed">`
    );
    expect(output).toContain('<img');
    expect(output).toContain('src="/media/');
    expect(output).not.toContain('onerror');
    expect(output).not.toContain('style=');
  });

  it('removes javascript: links', () => {
    const output = sanitize('<a href="javascript:alert(1)">click</a>');
    expect(output).toBe('<a>click</a>');
  });

  it('keeps only /media/<sha256> image and audio sources', () => {
    const good = 'a'.repeat(64);
    const output = sanitize(
      `<img src="/media/${good}"><img src="https://evil.test/x.png">` +
        `<img src="data:image/png;base64,AAAA"><audio controls src="/media/${good}"></audio>`
    );
    expect(output.match(/src="\/media\//g)).toHaveLength(2);
    expect(output).not.toContain('evil.test');
    expect(output).not.toContain('data:');
    expect(output).toContain('<audio controls');
  });

  it('allows class only on span.cloze', () => {
    const output = sanitize(
      '<span class="cloze">answer</span><span class="evil">x</span>' +
        '<code class="language-js">y</code>'
    );
    expect(output).toContain('<span class="cloze">answer</span>');
    expect(output).not.toContain('class="evil"');
    expect(output).not.toContain('class="language-js"');
  });

  it('drops layout tags that belong to HTML mode but keeps their text', () => {
    const output = sanitize('<h1>Title</h1><div>Body</div>');
    expect(output).not.toContain('<h1>');
    expect(output).not.toContain('<div>');
    expect(output).toContain('Title');
    expect(output).toContain('Body');
  });
});

describe('DOMPurify rules (html mode)', () => {
  it('allows layout tags and class/lang/dir attributes', () => {
    const output = sanitize(
      '<section class="wrap" lang="ja" dir="rtl"><h1>見出し</h1><small>small</small>' +
        '<ruby>漢<rt>かん</rt></ruby><details><summary>more</summary>x</details></section>',
      'html'
    );
    expect(output).toContain('<section class="wrap" lang="ja" dir="rtl">');
    expect(output).toContain('<h1>見出し</h1>');
    expect(output).toContain('<ruby>漢<rt>かん</rt></ruby>');
    expect(output).toContain('<details>');
  });

  it('still blocks scripts and non-media sources', () => {
    const output = sanitize(
      '<script>alert(1)</script><img src="https://evil.test/x.png"><div onclick="x">ok</div>',
      'html'
    );
    expect(output).not.toContain('<script');
    expect(output).not.toContain('evil.test');
    expect(output).not.toContain('onclick');
    expect(output).toContain('<div>ok</div>');
  });
});
