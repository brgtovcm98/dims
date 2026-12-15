/** Shared types/helpers for MCP tool modules (E 3절, I 6절). */
import type { ServerContext } from '@modelcontextprotocol/server';
import type { AppDatabase } from '../../db/client.js';
import type { ServiceContext } from '../../service/context.js';

export interface McpToolDeps {
  getDb: () => AppDatabase;
  now: () => number;
}

export function serviceContext(serverCtx: ServerContext, deps: McpToolDeps): ServiceContext {
  const auth = serverCtx.http?.authInfo;
  return {
    db: deps.getDb(),
    now: deps.now(),
    actor: 'mcp',
    tokenId: auth?.clientId ?? null
  };
}

export function requestIdOf(serverCtx: ServerContext): string | null {
  const id = serverCtx.mcpReq.id;
  return id === undefined || id === null ? null : String(id);
}
