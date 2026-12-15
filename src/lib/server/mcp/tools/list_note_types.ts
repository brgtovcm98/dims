import type { McpServer } from '@modelcontextprotocol/server';
import { listNoteTypesInputSchema } from '../../../shared/schema/mcp.js';
import { list as listNoteTypes } from '../../service/notetypes/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerListNoteTypes(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'list_note_types',
    {
      title: 'List note types',
      description: 'List available note types with their current version id.',
      inputSchema: listNoteTypesInputSchema,
      annotations: { readOnlyHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = listNoteTypesInputSchema.parse(args);
        const result = listNoteTypes(serviceContext(ctx, deps), {
          limit: input.limit,
          ...(input.cursor === undefined ? {} : { cursor: input.cursor })
        });
        const text =
          result.note_types.length === 0
            ? 'No note types.'
            : `Note types: ${result.note_types.map((item) => `${item.id} (${item.name})`).join(', ')}` +
              (result.next_cursor ? ` · next_cursor: ${result.next_cursor}` : '');
        return okResult(text, { ...result });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
