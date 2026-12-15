/** MCP tool result helpers: text summary + structuredContent, or isError (E 3절). */
import { ZodError } from 'zod';
import { isDomainError } from '../../service/errors.js';

export interface ToolTextContent {
  type: 'text';
  text: string;
}

export interface ToolResult {
  [key: string]: unknown;
  content: ToolTextContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export function okResult(text: string, structuredContent: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text }],
    structuredContent
  };
}

export function toolError(
  code: string,
  message: string,
  details?: Record<string, unknown>
): ToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: `${code}: ${message}` }],
    structuredContent: {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details })
      }
    }
  };
}

export function errorResult(error: unknown): ToolResult {
  if (isDomainError(error)) {
    return toolError(error.code, error.message, error.details);
  }
  if (error instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) {
      fields[issue.path.join('.') || '_'] = issue.message;
    }
    return toolError('invalid_input', 'Request validation failed', fields);
  }
  return toolError('internal', 'Internal server error');
}
