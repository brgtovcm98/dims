import type { McpServer } from '@modelcontextprotocol/server';
import { deleteNotesInputSchema } from '../../../shared/schema/mcp.js';
import { markPendingDelete } from '../../service/notes/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerDeleteNotes(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'delete_notes',
    {
      title: 'Propose note deletion',
      description:
        'Mark notes pending_delete for human review in the web UI. Does not delete immediately.',
      inputSchema: deleteNotesInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = deleteNotesInputSchema.parse(args);
        const result = markPendingDelete(serviceContext(ctx, deps), input.note_ids);
        const unchanged = result.unchanged ?? [];
        const structured = {
          updated: result.updated,
          unchanged,
          missing: result.missing
        };
        return okResult(
          `Marked ${result.updated.length} notes pending_delete` +
            (unchanged.length > 0 ? `, ${unchanged.length} already pending` : '') +
            (result.missing.length > 0 ? `, ${result.missing.length} missing` : '') +
            '. 웹 UI의 AI 검토 탭에서 최종 확인 후 삭제됩니다.',
          structured
        );
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
