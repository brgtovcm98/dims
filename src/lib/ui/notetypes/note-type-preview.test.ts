import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../shared/types.js';
import { buildFirstCardPreview } from './note-type-preview.js';

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: '앞면', kind: 'markdown', required: true },
    { id: 'back', name: '뒷면', kind: 'markdown', required: false }
  ],
  sort_field_id: 'front',
  templates: [
    {
      id: 't1',
      name: '기본',
      mode: 'blocks',
      front: [{ field_id: 'front', style: 'body' }],
      back: [{ field_id: 'back', style: 'body' }]
    }
  ],
  css: '.card { color: red; }'
};

describe('buildFirstCardPreview', () => {
  it('returns null outside new-note mode, without draft, or without templates', () => {
    expect(buildFirstCardPreview(null, true)).toBeNull();
    expect(buildFirstCardPreview(definition, false)).toBeNull();
    expect(buildFirstCardPreview({ ...definition, templates: [] }, true)).toBeNull();
  });

  it('renders the first template with field name samples and draft CSS', () => {
    const preview = buildFirstCardPreview(definition, true);
    expect(preview).not.toBeNull();
    expect(preview?.front).toContain('앞면');
    expect(preview?.back).toContain('뒷면');
    expect(preview?.mode).toBe('blocks');
    expect(preview?.css).toBe('.card { color: red; }');
  });
});
