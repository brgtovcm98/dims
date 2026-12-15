/**
 * P09 note type management helpers (H P09, D 1절, J 8절).
 *
 * Pure projections over local rows plus validation-message formatting. The
 * screens keep only view state and call the single local write path.
 */
import type { CardRow, NoteRow, NoteTypeRow, NoteTypeVersionRow } from '../../client/db/tables.js';
import type { VersionDiff } from '../../core/notetype/index.js';
import { isBuiltinNoteTypeId, validateNoteTypeDefinition } from '../../core/notetype/index.js';
import { hasFieldValue } from '../../core/text/plain.js';
import type {
  FieldKind,
  NoteTypeDefinition,
  NoteTypeField,
  NoteTypeTemplate
} from '../../shared/types.js';

export interface NoteTypeListItem {
  id: string;
  name: string;
  builtin: boolean;
  archived: boolean;
  fieldCount: number;
  templateCount: number;
  noteCount: number;
  currentVersionId: string;
  versionNumber: number;
}

export function countActiveNotesByType(notes: readonly NoteRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (note.deleted_at !== null) continue;
    counts.set(note.notetype, (counts.get(note.notetype) ?? 0) + 1);
  }
  return counts;
}

/** Depth of the immutable parent chain; `<id>@1` and roots are version 1. */
export function versionNumber(
  versions: readonly Pick<NoteTypeVersionRow, 'id' | 'parent_id'>[],
  versionId: string
): number {
  const byId = new Map(versions.map((version) => [version.id, version]));
  let depth = 1;
  const seen = new Set<string>([versionId]);
  let cursor = byId.get(versionId);
  while (cursor?.parent_id && !seen.has(cursor.parent_id)) {
    depth += 1;
    seen.add(cursor.parent_id);
    cursor = byId.get(cursor.parent_id);
  }
  return depth;
}

export function nextVersionNumber(
  versions: readonly Pick<NoteTypeVersionRow, 'id' | 'parent_id' | 'type_id'>[],
  typeId: string,
  currentVersionId: string
): number {
  const typeVersions = versions.filter((version) => version.type_id === typeId);
  const known = typeVersions.some((version) => version.id === currentVersionId);
  if (!known) return typeVersions.length + 1;
  return versionNumber(typeVersions, currentVersionId) + 1;
}

export function definitionOfVersion(
  row: NoteTypeVersionRow | undefined
): NoteTypeDefinition | null {
  if (!row || row.definition === null || typeof row.definition !== 'object') return null;
  const definition = row.definition as NoteTypeDefinition;
  if (!Array.isArray(definition.fields) || !Array.isArray(definition.templates)) return null;
  return definition;
}

export function buildNoteTypeListItems(input: {
  types: readonly NoteTypeRow[];
  versions: readonly NoteTypeVersionRow[];
  notes: readonly NoteRow[];
}): NoteTypeListItem[] {
  const counts = countActiveNotesByType(input.notes);
  const versionById = new Map(input.versions.map((version) => [version.id, version]));
  const versionsByType = new Map<string, NoteTypeVersionRow[]>();
  for (const version of input.versions) {
    const list = versionsByType.get(version.type_id) ?? [];
    list.push(version);
    versionsByType.set(version.type_id, list);
  }

  return input.types
    .filter((type) => type.deleted_at === null)
    .map((type) => {
      const version = versionById.get(type.current_version_id);
      const definition = definitionOfVersion(version);
      return {
        id: type.id,
        name: type.name,
        builtin: isBuiltinNoteTypeId(type.id),
        archived: type.archived_at !== null,
        fieldCount: definition?.fields.length ?? 0,
        templateCount: definition?.templates.length ?? 0,
        noteCount: counts.get(type.id) ?? 0,
        currentVersionId: type.current_version_id,
        versionNumber: versionNumber(versionsByType.get(type.id) ?? [], type.current_version_id)
      } satisfies NoteTypeListItem;
    })
    .sort((left, right) => {
      if (left.builtin !== right.builtin) return left.builtin ? -1 : 1;
      if (left.archived !== right.archived) return left.archived ? 1 : -1;
      return left.name.localeCompare(right.name, 'ko');
    });
}

export function uniqueCloneName(existingNames: readonly string[], sourceName: string): string {
  const base = `${sourceName} 복제`;
  const taken = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let suffix = 2;
  while (taken.has(`${base} ${suffix}`.toLowerCase())) suffix += 1;
  return `${base} ${suffix}`;
}

/** Minimal valid custom definition for `/note-types/new` (two fields, one template). */
export function buildBlankDefinition(newId: () => string): NoteTypeDefinition {
  const frontId = newId();
  const backId = newId();
  return {
    fields: [
      { id: frontId, name: '앞면', kind: 'markdown', required: true },
      { id: backId, name: '뒷면', kind: 'markdown', required: false }
    ],
    sort_field_id: frontId,
    templates: [
      {
        id: newId(),
        name: '기본',
        mode: 'blocks',
        front: [{ field_id: frontId, style: 'body' }],
        back: [{ field_id: backId, style: 'body' }]
      }
    ],
    css: ''
  };
}

export const FIELD_KIND_OPTIONS: ReadonlyArray<{ value: FieldKind; label: string }> = [
  { value: 'markdown', label: '텍스트' },
  { value: 'image', label: '이미지' },
  { value: 'audio', label: '오디오' }
];

export function fieldKindLabel(kind: FieldKind): string {
  return FIELD_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? '텍스트';
}

const BUILTIN_TYPE_DESCRIPTIONS: Record<string, string> = {
  basic: '앞면과 뒷면을 한 방향으로 학습합니다.',
  reversed: '앞면과 뒷면을 바꿔 두 방향으로 학습합니다.',
  cloze: '문장 속 빈칸을 떠올립니다.',
  type: '답을 입력한 뒤 정답과 비교합니다.'
};

export function builtinTypeDescription(id: string): string {
  return BUILTIN_TYPE_DESCRIPTIONS[id] ?? '';
}

export interface NoteTypeListSections {
  custom: NoteTypeListItem[];
  builtin: NoteTypeListItem[];
  archived: NoteTypeListItem[];
}

export function splitNoteTypeListItems(items: readonly NoteTypeListItem[]): NoteTypeListSections {
  const builtinOrder = ['basic', 'reversed', 'cloze', 'type'];
  const orderOf = (id: string) => {
    const index = builtinOrder.indexOf(id);
    return index === -1 ? builtinOrder.length : index;
  };
  return {
    custom: items.filter((item) => !item.builtin && !item.archived),
    builtin: items
      .filter((item) => item.builtin && !item.archived)
      .sort(
        (left, right) =>
          orderOf(left.id) - orderOf(right.id) || left.name.localeCompare(right.name, 'ko')
      ),
    archived: items.filter((item) => item.archived)
  };
}

export interface UserTypeMenuItem {
  action: 'rename' | 'duplicate' | 'delete';
  label: string;
  disabled: boolean;
  title?: string;
}

export function userTypeMenuItems(
  item: Pick<NoteTypeListItem, 'noteCount'>,
  busy = false
): UserTypeMenuItem[] {
  const deleteBlocked = item.noteCount > 0;
  return [
    { action: 'rename', label: '이름 변경', disabled: busy },
    { action: 'duplicate', label: '복제', disabled: busy },
    {
      action: 'delete',
      label: '삭제',
      disabled: busy || deleteBlocked,
      ...(deleteBlocked ? { title: '노트가 사용 중인 유형은 삭제할 수 없습니다.' } : {})
    }
  ];
}

export function versionSaveHeadline(input: {
  typeName: string;
  currentVersion: number;
  nextVersion: number;
}): string {
  return `${input.typeName} · v${input.currentVersion} → v${input.nextVersion}`;
}

const ISSUE_LABELS: Record<string, string> = {
  fields_invalid: '필드 목록 형식이 올바르지 않습니다.',
  field_id_empty: '필드 ID가 비어 있습니다.',
  field_id_duplicate: '필드 ID가 중복되었습니다.',
  field_name_empty: '필드 표시 이름을 입력하세요.',
  field_name_duplicate: '필드 표시 이름이 중복되었습니다.',
  field_name_invalid_character: '필드 이름에는 { 또는 }를 쓸 수 없습니다.',
  field_name_invalid_prefix: '필드 이름은 #, ^, /, @로 시작할 수 없습니다.',
  field_kind_invalid: '필드 형식이 올바르지 않습니다.',
  field_required_invalid: '필수 여부 값이 올바르지 않습니다.',
  sort_field_missing: '정렬 기준 필드를 선택하세요.',
  sort_field_not_text: '정렬 기준은 Markdown 필드여야 합니다.',
  sort_field_not_required: '정렬 기준 필드는 필수여야 합니다.',
  templates_invalid: '템플릿 목록 형식이 올바르지 않습니다.',
  templates_empty: '카드 템플릿이 최소 하나 필요합니다.',
  template_id_empty: '템플릿 ID가 비어 있습니다.',
  template_id_duplicate: '템플릿 ID가 중복되었습니다.',
  template_mode_invalid: '템플릿 방식이 올바르지 않습니다.',
  template_field_missing: '템플릿이 없는 필드를 참조합니다.',
  template_face_duplicate: '같은 면에 같은 필드를 두 번 놓을 수 없습니다.',
  template_block_style_invalid: '블록 스타일이 올바르지 않습니다.',
  template_face_empty: '템플릿 앞면·뒷면에 유효한 필드가 하나 이상 필요합니다.',
  template_html_too_large: '템플릿 HTML이 32KB를 넘습니다.',
  template_front_self_reference: '앞면에는 {{@앞면}}을 쓸 수 없습니다.',
  template_unknown_field: '템플릿이 없는 필드를 참조합니다.',
  template_unclosed_zone: '템플릿 조건 구역이 닫히지 않았습니다.',
  template_zone_mismatch: '템플릿 조건 구역이 서로 맞지 않습니다.',
  template_empty_reference: '템플릿 참조가 비어 있습니다.',
  css_too_large: '유형 CSS가 32KB를 넘습니다.'
};

export function formatIssueMessage(issue: {
  code: string;
  message: string;
  line?: number;
}): string {
  const label = ISSUE_LABELS[issue.code] ?? issue.message;
  return issue.line !== undefined ? `${label} (줄 ${issue.line})` : label;
}

/** Structural equality without the allocation cost of JSON.stringify (F7). */
export function definitionsEqual(left: NoteTypeDefinition, right: NoteTypeDefinition): boolean {
  if (
    left.sort_field_id !== right.sort_field_id ||
    (left.css ?? '') !== (right.css ?? '') ||
    left.fields.length !== right.fields.length ||
    left.templates.length !== right.templates.length
  ) {
    return false;
  }
  for (let index = 0; index < left.fields.length; index += 1) {
    const a = left.fields[index]!;
    const b = right.fields[index]!;
    if (a.id !== b.id || a.name !== b.name || a.kind !== b.kind || a.required !== b.required) {
      return false;
    }
  }
  for (let index = 0; index < left.templates.length; index += 1) {
    const a = left.templates[index]!;
    const b = right.templates[index]!;
    if (a.id !== b.id || a.name !== b.name || a.mode !== b.mode) return false;
    if (a.mode === 'blocks' && b.mode === 'blocks') {
      if (a.front.length !== b.front.length || a.back.length !== b.back.length) return false;
      for (let blockIndex = 0; blockIndex < a.front.length; blockIndex += 1) {
        const blockA = a.front[blockIndex]!;
        const blockB = b.front[blockIndex]!;
        if (blockA.field_id !== blockB.field_id || blockA.style !== blockB.style) return false;
      }
      for (let blockIndex = 0; blockIndex < a.back.length; blockIndex += 1) {
        const blockA = a.back[blockIndex]!;
        const blockB = b.back[blockIndex]!;
        if (blockA.field_id !== blockB.field_id || blockA.style !== blockB.style) return false;
      }
    } else if (a.mode === 'html' && b.mode === 'html') {
      if (a.front_html !== b.front_html || a.back_html !== b.back_html) return false;
    } else {
      return false;
    }
  }
  return true;
}

/** Applies UI-level name trimming and returns validation errors. */
export function prepareDefinitionForSave(draft: NoteTypeDefinition): {
  definition: NoteTypeDefinition;
  errors: string[];
} {
  // Deep plain copy: Svelte state proxies cannot be structured-cloned into IndexedDB.
  const definition = JSON.parse(
    JSON.stringify({
      ...draft,
      fields: draft.fields.map((field) => ({ ...field, name: field.name.trim() })),
      templates: draft.templates,
      css: draft.css ?? ''
    })
  ) as NoteTypeDefinition;
  const validation = validateNoteTypeDefinition(definition);
  return {
    definition,
    errors: validation.errors.map(formatIssueMessage)
  };
}

export function templateLabel(template: NoteTypeTemplate): string {
  return template.name.trim() || template.id;
}

export interface VersionDiffSummary {
  changedLines: string[];
  excludedFields: NoteTypeField[];
  excludedTemplates: NoteTypeTemplate[];
}

export function summarizeVersionDiff(
  diff: VersionDiff,
  from: NoteTypeDefinition,
  to: NoteTypeDefinition
): VersionDiffSummary {
  const lines: string[] = [];
  const fieldName = (id: string, definition: NoteTypeDefinition) =>
    definition.fields.find((field) => field.id === id)?.name ?? id;

  for (const field of diff.fields.added) {
    lines.push(`필드 추가: ${field.name}`);
  }
  for (const field of diff.fields.removed) {
    lines.push(`필드 삭제: ${field.name}`);
  }
  for (const change of diff.fields.changed) {
    const parts: string[] = [];
    if (change.changes.includes('name')) {
      parts.push(`이름 "${change.before.name}" → "${change.field.name}"`);
    }
    if (change.changes.includes('kind')) {
      parts.push(
        `형식 ${fieldKindLabel(change.before.kind)} → ${fieldKindLabel(change.field.kind)}`
      );
    }
    if (change.changes.includes('required')) {
      parts.push(change.field.required ? '필수로 변경' : '선택으로 변경');
    }
    lines.push(`필드 변경: ${change.field.name} (${parts.join(', ')})`);
  }
  if (diff.fields.orderChanged) {
    lines.push(`필드 순서 변경: ${diff.fields.order.map((id) => fieldName(id, to)).join(' → ')}`);
  }
  if (diff.sortField) {
    lines.push(
      `정렬 기준 변경: ${fieldName(diff.sortField.from, from)} → ${fieldName(diff.sortField.to, to)}`
    );
  }
  for (const template of diff.templates.added) {
    lines.push(`템플릿 추가: ${template.name}`);
  }
  for (const template of diff.templates.removed) {
    lines.push(`템플릿 삭제: ${template.name}`);
  }
  for (const change of diff.templates.changed) {
    const parts: string[] = [];
    if (change.changes.includes('name')) {
      parts.push(`이름 "${change.before.name}" → "${change.template.name}"`);
    }
    if (change.changes.includes('mode')) parts.push('방식 변경');
    if (change.changes.includes('content')) parts.push('내용 변경');
    lines.push(`템플릿 변경: ${change.template.name} (${parts.join(', ')})`);
  }
  if (diff.templates.orderChanged) {
    lines.push(
      `템플릿 순서 변경: ${diff.templates.order
        .map((id) => {
          const template = to.templates.find((row) => row.id === id);
          return template ? templateLabel(template) : id;
        })
        .join(' → ')}`
    );
  }
  if (diff.cssChanged) lines.push('유형 CSS 변경');

  return {
    changedLines: lines,
    excludedFields: diff.excluded.fields,
    excludedTemplates: diff.excluded.templates
  };
}

export interface ExcludedStat<T> {
  item: T;
  noteCount: number;
}

export interface ExcludedStats {
  fields: ExcludedStat<NoteTypeField>[];
  templates: ExcludedStat<NoteTypeTemplate>[];
}

/**
 * Type-level counts for the P09 confirm dialog: how many existing notes hold
 * values in removed fields / active cards for removed templates.
 */
export function computeExcludedStats(input: {
  notes: readonly NoteRow[];
  cards: readonly CardRow[];
  fields: readonly NoteTypeField[];
  templates: readonly NoteTypeTemplate[];
}): ExcludedStats {
  const activeNotes = input.notes.filter((note) => note.deleted_at === null);
  const noteIds = new Set(activeNotes.map((note) => note.id));

  return {
    fields: input.fields.map((field) => ({
      item: field,
      noteCount: activeNotes.filter((note) => hasFieldValue(note.fields?.[field.id])).length
    })),
    templates: input.templates.map((template) => ({
      item: template,
      noteCount: new Set(
        input.cards
          .filter(
            (card) =>
              card.deleted_at === null &&
              card.template_id === template.id &&
              noteIds.has(card.note_id)
          )
          .map((card) => card.note_id)
      ).size
    }))
  };
}
