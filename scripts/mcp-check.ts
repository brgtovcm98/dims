/**
 * MCP end-to-end protocol check (docs/E 6절, docs/A 8절).
 *
 * Usage: npm run build && npx tsx scripts/mcp-check.ts
 * Env: MCP_CHECK_PORT (default 4220), MCP_CHECK_REPORT (optional JSON output path).
 *
 * Starts its own `node build` server on 127.0.0.1 with a fresh temp DATA_DIR and a
 * generated password, then drives `/mcp` with raw JSON-RPC over Streamable HTTP and the
 * web API with a real session. Every step prints PASS/FAIL with the evidence it saw
 * (HTTP status, tool result, DB rows, audit rows). It is not an MCP Inspector or Claude
 * Code run; it only proves the HTTP/JSON-RPC contract. Never touches /data, `.env`, or
 * a server it did not start. Exit code 1 when any check fails.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { argon2id, hash } from 'argon2';
import Database from 'better-sqlite3';

const PORT = Number(process.env.MCP_CHECK_PORT ?? 4220);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = `check-${randomBytes(6).toString('hex')}`;
const DATA_DIR = mkdtempSync(join(tmpdir(), 'dims-mcp-check-'));
if (!DATA_DIR.startsWith(resolve(tmpdir()) + sep) || DATA_DIR === resolve('/data')) {
  throw new Error(`DATA_DIR must be a temp directory, got ${DATA_DIR}`);
}

type Check = { ok: boolean; name: string; detail: string };
const checks: Check[] = [];
let serverLog = '';

function record(ok: boolean, name: string, detail = ''): void {
  checks.push({ ok, name, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}\n`);
}

/** Reads `a.b.0.c` from an unknown JSON value without `any`. */
function at(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

interface Reply {
  status: number;
  body: unknown;
}

let cookie = '';

async function request(
  path: string,
  init: { method?: string; body?: unknown; bearer?: string; withCookie?: boolean } = {}
): Promise<Reply> {
  const headers: Record<string, string> = {
    origin: BASE,
    accept: 'application/json, text/event-stream'
  };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (init.bearer) headers.authorization = `Bearer ${init.bearer}`;
  if (init.withCookie !== false && cookie) headers.cookie = cookie;
  const response = await fetch(BASE + path, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    redirect: 'manual'
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    const data = /^data: (.*)$/m.exec(text)?.[1];
    if (data) {
      try {
        body = JSON.parse(data);
      } catch {
        // keep raw text
      }
    }
  }
  return { status: response.status, body };
}

let rpcId = 1;
function rpc(bearer: string | undefined, method: string, params: unknown = {}): Promise<Reply> {
  return request('/mcp', {
    body: { jsonrpc: '2.0', id: rpcId++, method, params },
    bearer,
    withCookie: false
  });
}
function callTool(bearer: string | undefined, name: string, args: unknown): Promise<Reply> {
  return rpc(bearer, 'tools/call', { name, arguments: args });
}
/** `structuredContent` of a successful or failed tool call. */
function data(reply: Reply): unknown {
  return at(reply.body, 'result.structuredContent');
}
function isToolError(reply: Reply): boolean {
  return at(reply.body, 'result.isError') === true;
}

function readDb<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(join(DATA_DIR, 'srs.db'), { readonly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
const noteRow = (id: string) =>
  readDb(
    (db) =>
      db
        .prepare('select status, source, deleted_at, version_id, fields from note where id = ?')
        .get(id) as
        | {
            status: string;
            source: string;
            deleted_at: number | null;
            version_id: string;
            fields: string;
          }
        | undefined
  );
const noteCount = () =>
  readDb((db) => (db.prepare('select count(*) c from note').get() as { c: number }).c);
const auditCount = (action: string) =>
  readDb(
    (db) =>
      (db.prepare('select count(*) c from audit_log where action = ?').get(action) as { c: number })
        .c
  );

async function waitForHealth(child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${serverLog.slice(-400)}`);
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not become healthy');
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  await new Promise<void>((done) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
  });
}

const TOOLS = [
  'add_notes',
  'create_deck',
  'delete_notes',
  'get_note',
  'get_note_type',
  'get_stats',
  'list_decks',
  'list_note_types',
  'search_notes',
  'suspend_cards',
  'update_note'
];
const MARK_FRONT = 'MCPCHECK-front';
const MARK_BACK = 'MCPCHECK-back';

async function run(): Promise<void> {
  // 1. 웹 세션
  const login = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { origin: BASE, 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD })
  });
  cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  record(
    login.status === 200 && cookie.length > 0,
    '웹 로그인으로 세션 쿠키 발급',
    `HTTP ${login.status}`
  );

  // 2. 토큰 발급·목록
  const readIssue = await request('/api/v1/mcp-tokens', {
    body: { name: 'check-read', scopes: ['read'] }
  });
  const writeIssue = await request('/api/v1/mcp-tokens', {
    body: { name: 'check-write', scopes: ['read', 'write'] }
  });
  const readToken = String(at(readIssue.body, 'token') ?? '');
  const writeToken = String(at(writeIssue.body, 'token') ?? '');
  const readId = String(at(readIssue.body, 'id') ?? '');
  const writeId = String(at(writeIssue.body, 'id') ?? '');
  record(
    readIssue.status === 201 && writeIssue.status === 201 && !!readToken && !!writeToken,
    '토큰 발급(원문은 발급 응답에만)',
    `HTTP ${readIssue.status}/${writeIssue.status}`
  );
  const tokenList = JSON.stringify((await request('/api/v1/mcp-tokens')).body);
  record(
    !tokenList.includes(readToken) && !tokenList.includes(writeToken) && !/hash/i.test(tokenList),
    '토큰 목록에 원문·해시 없음'
  );

  // 3. 인증 경계
  record((await rpc(undefined, 'tools/list')).status === 401, '토큰 없이 /mcp → 401');
  record(
    (
      await request('/mcp', {
        body: { jsonrpc: '2.0', id: 900, method: 'tools/list' },
        withCookie: true
      })
    ).status === 401,
    '세션 쿠키만으로 /mcp → 401'
  );
  record((await rpc('dims_not_a_token', 'tools/list')).status === 401, '잘못된 토큰 → 401');
  record(
    (await request('/api/v1/mcp-tokens', { bearer: writeToken, withCookie: false })).status === 401,
    'Bearer 토큰만으로 웹 API → 401'
  );

  // 4. 프로토콜
  const init = await rpc(readToken, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'mcp-check', version: '0' }
  });
  record(
    init.status === 200 && at(init.body, 'result.serverInfo.name') === 'dims',
    'initialize',
    `HTTP ${init.status}, protocol ${String(at(init.body, 'result.protocolVersion'))}`
  );
  const listed = await rpc(readToken, 'tools/list');
  const names = ((at(listed.body, 'result.tools') as { name: string }[] | undefined) ?? [])
    .map((tool) => tool.name)
    .sort();
  record(
    JSON.stringify(names) === JSON.stringify(TOOLS),
    'tools/list가 문서의 11개 도구와 일치(ping 없음)',
    names.join(',')
  );

  // 5. 쓰기 도구(write 토큰) — 이후 읽기 검사에 쓸 데이터도 여기서 만든다
  const createdDeck = await callTool(writeToken, 'create_deck', {
    name: 'MCP 점검 덱',
    group_name: 'MCP 점검',
    description: 'mcp-check'
  });
  const deckId = String(at(data(createdDeck), 'id') ?? '');
  record(!!deckId, 'create_deck', JSON.stringify(data(createdDeck)));
  const dup = await callTool(writeToken, 'create_deck', {
    name: 'MCP 점검 덱',
    group_name: 'MCP 점검'
  });
  record(
    isToolError(dup) &&
      at(data(dup), 'error.code') === 'conflict' &&
      at(data(dup), 'error.details.reason') === 'deck_name_conflict',
    'create_deck 이름 충돌 → conflict/deck_name_conflict'
  );

  const added = await callTool(writeToken, 'add_notes', {
    notes: [
      {
        deck_id: deckId,
        notetype: 'basic',
        fields: { front: MARK_FRONT, back: MARK_BACK },
        tags: ['mcp-check']
      },
      {
        deck_id: deckId,
        notetype: 'reversed',
        fields: { front: 'MCPCHECK-r', back: 'MCPCHECK-rb' }
      }
    ]
  });
  const draftIds = ((at(data(added), 'added') as { note_id: string }[] | undefined) ?? []).map(
    (item) => item.note_id
  );
  record(
    draftIds.length === 2 && draftIds.every((id) => noteRow(id)?.status === 'draft'),
    'add_notes 기본값은 draft',
    `${draftIds.length}건`
  );
  record(
    draftIds.every((id) => noteRow(id)?.source === 'mcp'),
    'MCP로 만든 노트의 출처는 mcp'
  );
  const stats = await callTool(writeToken, 'get_stats', {});
  const counts = (
    (at(data(stats), 'decks') as { id: string; counts: Record<string, number> }[] | undefined) ?? []
  ).find((d) => d.id === deckId)?.counts;
  record(
    !!counts && counts.new + counts.learning + counts.review === 0,
    'draft 카드는 학습 큐(덱 카운트)에 없음',
    JSON.stringify(counts)
  );
  const activated = await callTool(writeToken, 'add_notes', {
    notes: [{ deck_id: deckId, notetype: 'basic', fields: { front: 'MCPCHECK-act', back: 'x' } }],
    activate: true
  });
  const activeId = String(at(data(activated), 'added.0.note_id') ?? '');
  record(noteRow(activeId)?.status === 'active', 'add_notes activate:true는 active');

  const beforeInvalid = noteCount();
  const invalid = await callTool(writeToken, 'add_notes', {
    notes: [
      { deck_id: deckId, notetype: 'basic', fields: { front: 'MCPCHECK-valid', back: 'ok' } },
      { deck_id: deckId, notetype: 'basic', fields: { front: '', back: 'no front' } }
    ]
  });
  record(
    isToolError(invalid) &&
      JSON.stringify(data(invalid)).includes('"index":1') &&
      noteCount() === beforeInvalid,
    '입력 오류가 하나라도 있으면 전부 거절하고 아무것도 저장하지 않음',
    `노트 수 ${beforeInvalid}→${noteCount()}`
  );

  const targetId = draftIds[0]!;
  const targetVersion = noteRow(targetId)!.version_id;
  await callTool(writeToken, 'update_note', {
    id: targetId,
    version_id: targetVersion,
    fields: { back: 'MCPCHECK-edited' },
    tags: ['mcp-check', 'edited']
  });
  record(noteRow(targetId)!.fields.includes('MCPCHECK-edited'), 'update_note가 필드를 병합 저장');
  const stale = await callTool(writeToken, 'update_note', {
    id: targetId,
    version_id: 'stale-version',
    fields: { back: 'MCPCHECK-must-not-write' }
  });
  record(
    at(data(stale), 'error.code') === 'conflict' &&
      at(data(stale), 'error.details.reason') === 'schema_changed' &&
      !noteRow(targetId)!.fields.includes('must-not-write'),
    'update_note 버전 불일치 → schema_changed, 쓰지 않음',
    String(at(data(stale), 'error.details.server_version_id'))
  );

  const cardId = readDb(
    (db) => (db.prepare('select id from card where note_id = ?').get(activeId) as { id: string }).id
  );
  const suspend1 = await callTool(writeToken, 'suspend_cards', {
    card_ids: [cardId],
    suspended: true
  });
  const suspend2 = await callTool(writeToken, 'suspend_cards', {
    card_ids: [cardId],
    suspended: true
  });
  record(
    (at(data(suspend1), 'updated') as string[]).length === 1 &&
      (at(data(suspend2), 'unchanged') as string[]).length === 1 &&
      readDb(
        (db) =>
          (db.prepare('select suspended s from card where id = ?').get(cardId) as { s: number }).s
      ) === 1,
    'suspend_cards 보류와 재전송(unchanged)'
  );

  // 6. 읽기 도구(read 토큰)
  const types = data(await callTool(readToken, 'list_note_types', {}));
  record(
    ((at(types, 'note_types') as unknown[]) ?? []).length >= 4,
    'list_note_types(기본 4종 이상)'
  );
  const noteType = data(await callTool(readToken, 'get_note_type', { id: 'basic' }));
  record(at(noteType, 'id') === 'basic' && !!at(noteType, 'definition'), 'get_note_type(basic)');
  const decks = data(await callTool(readToken, 'list_decks', {}));
  record(
    ((at(decks, 'decks') as { id: string }[]) ?? []).some((d) => d.id === deckId),
    'list_decks에 새 덱이 보임'
  );
  const search = data(await callTool(readToken, 'search_notes', { query: 'MCPCHECK', limit: 10 }));
  record(
    ((at(search, 'notes') as unknown[]) ?? []).length >= 3,
    'search_notes(텍스트)',
    `${((at(search, 'notes') as unknown[]) ?? []).length}건`
  );
  const onlyDrafts = data(
    await callTool(readToken, 'search_notes', { status: 'draft', deck_id: deckId })
  );
  record(
    ((at(onlyDrafts, 'notes') as { status: string }[]) ?? []).length === 2 &&
      ((at(onlyDrafts, 'notes') as { status: string }[]) ?? []).every((n) => n.status === 'draft'),
    'search_notes(status=draft, deck_id) 구조화 필터'
  );
  const one = data(await callTool(readToken, 'get_note', { id: activeId }));
  record(((at(one, 'note.cards') as unknown[]) ?? []).length === 1, 'get_note가 카드 상태를 포함');
  record(!!at(data(await callTool(readToken, 'get_stats', {})), 'today'), 'get_stats');

  // 7. read 토큰의 쓰기 시도는 모두 403이고 DB가 변하지 않는다
  const noteTotal = noteCount();
  const denied = await callTool(readToken, 'add_notes', {
    notes: [{ deck_id: deckId, notetype: 'basic', fields: { front: 'MCPCHECK-denied', back: 'x' } }]
  });
  record(
    denied.status === 403 &&
      at(denied.body, 'error.code') === 'forbidden' &&
      at(denied.body, 'error.details.required_scope') === 'write',
    'read 토큰 add_notes → 403 forbidden(required_scope=write)'
  );
  record(
    (await callTool(readToken, 'delete_notes', { note_ids: [activeId] })).status === 403,
    'read 토큰 delete_notes → 403'
  );
  const mixed = await request('/mcp', {
    bearer: readToken,
    withCookie: false,
    body: [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_decks', arguments: {} }
      },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'create_deck', arguments: { name: 'zz-denied' } }
      }
    ]
  });
  record(mixed.status === 403, 'read 토큰의 읽기+쓰기 batch → 403');
  record(
    (await callTool(readToken, 'no_such_tool', {})).status === 403,
    'read 토큰의 알 수 없는 도구 → 403'
  );
  record(
    noteCount() === noteTotal &&
      !readDb((db) => db.prepare("select 1 from deck where name = 'zz-denied'").get()),
    '거절된 호출은 DB를 바꾸지 않음'
  );

  // 8. 삭제 제안 → 사람 확정
  const del = await callTool(writeToken, 'delete_notes', { note_ids: [activeId, 'missing-id'] });
  const afterDelete = noteRow(activeId)!;
  record(
    afterDelete.status === 'pending_delete' && afterDelete.deleted_at === null,
    'delete_notes는 즉시 지우지 않고 pending_delete로만 바꿈',
    JSON.stringify({ missing: at(data(del), 'missing') })
  );
  record(
    /AI 검토/.test(String(at(del.body, 'result.content.0.text') ?? '')),
    '응답 안내문이 AI 검토 탭 확인을 알림'
  );
  const auditBefore = auditCount('mcp_delete_notes');
  const redelete = await callTool(writeToken, 'delete_notes', { note_ids: [activeId] });
  record(
    (at(data(redelete), 'unchanged') as string[]).length === 1 &&
      auditCount('mcp_delete_notes') === auditBefore,
    '같은 delete_notes 재전송은 unchanged이고 감사 중복 없음'
  );
  const confirm = await request(`/api/v1/review/notes/${activeId}/confirm-delete`, { body: {} });
  record(
    confirm.status === 200 &&
      (noteRow(activeId)!.deleted_at ?? 0) > 0 &&
      auditCount('note_delete_confirmed') === 1,
    '웹에서 삭제 확정하면 소프트 삭제되고 note_delete_confirmed(ui) 기록',
    `HTTP ${confirm.status}`
  );

  // 9. 감사
  const audit = await request('/api/v1/audit?limit=100');
  const auditItems = (at(audit.body, 'items') as { action: string; actor: string }[]) ?? [];
  const actions = new Set(auditItems.map((item) => item.action));
  const wanted = [
    'mcp_add_notes',
    'mcp_create_deck',
    'mcp_delete_notes',
    'mcp_suspend_cards',
    'mcp_update_note',
    'token_issue'
  ];
  record(
    wanted.every((action) => actions.has(action)) &&
      auditItems.filter((i) => i.action.startsWith('mcp_')).every((i) => i.actor === 'mcp'),
    '감사 API에 mcp_* 동작(actor=mcp)과 token_issue가 기록됨',
    [...actions].sort().join(',')
  );
  const auditText = JSON.stringify(audit.body);
  record(
    !auditText.includes(MARK_FRONT) &&
      !auditText.includes(MARK_BACK) &&
      !auditText.includes(readToken) &&
      !auditText.includes(writeToken),
    '감사 응답에 카드 내용·토큰 원문 없음'
  );

  // 10. 폐기
  const revoke = await request(`/api/v1/mcp-tokens/${writeId}/revoke`, { body: {} });
  record(
    revoke.status === 200 && (await callTool(writeToken, 'list_decks', {})).status === 401,
    '토큰 폐기 즉시 /mcp 401',
    `revoke HTTP ${revoke.status}`
  );
  await request(`/api/v1/mcp-tokens/${readId}/revoke`, { body: {} });
  record((await callTool(readToken, 'list_decks', {})).status === 401, 'read 토큰도 폐기 후 401');

  // 11. 서버 로그 점검(서버가 내보낸 모든 출력)
  record(
    !serverLog.includes(MARK_FRONT) &&
      !serverLog.includes(MARK_BACK) &&
      !serverLog.includes(readToken) &&
      !serverLog.includes(writeToken) &&
      !serverLog.includes(PASSWORD),
    '서버 로그에 카드 내용·토큰·비밀번호 없음',
    `${serverLog.split('\n').filter(Boolean).length}줄`
  );
}

async function main(): Promise<void> {
  if (!existsSync(resolve(process.cwd(), 'build', 'index.js'))) {
    throw new Error('build/index.js not found. Run `npm run build` first.');
  }
  const passwordHash = await hash(PASSWORD, {
    type: argon2id,
    memoryCost: 4096,
    timeCost: 2,
    parallelism: 1
  });
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      ORIGIN: BASE,
      DATA_DIR,
      ADMIN_PASSWORD_HASH: passwordHash
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout?.on('data', (chunk: Buffer) => (serverLog += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (serverLog += chunk.toString()));
  try {
    await waitForHealth(child);
    await run();
  } finally {
    await stop(child);
    rmSync(DATA_DIR, { recursive: true, force: true });
  }
  const failed = checks.filter((c) => !c.ok);
  process.stdout.write(`\n합계 ${checks.length - failed.length}/${checks.length} 통과\n`);
  if (process.env.MCP_CHECK_REPORT) {
    writeFileSync(process.env.MCP_CHECK_REPORT, JSON.stringify({ checks }, null, 2));
  }
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
  );
  process.exitCode = 1;
});
