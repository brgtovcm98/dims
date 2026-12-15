import { createDimsMcpHandler } from '#lib/server/mcp/handler.js';
import { createBearerVerifier } from '#lib/server/mcp/auth.js';
import { getDb } from '#lib/server/db/index.js';
import type { RequestHandler } from './$types';

const handler = createDimsMcpHandler({
  verifyToken: (request, bearerToken) => createBearerVerifier(getDb())(request, bearerToken),
  getDb
});

export const GET: RequestHandler = ({ request }) => handler(request);
export const POST: RequestHandler = ({ request }) => handler(request);
