/** MCP tool input schemas (E 3절, I 6절). */
import { z } from 'zod';

export const MCP_BATCH_MAX = 100;
export const MCP_LIST_DEFAULT = 20;
export const MCP_LIST_MAX = 100;

const listPagination = {
  limit: z.number().int().min(1).max(MCP_LIST_MAX).default(MCP_LIST_DEFAULT),
  cursor: z.string().min(1).optional()
};

export const listNoteTypesInputSchema = z.object(listPagination);

export const getNoteTypeInputSchema = z.object({
  id: z.string().min(1),
  version_id: z.string().min(1).optional()
});

export const listDecksInputSchema = z.object(listPagination);

export const searchNotesInputSchema = z.object({
  query: z.string().optional(),
  deck_id: z.string().min(1).optional(),
  group_name: z.string().min(1).optional(),
  tag: z.string().min(1).optional(),
  notetype: z.string().min(1).optional(),
  status: z.enum(['active', 'draft', 'pending_delete']).optional(),
  state: z.enum(['new', 'learning', 'review', 'relearning']).optional(),
  suspended: z.boolean().optional(),
  leech: z.boolean().optional(),
  ...listPagination
});

export const getNoteInputSchema = z.object({
  id: z.string().min(1)
});

export const getStatsInputSchema = z.object({});

export const addMcpNoteSchema = z.object({
  deck_id: z.string().min(1),
  notetype: z.string().min(1),
  version_id: z.string().min(1).optional(),
  fields: z.record(z.string(), z.string()),
  tags: z.array(z.string()).optional()
});

export const addNotesInputSchema = z.object({
  notes: z.array(addMcpNoteSchema).min(1).max(MCP_BATCH_MAX),
  activate: z.boolean().optional().default(false)
});

export const updateNoteInputSchema = z
  .object({
    id: z.string().min(1),
    version_id: z.string().min(1).optional(),
    fields: z.record(z.string(), z.string()).optional(),
    tags: z.array(z.string()).optional()
  })
  .refine((value) => value.fields !== undefined || value.tags !== undefined, {
    message: 'fields or tags is required'
  });

export const createDeckInputSchema = z.object({
  name: z.string().min(1).max(80),
  group_name: z.string().max(80).nullable().optional(),
  description: z.string().max(200).optional()
});

export const deleteNotesInputSchema = z.object({
  note_ids: z.array(z.string().min(1)).min(1).max(MCP_BATCH_MAX)
});

export const suspendCardsInputSchema = z.object({
  card_ids: z.array(z.string().min(1)).min(1).max(MCP_BATCH_MAX),
  suspended: z.boolean()
});

export type AddMcpNoteInput = z.infer<typeof addMcpNoteSchema>;
export type AddNotesInput = z.infer<typeof addNotesInputSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteInputSchema>;
export type SearchNotesInput = z.infer<typeof searchNotesInputSchema>;
export type ListParams = z.infer<typeof listNoteTypesInputSchema>;
