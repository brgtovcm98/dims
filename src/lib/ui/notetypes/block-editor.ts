/** P09 block-template editor view helpers (H P09, J 8절). Pure labels and messages. */
import type { BlockStyle, FieldKind, NoteTypeDefinition } from '../../shared/types.js';
import {
  BLOCK_STYLES,
  fieldName,
  type BlockTemplateAvailability,
  type TemplateFace
} from './block-templates.js';

export const BLOCK_KIND_LABELS = {
  markdown: '텍스트',
  image: '이미지',
  audio: '오디오'
} as const;

export function blockKindLabel(kind: FieldKind): string {
  return BLOCK_KIND_LABELS[kind];
}

export function blockStyleLabel(style: BlockStyle): string {
  return BLOCK_STYLES.find((option) => option.id === style)?.label ?? style;
}

export function blockMenuKey(face: TemplateFace, fieldId: string): string {
  return `${face}:${fieldId}`;
}

export function blockAvailabilityMessage(
  availability: BlockTemplateAvailability | null,
  definition: NoteTypeDefinition
): string {
  if (!availability) return '';
  if (availability.requiredMissing.length > 0) {
    const names = availability.requiredMissing.map((id) => fieldName(definition, id));
    return `필수 필드가 비어 있습니다: ${names.join(', ')}. 카드가 생성되지 않습니다.`;
  }
  const emptyFaces: string[] = [];
  if (!availability.frontFilled) emptyFaces.push('앞면');
  if (!availability.backFilled) emptyFaces.push('뒷면');
  return `${emptyFaces.join('·')}에 값이 있는 블록이 없어 이 방향의 카드는 생성되지 않습니다.`;
}
