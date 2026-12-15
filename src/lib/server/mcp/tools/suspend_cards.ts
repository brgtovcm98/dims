import type { McpServer } from '@modelcontextprotocol/server';
import { suspendCardsInputSchema } from '../../../shared/schema/mcp.js';
import { setCardsSuspended } from '../../service/study/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerSuspendCards(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'suspend_cards',
    {
      title: 'Suspend or unsuspend cards',
      description: 'Change the suspended flag of one or more cards.',
      inputSchema: suspendCardsInputSchema,
      annotations: { readOnlyHint: false }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const input = suspendCardsInputSchema.parse(args);
        const result = setCardsSuspended(serviceContext(ctx, deps), {
          cardIds: input.card_ids,
          suspended: input.suspended
        });
        return okResult(
          `${input.suspended ? 'Suspended' : 'Unsuspended'} ${result.updated.length} cards` +
            (result.unchanged.length > 0 ? `, ${result.unchanged.length} unchanged` : '') +
            (result.missing.length > 0 ? `, ${result.missing.length} missing` : '') +
            '.',
          { ...result }
        );
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
