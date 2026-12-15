import type { McpServer } from '@modelcontextprotocol/server';
import { searchNotesInputSchema } from '../../../shared/schema/mcp.js';
import { searchNotes } from '../../service/search/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerSearchNotes(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'search_notes',
    {
      title: 'Search notes',
      description: 'Search notes by text and structured filters.',
      inputSchema: searchNotesInputSchema,
      annotations: { readOnlyHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = searchNotesInputSchema.parse(args);
        const result = searchNotes(serviceContext(ctx, deps), input);
        const text =
          result.notes.length === 0
            ? 'No notes found.'
            : `Found ${result.notes.length} notes` +
              (result.next_cursor ? ` · next_cursor: ${result.next_cursor}` : '');
        return okResult(text, { ...result });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
