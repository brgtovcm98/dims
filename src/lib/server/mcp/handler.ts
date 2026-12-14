import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import { z } from 'zod';
import type { BearerVerifier } from './auth.js';

export interface McpHandlerDependencies {
  verifyToken: BearerVerifier;
}

/**
 * M0 MCP endpoint (E 3절, I 6절, A 5절). The `ping` tool is a temporary
 * connectivity check and is removed in M5. All requests require Bearer auth;
 * there is no unauthenticated verification endpoint exposed.
 */
export function createDimsMcpHandler({ verifyToken }: McpHandlerDependencies) {
  const handler = createMcpHandler((server) => {
    server.registerTool(
      'ping',
      {
        title: 'Ping',
        description: 'M0 connectivity check. Returns pong.',
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true }
      },
      async () => ({
        content: [{ type: 'text', text: 'pong' }]
      })
    );
  });

  return withMcpAuth(handler, verifyToken, { required: true });
}
