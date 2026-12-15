import type { McpServer } from '@modelcontextprotocol/server';
import { getNoteInputSchema } from '../../../shared/schema/mcp.js';
import { getDetail } from '../../service/notes/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerGetNote(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'get_note',
    {
      title: 'Get note',
      description: 'Get a note with fields, tags and card states.',
      inputSchema: getNoteInputSchema,
      annotations: { readOnlyHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = getNoteInputSchema.parse(args);
        const note = getDetail(serviceContext(ctx, deps), input.id);
        return okResult(`Note ${note.id}: ${note.status}, ${note.cards.length} card(s).`, { note });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
