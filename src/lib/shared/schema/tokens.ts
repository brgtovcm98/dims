/** MCP token API schemas (E 2·4절). */
import { z } from 'zod';

export const tokenScopesSchema = z
  .array(z.enum(['read', 'write']))
  .min(1)
  .max(2)
  .refine((values) => new Set(values).size === values.length, {
    message: 'scopes must not contain duplicates'
  });

export const issueTokenRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: tokenScopesSchema,
  expires_at: z.number().int().min(0).nullable().optional()
});

export type IssueTokenRequest = z.infer<typeof issueTokenRequestSchema>;

export interface TokenSummary {
  id: string;
  name: string;
  scopes: string[];
  created_at: number;
  expires_at: number | null;
  last_used_at: number | null;
  revoked_at: number | null;
}

export interface IssuedTokenResponse extends TokenSummary {
  token: string;
}
