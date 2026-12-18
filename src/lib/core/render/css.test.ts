import { describe, expect, it } from 'vitest';
import { HOST_CONTAINMENT_CSS, sanitizeCss, sanitizeCssWithFindings } from './css.js';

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

  it('removes :host, :host-context and ::slotted selectors and keeps containment separate', () => {
    const output = sanitizeCss(
      ':host { contain: none !important; overflow: visible !important; }' +
        ':host(.card-host) { contain: none !important; overflow: visible !important; }' +
        ':host-context(body) { contain: none !important; }' +
        '::slotted(*) { color: red; }' +
        '.card { color: blue; }'
    );
    expect(HOST_CONTAINMENT_CSS).toContain('contain: layout paint !important');
    expect(HOST_CONTAINMENT_CSS).toContain('overflow: hidden !important');
    expect(output).not.toContain(HOST_CONTAINMENT_CSS);
    expect(output).not.toContain('contain: layout paint');
    expect(output).toContain('.card');
    expect(output).not.toContain('contain: none');
    expect(output).not.toContain('overflow: visible');
    expect(output).not.toContain('::slotted');
    expect(output).not.toContain(':host(.card-host)');
  });

  it('removes containment, container and overflow declarations but keeps safe ones', () => {
    const { css, findings } = sanitizeCssWithFindings(
      '.card { color: red; contain: none; container-type: inline-size; overflow-x: auto; overflow-wrap: anywhere; }'
    );
    expect(css).toContain('color: red');
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).not.toContain('contain: none');
    expect(css).not.toContain('container-type');
    expect(css).not.toContain('overflow-x');
    expect(css).not.toContain(HOST_CONTAINMENT_CSS);
    expect(findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining(['sanitize_css_property'])
    );
  });

  it('removes escaped :host selectors and escaped containment properties', () => {
    const output = sanitizeCss(
      ':h\\6fst(.card-host) { contain: none !important; }' +
        '.card { c\\6fntain: none; overflow: hidden; color: blue; }'
    );
    expect(output).not.toContain('card-host');
    expect(output).not.toContain('contain: none');
    expect(output).not.toContain('overflow: hidden');
    expect(output).not.toContain(HOST_CONTAINMENT_CSS);
    expect(output).toContain('color: blue');
  });

  it('removes @layer rules so cascade layers cannot undo containment', () => {
    const output = sanitizeCss(
      '@layer evil { :host(.card-host) { contain: none !important; } .card { color: red; } }' +
        '.card { color: blue; }'
    );
    expect(output).not.toContain('@layer');
    expect(output).not.toContain('evil');
    expect(output).not.toContain('color: red');
    expect(output).toContain('color: blue');

    const escaped = sanitizeCss('@l\\61yer evil { .card { color: red; } } .card { color: blue; }');
    expect(escaped).not.toContain('@l');
    expect(escaped).not.toContain('color: red');
    expect(escaped).toContain('color: blue');
  });

  it('reports removed selectors, declarations and at-rules with source lines', () => {
    const css =
      ':host(.card-host) { contain: none !important; }\n' +
      '/* :host { contain: none; } @import url(x); */\n' +
      '@layer evil { .x { color: red; } }\n' +
      '.card { overflow: visible; color: blue; }';
    const result = sanitizeCssWithFindings(css);
    expect(result.findings.map((finding) => finding.code)).toEqual([
      'sanitize_css_selector',
      'sanitize_css_directive',
      'sanitize_css_property'
    ]);
    expect(result.findings.map((finding) => finding.offset)).toEqual([
      css.indexOf(':host'),
      css.indexOf('@layer'),
      css.indexOf('overflow')
    ]);
  });

  it('rejects escaped url() function names and image loader functions', () => {
    const attacks = [
      '.escaped { background-image: u\\72l(https://evil.test/escaped.png); }',
      '.escaped-case { background-image: U\\000072 L(https://evil.test/upper.png); }',
      '.image-set { background-image: image-set("https://evil.test/image-set.png" 1x); }',
      '.webkit-set { background-image: -webkit-image-set("https://evil.test/webkit.png" 1x); }',
      '.image { background-image: image("https://evil.test/image.png"); }',
      '.cross { background-image: cross-fade("https://evil.test/a.png" 50%, "https://evil.test/b.png" 50%); }'
    ];
    for (const css of attacks) {
      const { css: output, findings } = sanitizeCssWithFindings(`${css}\n.ok { color: green; }`);
      expect(output).not.toContain('evil.test');
      expect(output).toContain('.ok');
      expect(output).toContain('color: green');
      expect(findings.some((finding) => finding.code === 'sanitize_css_url')).toBe(true);
    }
  });

  it('rejects src() resource functions in escaped, uppercase, comment-split and nested forms', () => {
    const attacks = [
      '.src { background-image: src("https://evil.test/src.png"); }',
      '.src-escaped { background-image: s\\72 c("https://evil.test/src-escaped.png"); }',
      '.src-uppercase { background-image: SRC("https://evil.test/src-upper.png"); }',
      '.src-comment { background-image: s/**/rc("https://evil.test/src-comment.png"); }',
      '.src-prefixed { background-image: -webkit-src("https://evil.test/src-webkit.png"); }',
      '@media (min-width: 1px) { .src-media { background: s\\72 c("https://evil.test/src-media.png"); } }'
    ];
    for (const css of attacks) {
      const { css: output, findings } = sanitizeCssWithFindings(`${css}\n.ok { color: green; }`);
      expect(output).not.toContain('evil.test');
      expect(output).toContain('.ok');
      expect(findings.some((finding) => finding.message.includes('src()'))).toBe(true);
    }
  });

  it('preserves URL-like text and // inside quoted string literals', () => {
    const { css: output, findings } = sanitizeCssWithFindings(
      '.x::after { content: "See (https://example.com)"; }' +
        ".y::after { content: 'Also (//example.com/path)'; }" +
        '.z { font-family: var(--font, "A//B"), sans-serif; color: red; }' +
        '.escaped { content: "He said \\"see (https://example.com)\\""; }' +
        ".single { content: 'See (https://example.com)'; }"
    );
    expect(output).toContain('content: "See (https://example.com)"');
    expect(output).toContain("content: 'Also (//example.com/path)'");
    expect(output).toContain('font-family: var(--font, "A//B"), sans-serif');
    expect(output).toContain('He said');
    expect(output).toContain("content: 'See (https://example.com)'");
    expect(findings).toEqual([]);
  });

  it('conservatively rejects unknown functions that contain external URLs and keeps safe functions', () => {
    const { css: output, findings } = sanitizeCssWithFindings(
      '.future { background: future-image("https://evil.test/future.png"); }' +
        '.proto { background: future-image("//evil.test/proto.png"); }' +
        '.nested { background: linear-gradient(red, future-image("https://evil.test/nested.png")); }' +
        '.comment { background: fut/**/ure("//evil.test/comment.png"); }' +
        '.safe { background: linear-gradient(red, blue); color: rgb(1, 2, 3); }'
    );
    expect(output).not.toContain('evil.test');
    expect(output).toContain('.safe');
    expect(output).toContain('linear-gradient(red, blue)');
    expect(
      findings.filter((finding) => finding.code === 'sanitize_css_url').length
    ).toBeGreaterThanOrEqual(4);
  });

  it('removes resource functions even when they reference /media', () => {
    const { css: output, findings } = sanitizeCssWithFindings(
      `.set { background: image-set("${MEDIA}" 1x); }` +
        `.src { background: src("${MEDIA}"); }` +
        `.ok { color: red; }`
    );
    expect(output).not.toContain('.set');
    expect(output).not.toContain('.src');
    expect(output).toContain('.ok');
    expect(findings.filter((finding) => finding.code === 'sanitize_css_url')).toHaveLength(2);
  });

  it('keeps /media/<sha256> backgrounds through url() without warnings', () => {
    const { css: output, findings } = sanitizeCssWithFindings(
      `.media { background-image: url(${MEDIA}); }` + `.quoted { background: url("${MEDIA}"); }`
    );
    expect(output).toContain(`background-image: url(${MEDIA});`);
    expect(output).toContain(`background: url("${MEDIA}");`);
    expect(findings).toEqual([]);
  });

  it('rejects escaped URLs nested in at-rules and escaped @import/@font-face names', () => {
    const output = sanitizeCss(
      '@media (min-width: 1px) { .nested { background: \\75rl("https://evil.test/media.png"); } }' +
        '@\\66 ont-face { font-family: Evil; src: u\\72l("https://evil.test/font.woff2"); }' +
        '@\\69 mport "https://evil.test/import.css";' +
        '.ok { color: blue; }'
    );
    expect(output).not.toContain('evil.test');
    expect(output).not.toContain('font-face');
    expect(output).not.toContain('@import');
    expect(output).not.toContain('\\(https:');
    expect(output).toContain('.ok');
    expect(output).toContain('color: blue');
  });

  it('does not treat comment-split url tokens as loadable CSS', () => {
    const output = sanitizeCss(
      '.comment { background: u/**/rl(https://evil.test/comment.png); color: red; }'
    );
    expect(output).toContain('.comment');
    expect(output).toContain('color: red');
  });

  it('keeps media url() and rejects case-insensitive variants of external URLs', () => {
    const output = sanitizeCss(
      `.good { background: URL(${MEDIA}); }` +
        '.bad { background: URL(HTTPS://evil.test/case.png); }' +
        '.bad2 { background: uRl(https://evil.test/mixed.png); }'
    );
    expect(output).toContain(`URL(${MEDIA})`);
    expect(output).not.toContain('evil.test');
  });

  it('returns no user CSS when empty or fully removed while containment stays a separate rule', () => {
    expect(sanitizeCss('')).toBe('');
    expect(sanitizeCss('@import url(https://evil.test/x.css);')).toBe('');
    expect(HOST_CONTAINMENT_CSS).toContain(':host');
    expect(HOST_CONTAINMENT_CSS).toContain('contain: layout paint');
    expect(HOST_CONTAINMENT_CSS).toContain('overflow: hidden');
  });

  it('removes unbalanced functions, quotes, brackets and braces with syntax findings', () => {
    const cases: Array<{ css: string; kept?: string; removed: string[] }> = [
      {
        css: '.bad { color: rgb(0; } .ok { color: green; }',
        kept: '.ok',
        removed: ['rgb(0', '.bad']
      },
      {
        css: '.bad { background: url(https://evil.test/x; } .ok { color: green; }',
        kept: '.ok',
        removed: ['evil.test', '.bad']
      },
      {
        css: '.ok { color: green; } .bad { content: "unclosed; }',
        kept: '.ok',
        removed: ['unclosed', '.bad']
      },
      {
        css: '.ok { color: green; } .bad { color: red',
        kept: '.ok',
        removed: ['.bad', 'color: red']
      },
      {
        css: '.bad { color: [red; } .ok { color: green; }',
        kept: '.ok',
        removed: ['[red', '.bad']
      },
      {
        css: '.ok { color: green; } /* unterminated comment',
        kept: '.ok',
        removed: ['unterminated']
      },
      {
        css: '.ok { color: green; } } .after { color: blue; }',
        kept: '.after',
        removed: []
      }
    ];
    for (const testCase of cases) {
      const { css, findings } = sanitizeCssWithFindings(testCase.css);
      if (testCase.kept) expect(css).toContain(testCase.kept);
      for (const removed of testCase.removed) expect(css).not.toContain(removed);
      expect(css).not.toContain(HOST_CONTAINMENT_CSS);
      expect(findings.some((finding) => finding.code === 'sanitize_css_syntax')).toBe(true);
    }
  });

  it('keeps balanced strings and nested functions without syntax findings', () => {
    const { css, findings } = sanitizeCssWithFindings(
      '.ok { background: linear-gradient(red, rgb(1, 2, 3)); content: "a (b) [c]"; }'
    );
    expect(css).toContain('linear-gradient(red, rgb(1, 2, 3))');
    expect(css).toContain('content: "a (b) [c]"');
    expect(findings.filter((finding) => finding.code === 'sanitize_css_syntax')).toEqual([]);
  });
});
