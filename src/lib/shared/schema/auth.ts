/** Auth/devices API inputs and login wire responses (E 4절, F 6절). */
import { z } from 'zod';

export const loginRequestSchema = z.object({
  password: z.string().min(1).max(1024),
  /** `sync_state.device_id` from a previous login (F 6절). */
  device_id: z.string().min(1).optional()
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const loginResponseSchema = z.object({
  device_id: z.string().min(1),
  redirect_to: z.string().min(1).optional()
});

export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const loginErrorDetailsSchema = z.object({
  locked: z.boolean().optional(),
  retry_after_ms: z.number().int().min(0).optional(),
  remaining_attempts: z.number().int().min(0).optional()
});

export type LoginErrorDetails = z.infer<typeof loginErrorDetailsSchema>;

export const loginErrorEnvelopeSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
  details: loginErrorDetailsSchema.optional()
});

export type LoginErrorEnvelope = z.infer<typeof loginErrorEnvelopeSchema>;

export const loginErrorResponseSchema = z.object({ error: loginErrorEnvelopeSchema });

export type LoginErrorResponse = z.infer<typeof loginErrorResponseSchema>;

export const deviceIdParamSchema = z.string().min(1).max(128);
