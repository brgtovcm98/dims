import type { McpServer } from '@modelcontextprotocol/server';
import { updateNoteInputSchema } from '../../../shared/schema/mcp.js';
import { update } from '../../service/notes/index.js';
import { okResult, errorResult, toolError, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerUpdateNote(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'update_note',
    {
      title: 'Update note',
      description: 'Update fields and/or tags of a note using its current version.',
      inputSchema: updateNoteInputSchema,
      annotations: { readOnlyHint: false }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = updateNoteInputSchema.parse(args);
        const result = await update(serviceContext(ctx, deps), input.id, {
          ...(input.version_id === undefined ? {} : { versionId: input.version_id }),
          ...(input.fields === undefined ? {} : { fields: input.fields }),
          ...(input.tags === undefined ? {} : { tags: input.tags })
        });
        if (result.status === 'schema_changed') {
          return toolError('conflict', 'Note type version changed', {
            reason: 'schema_changed',
            note_id: result.noteId,
            server_version_id: result.serverVersionId
          });
        }
        return okResult(`Updated note ${result.noteId}.`, {
          note_id: result.noteId,
          status: 'updated',
          card_ids: result.cardIds
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
