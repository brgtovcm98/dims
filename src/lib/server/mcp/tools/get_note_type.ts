import type { McpServer } from '@modelcontextprotocol/server';
import { getNoteTypeInputSchema } from '../../../shared/schema/mcp.js';
import { get as getNoteType } from '../../service/notetypes/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerGetNoteType(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'get_note_type',
    {
      title: 'Get note type',
      description: 'Get fields, sort field and templates for a note type version.',
      inputSchema: getNoteTypeInputSchema,
      annotations: { readOnlyHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = getNoteTypeInputSchema.parse(args);
        const result = getNoteType(serviceContext(ctx, deps), input.id, input.version_id);
        return okResult(`Note type ${result.id} (${result.name}) version ${result.version_id}.`, {
          ...result
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
