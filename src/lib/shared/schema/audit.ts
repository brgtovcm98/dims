/** Audit log API query schema (E 2·5절). */
import { z } from 'zod';

export const auditListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).optional(),
  actor: z.enum(['ui', 'mcp', 'sync']).optional(),
  action: z.string().min(1).optional(),
  token_id: z.string().min(1).optional(),
  from: z.coerce.number().int().min(0).optional(),
  to: z.coerce.number().int().min(0).optional()
});

export type AuditListQuery = z.infer<typeof auditListQuerySchema>;
