/** CSV/TSV import API inputs (E 2절, D 5절). */
import { z } from 'zod';
import { IMPORT_FILENAME_MAX_LENGTH } from '../limits.js';

export const importDelimiterSchema = z.enum(['auto', 'tab', 'comma', 'semicolon', 'pipe']);

export const columnMapSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('field'), field_id: z.string().min(1) }),
  z.object({ kind: z.literal('tags') }),
  z.object({ kind: z.literal('ignore') })
]);

export const importOptionsSchema = z.object({
  delimiter: importDelimiterSchema,
  has_header: z.boolean(),
  notetype_id: z.string().min(1),
  version_id: z.string().min(1),
  deck_id: z.string().min(1),
  tags: z.array(z.string()),
  mapping: z.array(columnMapSchema),
  duplicate: z.enum(['skip', 'add'])
});

export const importUploadQuerySchema = z.object({
  filename: z.string().min(1),
  delimiter: importDelimiterSchema.default('auto'),
  has_header: z
    .enum(['0', '1', 'true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? true : value === '1' || value === 'true'))
});

export type ImportDelimiterOption = z.infer<typeof importDelimiterSchema>;
export type ColumnMap = z.infer<typeof columnMapSchema>;
export type ImportOptions = z.infer<typeof importOptionsSchema>;
export type ImportUploadQuery = z.infer<typeof importUploadQuerySchema>;

export type ImportFilenameValidation =
  | { ok: true; filename: string }
  | {
      ok: false;
      status: 400 | 422;
      message: string;
      details: Record<string, unknown>;
    };

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates the upload filename (E 2절 "보안·한도"). It is never used as a
 * storage path (the job UUID is); this only bounds what is stored/displayed.
 */
export function validateImportFilename(filenameRaw: string | undefined): ImportFilenameValidation {
  const raw = filenameRaw ?? '';
  if (raw.length === 0) {
    return {
      ok: false,
      status: 400,
      message: 'filename is required',
      details: { reason: 'missing_filename' }
    };
  }
  if (hasControlCharacters(raw)) {
    return {
      ok: false,
      status: 422,
      message: 'filename must not contain control characters',
      details: { reason: 'invalid_filename', detail: 'control_characters' }
    };
  }
  const filename = raw.trim();
  if (filename.length === 0) {
    return {
      ok: false,
      status: 422,
      message: 'filename is required',
      details: { reason: 'invalid_filename', detail: 'empty' }
    };
  }
  if (filename.length > IMPORT_FILENAME_MAX_LENGTH) {
    return {
      ok: false,
      status: 422,
      message: `filename must be ${IMPORT_FILENAME_MAX_LENGTH} characters or fewer`,
      details: {
        reason: 'invalid_filename',
        detail: 'too_long',
        max_length: IMPORT_FILENAME_MAX_LENGTH
      }
    };
  }
  return { ok: true, filename };
}

// --- import API responses (E 2절) ------------------------------------------

export type ImportDelimiter = Exclude<ImportDelimiterOption, 'auto'>;

export interface ImportColumn {
  index: number;
  header: string | null;
}

export interface ImportPreviewRow {
  row_number: number;
  fields: Record<string, string>;
  tags: string[];
  action: 'add' | 'skip' | 'error';
  cards: number;
  warnings: string[];
  errors: Array<{ field_id: string | null; reason: string }>;
}

export interface ImportTotalsResponse {
  notes_to_add: number;
  cards_to_create: number;
  skipped: number;
  errors: number;
  warnings: number;
}

export interface ImportPreviewResponse {
  id: string;
  delimiter: ImportDelimiter;
  has_header: boolean;
  row_count: number;
  columns: ImportColumn[];
  sample_rows: string[][];
  version_id: string;
  rows: ImportPreviewRow[];
  totals: ImportTotalsResponse;
}
