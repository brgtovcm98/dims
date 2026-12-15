import type { McpServer } from '@modelcontextprotocol/server';
import { createDeckInputSchema } from '../../../shared/schema/mcp.js';
import { create as createDeck } from '../../service/decks/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerCreateDeck(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'create_deck',
    {
      title: 'Create deck',
      description: 'Create a deck with optional group name and description.',
      inputSchema: createDeckInputSchema,
      annotations: { readOnlyHint: false }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = createDeckInputSchema.parse(args);
        const result = createDeck(serviceContext(ctx, deps), {
          name: input.name,
          ...(input.group_name === undefined ? {} : { groupName: input.group_name }),
          ...(input.description === undefined ? {} : { description: input.description })
        });
        return okResult(`Created deck ${result.id}.`, {
          id: result.id,
          group_name: result.groupName,
          name: result.name,
          description: result.description
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
