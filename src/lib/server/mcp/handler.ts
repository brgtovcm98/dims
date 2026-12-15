import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import type { AuthInfo } from '@modelcontextprotocol/server';
import { fail } from '../http/errors.js';
import type { AppDatabase } from '../db/client.js';
import type { BearerVerifier } from './auth.js';
import { MCP_TOOL_SCOPES, registerAllTools, type McpToolScope } from './tools/index.js';

export interface McpHandlerDependencies {
  verifyToken: BearerVerifier;
  getDb: () => AppDatabase;
  now?: () => number;
}

function scopeAllows(scopes: readonly string[], required: McpToolScope): boolean {
  if (required === 'write') return scopes.includes('write');
  return scopes.includes('read') || scopes.includes('write');
}

async function calledToolNames(request: Request): Promise<string[]> {
  if (request.method !== 'POST') return [];
  let text: string;
  try {
    text = await request.clone().text();
  } catch {
    return [];
  }
  if (text.trim().length === 0) return [];
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return [];
  }
  const messages = Array.isArray(body) ? body : [body];
  const names: string[] = [];
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue;
    const record = message as { method?: unknown; params?: { name?: unknown } };
    if (record.method === 'tools/call') {
      // A malformed tools/call must not fall through as an unconstrained call.
      names.push(typeof record.params?.name === 'string' ? record.params.name : '');
    }
  }
  return names;
}

/**
 * M5 MCP endpoint (E 3절, I 6절). Streamable HTTP via `mcp-handler` 2.x;
 * `/mcp` accepts only Bearer tokens. A tool call whose required scope is not
 * granted is rejected with HTTP 403 JSON before reaching the MCP server.
 */
export function createDimsMcpHandler({
  verifyToken,
  getDb,
  now = Date.now
}: McpHandlerDependencies) {
  const handler = createMcpHandler(
    (server) => {
      registerAllTools(server, { getDb, now });
    },
    { serverInfo: { name: 'dims', version: '0.1.0' } }
  );

  const authenticated = withMcpAuth(
    async (request) => {
      const toolNames = await calledToolNames(request);
      const auth = (request as Request & { auth?: AuthInfo }).auth;
      if (auth) {
        for (const toolName of toolNames) {
          // Unknown tool names require `write`; only declared read tools are
          // callable with a read-only token.
          const required = MCP_TOOL_SCOPES[toolName] ?? 'write';
          if (!scopeAllows(auth.scopes, required)) {
            return fail('forbidden', 'Token scope does not allow this tool', {
              tool: toolName,
              required_scope: required
            });
          }
        }
      }
      return handler(request);
    },
    verifyToken,
    { required: true }
  );

  return authenticated;
}
