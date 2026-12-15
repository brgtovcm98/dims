/** CSV/TSV import API inputs (E 2절, D 5절). */
import { z } from 'zod';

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
