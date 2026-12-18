/**
 * One-line JSON logs for requests and unexpected server errors (G 5절, I 9절).
 *
 * Only path/method/status/duration values and Error name/stack frames are
 * serialized. Query strings, headers, bodies, cookies, tokens, card content
 * and filenames never enter this module.
 */
export interface RequestLogInput {
  t: number;
  method: string;
  path: string;
  status: number;
  duration_ms: number;
}

export type RequestLogLine = RequestLogInput & { level: 'info' | 'error' };

export interface ServerErrorLogLine {
  t: number;
  level: 'error';
  name: string;
  stack?: string;
}

/** V8 stack strings start with the message line, so keep only frame lines. */
export function stackFramesOnly(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return undefined;
  const lines = error.stack.split('\n');
  const firstFrame = lines.findIndex((line) => /^\s+at /.test(line));
  if (firstFrame < 0) return undefined;
  return lines.slice(firstFrame).join('\n');
}

export function requestLogLine(input: RequestLogInput): RequestLogLine {
  return {
    t: input.t,
    level: input.status >= 500 ? 'error' : 'info',
    method: input.method,
    path: input.path,
    status: input.status,
    duration_ms: input.duration_ms
  };
}

export function logRequest(input: RequestLogInput): void {
  console.log(JSON.stringify(requestLogLine(input)));
}

export function logServerError(input: { t: number; error: unknown }): void {
  const name = input.error instanceof Error && input.error.name ? input.error.name : 'UnknownError';
  const line: ServerErrorLogLine = { t: input.t, level: 'error', name };
  const stack = stackFramesOnly(input.error);
  if (stack !== undefined) line.stack = stack;
  console.error(JSON.stringify(line));
}
