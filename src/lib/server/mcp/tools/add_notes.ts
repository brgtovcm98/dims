import type { McpServer } from '@modelcontextprotocol/server';
import { addNotesInputSchema } from '../../../shared/schema/mcp.js';
import { addFromMcp } from '../../service/notes/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { requestIdOf, serviceContext, type McpToolDeps } from './types.js';

export function registerAddNotes(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'add_notes',
    {
      title: 'Add notes',
      description: 'Add one or more notes (max 100). Draft by default; activate: true for active.',
      inputSchema: addNotesInputSchema,
      annotations: { readOnlyHint: false }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = addNotesInputSchema.parse(args);
        const result = await addFromMcp(serviceContext(ctx, deps), input, requestIdOf(ctx));
        if (result.errors.length > 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `add_notes failed: ${result.errors.length} error(s); nothing was saved.`
              }
            ],
            structuredContent: {
              added: [],
              errors: result.errors
            }
          };
        }
        return okResult(`Added ${result.added.length} notes (${result.status}).`, {
          added: result.added,
          status: result.status,
          errors: []
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
