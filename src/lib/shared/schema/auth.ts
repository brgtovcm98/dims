/** Auth/devices API inputs (E 4절, F 6절). */
import { z } from 'zod';

export const loginRequestSchema = z.object({
  password: z.string().min(1).max(1024),
  /** `sync_state.device_id` from a previous login (F 6절). */
  device_id: z.string().min(1).optional()
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const deviceIdParamSchema = z.string().min(1).max(128);
