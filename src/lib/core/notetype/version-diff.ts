/**
 * Note type version comparison and D11 apply preview (D 1절, H P09, I 3절).
 *
 * - `diffVersions(from, to)` powers the P09 save confirmation: changed fields
 *   and templates, plus the old fields/templates excluded by the new version.
 * - `planVersionApply(note, from, to)` powers D11 in P05: values move by field
 *   id, missing required fields are listed, dropped field values are surfaced,
 *   and card ids from `core/cardgen` determine created/kept/dropped cards.
 *   Same template ids keep their card ids and therefore their FSRS state and
 *   review history.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { NoteTypeDefinition, NoteTypeField, NoteTypeTemplate } from '../../shared/types.js';
import { diffCards, type CardDiff, type ExistingCardState } from '../cardgen/diff.js';
import { computeCards, type ComputedCard } from '../cardgen/compute.js';
import { hasFieldValue } from '../text/plain.js';

export type FieldAttributeChange = 'name' | 'kind' | 'required';
export type TemplateAttributeChange = 'name' | 'mode' | 'content';

export interface ChangedField {
  id: string;
  field: NoteTypeField;
  before: NoteTypeField;
  changes: FieldAttributeChange[];
}

export interface ChangedTemplate {
  id: string;
  template: NoteTypeTemplate;
  before: NoteTypeTemplate;
  changes: TemplateAttributeChange[];
}

export interface VersionDiff {
  changed: boolean;
  fields: {
    added: NoteTypeField[];
    removed: NoteTypeField[];
    changed: ChangedField[];
    orderChanged: boolean;
    order: string[];
  };
  sortField: { from: string; to: string } | null;
  templates: {
    added: NoteTypeTemplate[];
    removed: NoteTypeTemplate[];
    changed: ChangedTemplate[];
    orderChanged: boolean;
    order: string[];
  };
  cssChanged: boolean;
  /** Old-version items absent from the new definition (excluded when applied). */
  excluded: {
    fields: NoteTypeField[];
    templates: NoteTypeTemplate[];
  };
}

function sameField(left: NoteTypeField, right: NoteTypeField): boolean {
  return (
    left.name.trim() === right.name.trim() &&
    left.kind === right.kind &&
    left.required === right.required
  );
}

function sameTemplateContent(left: NoteTypeTemplate, right: NoteTypeTemplate): boolean {
  if (left.mode !== right.mode) return false;
  if (left.mode === 'blocks' && right.mode === 'blocks') {
    const sameBlocks = (
      a: readonly { field_id: string; style: string }[],
      b: readonly { field_id: string; style: string }[]
    ) =>
      a.length === b.length &&
      a.every((block, index) => {
        const other = b[index];
        return (
          other !== undefined && block.field_id === other.field_id && block.style === other.style
        );
      });
    return sameBlocks(left.front, right.front) && sameBlocks(left.back, right.back);
  }
  if (left.mode === 'html' && right.mode === 'html') {
    return left.front_html === right.front_html && left.back_html === right.back_html;
  }
  return false;
}

function commonOrderChanged(fromIds: readonly string[], toIds: readonly string[]): boolean {
  const fromSet = new Set(fromIds);
  const toSet = new Set(toIds);
  const commonFrom = fromIds.filter((id) => toSet.has(id));
  const commonTo = toIds.filter((id) => fromSet.has(id));
  return (
    commonFrom.length !== commonTo.length || commonFrom.some((id, index) => id !== commonTo[index])
  );
}

/** Structural comparison of two definitions for the P09 confirm dialog. */
export function diffVersions(from: NoteTypeDefinition, to: NoteTypeDefinition): VersionDiff {
  const fromFields = new Map(from.fields.map((field) => [field.id, field]));
  const toFields = new Map(to.fields.map((field) => [field.id, field]));

  const addedFields = to.fields.filter((field) => !fromFields.has(field.id));
  const removedFields = from.fields.filter((field) => !toFields.has(field.id));
  const changedFields: ChangedField[] = [];
  for (const field of to.fields) {
    const before = fromFields.get(field.id);
    if (!before) continue;
    const changes: FieldAttributeChange[] = [];
    if (before.name.trim() !== field.name.trim()) changes.push('name');
    if (before.kind !== field.kind) changes.push('kind');
    if (before.required !== field.required) changes.push('required');
    if (!sameField(before, field)) changedFields.push({ id: field.id, field, before, changes });
  }

  const fromTemplates = new Map(from.templates.map((template) => [template.id, template]));
  const toTemplates = new Map(to.templates.map((template) => [template.id, template]));
  const addedTemplates = to.templates.filter((template) => !fromTemplates.has(template.id));
  const removedTemplates = from.templates.filter((template) => !toTemplates.has(template.id));
  const changedTemplates: ChangedTemplate[] = [];
  for (const template of to.templates) {
    const before = fromTemplates.get(template.id);
    if (!before) continue;
    const changes: TemplateAttributeChange[] = [];
    if (before.name !== template.name) changes.push('name');
    if (before.mode !== template.mode) changes.push('mode');
    if (!sameTemplateContent(before, template)) changes.push('content');
    if (changes.length > 0) {
      changedTemplates.push({ id: template.id, template, before, changes });
    }
  }

  const fieldOrder = to.fields.map((field) => field.id);
  const templateOrder = to.templates.map((template) => template.id);
  const fieldsOrderChanged = commonOrderChanged(
    from.fields.map((field) => field.id),
    fieldOrder
  );
  const templatesOrderChanged = commonOrderChanged(
    from.templates.map((template) => template.id),
    templateOrder
  );
  const sortField =
    from.sort_field_id === to.sort_field_id
      ? null
      : { from: from.sort_field_id, to: to.sort_field_id };
  const cssChanged = (from.css ?? '') !== (to.css ?? '');

  const changed =
    addedFields.length > 0 ||
    removedFields.length > 0 ||
    changedFields.length > 0 ||
    fieldsOrderChanged ||
    sortField !== null ||
    addedTemplates.length > 0 ||
    removedTemplates.length > 0 ||
    changedTemplates.length > 0 ||
    templatesOrderChanged ||
    cssChanged;

  return {
    changed,
    fields: {
      added: addedFields,
      removed: removedFields,
      changed: changedFields,
      orderChanged: fieldsOrderChanged,
      order: fieldOrder
    },
    sortField,
    templates: {
      added: addedTemplates,
      removed: removedTemplates,
      changed: changedTemplates,
      orderChanged: templatesOrderChanged,
      order: templateOrder
    },
    cssChanged,
    excluded: {
      fields: removedFields,
      templates: removedTemplates
    }
  };
}

export interface VersionApplyNote {
  id: string;
  notetype: string;
  fields: Record<string, string>;
}

export interface VersionApplyVersion {
  id: string;
  definition: NoteTypeDefinition;
}

export interface DroppedFieldValue {
  fieldId: string;
  name: string;
  value: string;
}

export interface VersionApplyPlan {
  /** Values for the new version, keyed by field id (same ids keep values). */
  fields: Record<string, string>;
  /** Required fields of the new version without a value (D11 edit gate). */
  missingRequired: string[];
  /** Old fields that no longer exist in the new version, with their values. */
  droppedFields: DroppedFieldValue[];
  cards: {
    create: string[];
    revive: string[];
    keep: string[];
    drop: string[];
  };
  /** Card metadata for the new version (used by the write action). */
  computedCards: ComputedCard[];
}

/**
 * D11 preview and migration plan. `existingCards` should include tombstones so
 * a returning template can revive its old card row (B 4절); pass active rows
 * only when only active counts matter.
 */
export async function planVersionApply(
  note: VersionApplyNote,
  from: VersionApplyVersion,
  to: VersionApplyVersion,
  existingCards: readonly ExistingCardState[] = []
): Promise<VersionApplyPlan> {
  const values = note.fields ?? {};
  const fields: Record<string, string> = {};
  for (const field of to.definition.fields) {
    const value = values[field.id];
    fields[field.id] = typeof value === 'string' ? value : '';
  }

  const missingRequired = to.definition.fields
    .filter((field) => field.required && !hasFieldValue(fields[field.id]))
    .map((field) => field.id);

  const newFieldIds = new Set(to.definition.fields.map((field) => field.id));
  const droppedFields = from.definition.fields
    .filter((field) => !newFieldIds.has(field.id))
    .map((field) => ({
      fieldId: field.id,
      name: field.name,
      value: typeof values[field.id] === 'string' ? values[field.id]! : ''
    }));

  const computedCards = await computeCards(
    { id: note.id, notetype: note.notetype, fields },
    { id: to.id, typeId: note.notetype, definition: to.definition }
  );
  const diff: CardDiff = diffCards(existingCards, computedCards);

  return {
    fields,
    missingRequired,
    droppedFields,
    cards: {
      create: diff.create,
      revive: diff.revive,
      keep: diff.keep,
      drop: diff.softDelete
    },
    computedCards
  };
}
