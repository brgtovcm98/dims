/**
 * MCP auth entry point. The shared bearer implementation lives in
 * `server/auth/bearer.ts` (E 4절, I 6절); this module keeps the MCP-facing
 * import path used by the route and tests.
 */
export {
  TOKEN_LAST_USED_THROTTLE_MS,
  createBearerVerifier,
  verifyBearerToken,
  type BearerVerifier,
  type VerifiedToken
} from '../auth/bearer.js';
