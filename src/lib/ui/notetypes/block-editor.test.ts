import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../shared/types.js';
import {
  blockAvailabilityMessage,
  blockKindLabel,
  blockMenuKey,
  blockStyleLabel
} from './block-editor.js';

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: 'Front', kind: 'markdown', required: true },
    { id: 'back', name: 'Back', kind: 'markdown', required: false }
  ],
  sort_field_id: 'front',
  templates: [],
  css: ''
};

describe('block editor helpers', () => {
  it('maps field kinds, block styles and menu keys', () => {
    expect(blockKindLabel('markdown')).toBe('텍스트');
    expect(blockKindLabel('image')).toBe('이미지');
    expect(blockKindLabel('audio')).toBe('오디오');
    expect(blockStyleLabel('title')).toBe('제목');
    expect(blockStyleLabel('body')).toBe('본문');
    expect(blockStyleLabel('secondary')).toBe('보조');
    expect(blockMenuKey('front', 'front')).toBe('front:front');
  });

  it('describes missing required fields and empty faces', () => {
    expect(blockAvailabilityMessage(null, definition)).toBe('');
    expect(
      blockAvailabilityMessage(
        { requiredMissing: ['front'], frontFilled: false, backFilled: true, generatesCard: false },
        definition
      )
    ).toBe('필수 필드가 비어 있습니다: Front. 카드가 생성되지 않습니다.');
    expect(
      blockAvailabilityMessage(
        { requiredMissing: [], frontFilled: false, backFilled: false, generatesCard: false },
        definition
      )
    ).toBe('앞면·뒷면에 값이 있는 블록이 없어 이 방향의 카드는 생성되지 않습니다.');
    expect(
      blockAvailabilityMessage(
        { requiredMissing: [], frontFilled: true, backFilled: false, generatesCard: false },
        definition
      )
    ).toBe('뒷면에 값이 있는 블록이 없어 이 방향의 카드는 생성되지 않습니다.');
  });
});
