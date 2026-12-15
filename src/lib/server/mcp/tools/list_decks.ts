import type { McpServer } from '@modelcontextprotocol/server';
import { listDecksInputSchema } from '../../../shared/schema/mcp.js';
import { listWithCounts } from '../../service/decks/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerListDecks(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'list_decks',
    {
      title: 'List decks',
      description: 'List active decks and groups with today card counts.',
      inputSchema: listDecksInputSchema,
      annotations: { readOnlyHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = listDecksInputSchema.parse(args);
        const result = listWithCounts(serviceContext(ctx, deps), {
          limit: input.limit,
          ...(input.cursor === undefined ? {} : { cursor: input.cursor })
        });
        const structured = {
          decks: result.decks.map((item) => ({
            id: item.id,
            group_name: item.groupName,
            name: item.name,
            description: item.description,
            counts: item.counts
          })),
          groups: result.groups,
          next_cursor: result.next_cursor
        };
        const text =
          structured.decks.length === 0
            ? 'No decks.'
            : `Decks: ${structured.decks.map((item) => (item.group_name ? `${item.group_name} / ${item.name}` : item.name)).join(', ')}` +
              (structured.next_cursor ? ` · next_cursor: ${structured.next_cursor}` : '');
        return okResult(text, structured);
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
