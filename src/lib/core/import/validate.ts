/**
 * Row validation and preview/run totals for CSV/TSV import (D 5절, E 2절).
 *
 * A row with fewer cells fills missing fields with empty strings and adds a
 * warning; extra cells are discarded with a warning. Required fields (built-in
 * rules plus custom definition `required`) and zero-card rows become error
 * rows while other rows continue. Duplicate skipping compares the normalized
 * `sort_text` checksum against active notes and earlier rows in the same file.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { ImportOptions } from '../../shared/schema/import.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import {
  computeCards,
  extractSortText,
  hasFieldValue,
  type ComputedCard
} from '../cardgen/index.js';
import { checksum, normalizeTag } from '../text/normalize.js';
import { importRequiredFieldIds } from './mapping.js';
import type { ImportDataRow, ParsedImportDocument } from './parse.js';

/** Placeholder id used only to count cards and compute sort text/checksum. */
const PREVIEW_NOTE_ID = '00000000-0000-0000-0000-000000000000';

export type ImportRowAction = 'add' | 'skip' | 'error';

export interface ImportRowError {
  field_id: string | null;
  reason: string;
}

export interface ValidatedImportRow {
  row_number: number;
  fields: Record<string, string>;
  tags: string[];
  action: ImportRowAction;
  cards: number;
  warnings: string[];
  errors: ImportRowError[];
  /** Row cells trimmed/padded to the document column count (errors.csv). */
  cells: string[];
  /** Present for non-error rows; used for duplicate checks. */
  checksum?: number;
  /**
   * Full card/checksum preparation when a real note id is supplied (run).
   * Lets `service/notes` reuse the same core/cardgen result without a second
   * round of card generation and checksum hashing (F4).
   */
  build?: {
    noteId: string;
    cards: ComputedCard[];
    sortText: string;
    checksum: number;
  };
}

export interface ImportTotals {
  notes_to_add: number;
  cards_to_create: number;
  skipped: number;
  errors: number;
  warnings: number;
}

export interface ValidatedImport {
  rows: ValidatedImportRow[];
  totals: ImportTotals;
}

export interface AnalyzeImportInput {
  document: ParsedImportDocument;
  options: ImportOptions;
  definition: NoteTypeDefinition;
  /** Optional real note id per valid row; Preview omits it (placeholder id). */
  noteIdForRow?: (row: ImportDataRow, index: number) => string;
}

function parseTagCell(value: string): string[] {
  if (!value) return [];
  return value
    .split(/[\s,]+/)
    .map((tag) => normalizeTag(tag))
    .filter((tag) => tag.length > 0);
}

function normalizedCells(row: ImportDataRow, columnCount: number): string[] {
  return Array.from({ length: columnCount }, (_, index) => row.cells[index] ?? '');
}

async function analyzeRow(
  row: ImportDataRow,
  columnCount: number,
  options: ImportOptions,
  definition: NoteTypeDefinition,
  noteIdFactory?: () => string
): Promise<ValidatedImportRow> {
  const warnings: string[] = [];
  const cells = normalizedCells(row, columnCount);

  if (row.cells.length < columnCount) {
    warnings.push(`missing_columns:${columnCount - row.cells.length}`);
  } else if (row.cells.length > columnCount) {
    warnings.push(`extra_columns:${row.cells.length - columnCount}`);
  }

  const fields: Record<string, string> = {};
  for (const field of definition.fields) {
    fields[field.id] = '';
  }

  const tagSet = new Set<string>();
  for (const tag of options.tags) {
    const normalized = normalizeTag(tag);
    if (normalized.length > 0) {
      tagSet.add(normalized);
    }
  }

  options.mapping.forEach((entry, index) => {
    if (entry.kind === 'field') {
      fields[entry.field_id] = cells[index] ?? '';
    } else if (entry.kind === 'tags') {
      for (const tag of parseTagCell(cells[index] ?? '')) {
        tagSet.add(tag);
      }
    }
  });

  const tags = [...tagSet];
  const errors: ImportRowError[] = [];

  for (const fieldId of importRequiredFieldIds(options.notetype_id, definition)) {
    if (!hasFieldValue(fields[fieldId])) {
      errors.push({ field_id: fieldId, reason: 'required' });
    }
  }

  let cards = 0;
  let rowChecksum: number | undefined;
  let build: ValidatedImportRow['build'];

  if (errors.length === 0) {
    const noteId = noteIdFactory ? noteIdFactory() : PREVIEW_NOTE_ID;
    const note = {
      id: noteId,
      notetype: options.notetype_id,
      fields
    };
    const version = {
      id: options.version_id,
      typeId: options.notetype_id,
      definition
    };
    const computed = await computeCards(note, version);
    if (computed.length === 0) {
      errors.push({ field_id: null, reason: 'no_cards' });
    } else {
      cards = computed.length;
      const sortText = extractSortText(note, version);
      rowChecksum = await checksum(sortText);
      if (noteIdFactory) {
        build = { noteId, cards: computed, sortText, checksum: rowChecksum };
      }
    }
  }

  const action: ImportRowAction = errors.length > 0 ? 'error' : 'add';
  return {
    row_number: row.row_number,
    fields,
    tags,
    action,
    cards: action === 'error' ? 0 : cards,
    warnings,
    errors,
    cells,
    ...(action === 'error' || rowChecksum === undefined ? {} : { checksum: rowChecksum }),
    ...(build === undefined ? {} : { build })
  };
}

/**
 * Validates every data row without applying duplicate skipping. Call
 * `applyImportDuplicateRules` next with the current active checksums.
 */
export async function analyzeImportRows(input: AnalyzeImportInput): Promise<ValidatedImport> {
  const rows: ValidatedImportRow[] = [];
  for (const [index, row] of input.document.rows.entries()) {
    const makeId = input.noteIdForRow;
    const noteIdFactory = makeId ? () => makeId(row, index) : undefined;
    rows.push(
      await analyzeRow(
        row,
        input.document.column_count,
        input.options,
        input.definition,
        noteIdFactory
      )
    );
  }

  const totals: ImportTotals = {
    notes_to_add: 0,
    cards_to_create: 0,
    skipped: 0,
    errors: 0,
    warnings: 0
  };

  for (const row of rows) {
    if (row.action === 'add') {
      totals.notes_to_add += 1;
      totals.cards_to_create += row.cards;
    } else if (row.action === 'error') {
      totals.errors += 1;
    }
    totals.warnings += row.warnings.length;
  }

  return { rows, totals };
}

/**
 * Applies duplicate handling synchronously (safe inside a DB transaction).
 * Existing active notes and earlier rows in the same file count as duplicates
 * when `duplicate === 'skip'`. Error rows are never inserted or skipped.
 */
export function applyImportDuplicateRules(
  baseRows: readonly ValidatedImportRow[],
  existingChecksums: ReadonlySet<number>,
  duplicate: ImportOptions['duplicate']
): ValidatedImport {
  const seen = new Set<number>(existingChecksums);
  const rows: ValidatedImportRow[] = [];
  const totals: ImportTotals = {
    notes_to_add: 0,
    cards_to_create: 0,
    skipped: 0,
    errors: 0,
    warnings: 0
  };

  for (const row of baseRows) {
    totals.warnings += row.warnings.length;
    if (row.action === 'error' || row.errors.length > 0) {
      const errorRow: ValidatedImportRow = { ...row, action: 'error', cards: 0 };
      rows.push(errorRow);
      totals.errors += 1;
      continue;
    }

    const isDuplicate =
      duplicate === 'skip' && row.checksum !== undefined && seen.has(row.checksum);
    if (row.checksum !== undefined) {
      seen.add(row.checksum);
    }

    if (isDuplicate) {
      rows.push({ ...row, action: 'skip', cards: 0 });
      totals.skipped += 1;
      continue;
    }

    rows.push({ ...row, action: 'add' });
    totals.notes_to_add += 1;
    totals.cards_to_create += row.cards;
  }

  return { rows, totals };
}
