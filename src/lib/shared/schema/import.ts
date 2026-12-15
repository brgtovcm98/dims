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
