import type { McpServer } from '@modelcontextprotocol/server';
import { getStatsInputSchema } from '../../../shared/schema/mcp.js';
import { getStats } from '../../service/study/index.js';
import { okResult, errorResult, type ToolResult } from './result.js';
import { serviceContext, type McpToolDeps } from './types.js';

export function registerGetStats(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'get_stats',
    {
      title: 'Get stats',
      description: 'Today summary, 30-day retention, deck/group counts and leeches.',
      inputSchema: getStatsInputSchema,
      annotations: { readOnlyHint: true }
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        getStatsInputSchema.parse(args);
        const stats = getStats(serviceContext(ctx, deps));
        return okResult(
          `Today: ${stats.today.reviewed} reviewed, ${stats.today.study_ms}ms studied; ` +
            `${stats.decks.length} decks, ${stats.leeches.length} leeches.`,
          { ...stats }
        );
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
