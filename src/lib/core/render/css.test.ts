import { describe, expect, it } from 'vitest';
import { HOST_CONTAINMENT_CSS, sanitizeCss } from './css.js';

const MEDIA = `/media/${'a'.repeat(64)}`;

describe('CSS sanitization', () => {
  it('removes @import, @namespace and @font-face', () => {
    const output = sanitizeCss(
      '@import url("https://evil.test/x.css");' +
        '@namespace svg url(http://www.w3.org/2000/svg);' +
        '@font-face { font-family: Evil; src: url(https://evil.test/f.woff2); }' +
        '.card { color: red; }'
    );
    expect(output).not.toContain('@import');
    expect(output).not.toContain('@namespace');
    expect(output).not.toContain('@font-face');
    expect(output).not.toContain('evil.test');
    expect(output).toContain('.card');
  });

  it('drops rules with non-media url()', () => {
    const output = sanitizeCss(
      '.bad { background: url(https://evil.test/a.png); }' +
        `.good { background: url(${MEDIA}); }` +
        `.quoted { background: url("${MEDIA}"); }`
    );
    expect(output).not.toContain('.bad');
    expect(output).toContain('.good');
    expect(output).toContain('.quoted');
  });

  it('removes expression, behavior and -moz-binding rules', () => {
    const output = sanitizeCss(
      '.a { width: expression(alert(1)); }' +
        '.b { behavior: url(x.htc); }' +
        '.c { -moz-binding: url(x.xml); }' +
        '.d { scroll-behavior: smooth; }'
    );
    expect(output).not.toContain('expression');
    expect(output).not.toContain('behavior: url');
    expect(output).not.toContain('-moz-binding');
    expect(output).toContain('scroll-behavior: smooth');
  });

  it('sanitizes inside conditional at-rules', () => {
    const output = sanitizeCss(
      '@media (min-width: 10px) {' +
        '.a { color: red; }' +
        '.b { background: url(https://evil.test/x.png); }' +
        '}'
    );
    expect(output).toContain('@media');
    expect(output).toContain('.a');
    expect(output).not.toContain('.b');
    expect(output).not.toContain('evil.test');
  });

  it('strips comments and javascript: urls', () => {
    const output = sanitizeCss(
      '/* note */ .a { background: url(javascript:alert(1)); } .b { color: blue; }'
    );
    expect(output).not.toContain('note');
    expect(output).not.toContain('javascript:');
    expect(output).toContain('.b');
  });

  it('always appends host containment last', () => {
    const output = sanitizeCss(':host { contain: none; } .card { color: red; }');
    expect(output).toContain('contain: layout paint !important');
    expect(output).toContain('overflow: hidden !important');
    expect(output.endsWith(HOST_CONTAINMENT_CSS)).toBe(true);
    expect(output.indexOf(':host { contain: none; }')).toBeLessThan(
      output.indexOf(HOST_CONTAINMENT_CSS)
    );
  });

  it('returns containment even when the user CSS is empty or fully removed', () => {
    expect(sanitizeCss('')).toBe(HOST_CONTAINMENT_CSS);
    expect(sanitizeCss('@import url(https://evil.test/x.css);')).toBe(HOST_CONTAINMENT_CSS);
  });
});
