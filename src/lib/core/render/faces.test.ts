import { describe, expect, it } from 'vitest';
import { expectGolden } from '../../../../tests/fixtures/render/golden.js';
import { japaneseDefinition, japaneseFields, renderCases } from './__fixtures__/notes.js';
import { renderClozeBackParts, renderFaces, wrapCardFace } from './faces.js';

describe('renderFaces golden output', () => {
  for (const testCase of renderCases) {
    it(`renders ${testCase.name}`, () => {
      expectGolden(testCase.name, renderFaces(testCase.input));
    });
  }
});

describe('renderFaces structure', () => {
  it('wraps faces in the agreed card root', () => {
    expect(wrapCardFace('front', '<p>x</p>')).toBe('<div class="card front"><p>x</p></div>');
    expect(wrapCardFace('back', '')).toBe('<div class="card back"></div>');
  });

  it('keeps HTML templates in html mode and substitutes the front into the back', () => {
    const result = renderFaces({
      noteType: 'jp-words',
      templateId: 't-html',
      fields: { ...japaneseFields, 'f-example-meaning': '매일 공부한다' },
      definition: japaneseDefinition,
      deckName: '일본어 / 단어',
      tags: ['jlpt-n5']
    });

    expect(result.mode).toBe('html');
    expect(result.front).toContain('<div class="word"><p>勉強</p></div>');
    expect(result.back).toContain('<div class="word"><p>勉強</p></div>');
    expect(result.back).toContain('공부');
    expect(result.back).not.toContain('No example translation');
  });

  it('renders sound tokens and image fields as media elements', () => {
    const blocks = renderFaces({
      noteType: 'jp-words',
      templateId: 't-word-meaning',
      fields: japaneseFields,
      definition: japaneseDefinition
    });
    expect(blocks.back).toContain('<img src="/media/');
    expect(blocks.back).toContain('<audio controls src="/media/');
  });

  it('reports a missing cloze number instead of inventing one', () => {
    const result = renderFaces({
      noteType: 'cloze',
      cardOrd: 9,
      fields: { text: 'Only {{c1::one}} cloze' }
    });
    expect(result.warnings.map((warning) => warning.code)).toContain('missing-cloze-number');
  });

  it('splits the cloze back into the filled sentence and memo parts', () => {
    const fields = {
      text: 'The capital is {{c1::Paris}} near the {{c1::Seine}}.',
      memo: 'Title paragraph\n\nDescription paragraph'
    };
    const parts = renderClozeBackParts(fields, 1);
    const rendered = renderFaces({ noteType: 'cloze', cardOrd: 1, fields });
    expect(parts.sentence + parts.memo).toBe(rendered.back);
    expect(parts.sentence).toContain('<span class="cloze">Paris</span>');
    expect(parts.sentence).not.toContain('Title paragraph');
    expect(parts.memo).toContain('<div class="block block-secondary">');
    expect(parts.memo).toContain('<p>Title paragraph</p>');
    expect(parts.memo).toContain('<p>Description paragraph</p>');

    const withoutMemo = renderClozeBackParts({ text: 'Only {{c1::one}} cloze' }, 1);
    expect(withoutMemo.memo).toBe('');
    expect(withoutMemo.sentence).toContain('<span class="cloze">one</span>');
  });
});
