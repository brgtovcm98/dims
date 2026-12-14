import { describe, expect, it } from 'vitest';
import { hasNestedCloze, renderClozeFace, scanCloze } from './cloze.js';

describe('cloze', () => {
  const sentence = 'A {{c1::first}} and {{c1::second::hint}} then {{c2::third}}.';

  it('masks every occurrence of the card number on the front', () => {
    const result = renderClozeFace(sentence, 1);
    expect(result.front).toBe('A [...] and [hint] then third.');
  });

  it('shows answers for other numbers on the front', () => {
    const result = renderClozeFace(sentence, 2);
    expect(result.front).toBe('A first and second then [...].');
  });

  it('highlights the card number on the back', () => {
    const result = renderClozeFace(sentence, 1);
    expect(result.back).toBe(
      'A <span class="cloze">first</span> and <span class="cloze">second</span> then third.'
    );
    expect(result.back.match(/class="cloze"/g)).toHaveLength(2);
  });

  it('uses the hint only for the masked front', () => {
    const result = renderClozeFace('{{c1::answer::hint}}', 1);
    expect(result.front).toBe('[hint]');
    expect(result.back).toBe('<span class="cloze">answer</span>');
  });

  it('reports nested clozes and still renders the outer token', () => {
    expect(hasNestedCloze('{{c1::outer {{c2::inner}} }}')).toBe(true);
    const result = renderClozeFace('{{c1::outer {{c2::inner}} }}', 1);
    expect(result.warnings.map((warning) => warning.code)).toContain('nested-cloze');
  });

  it('does not flag ordinary repeated numbers as nested', () => {
    const scan = scanCloze('{{c1::same}} and {{c1::same}}');
    expect(scan.nested).toBe(false);
    expect(scan.tokens).toHaveLength(2);
  });

  it('leaves unclosed tokens as literal text', () => {
    expect(scanCloze('broken {{c1::never closed').tokens).toHaveLength(0);
  });
});
