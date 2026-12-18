# E. API·MCP·인증

웹 UI, 기기의 동기화, AI 클라이언트가 서버를 쓰는 방식을 정의한다. 모든 경로가 같은 서비스 계층(`server/service`)을 호출하고, 규칙은 서비스 계층에만 둔다.

## 1. 경로 구성

### 쓰기 경로 원칙
학습, 노트 유형과 버전, 노트, 덱, 태그, 설정의 쓰기는 온라인이어도 항상 기기의 로컬 사본과 아웃박스를 거쳐 동기화로 서버에 간다(F 문서). 그래서 웹 UI가 이 데이터를 서버에 직접 쓰는 REST 엔드포인트는 없다. 서버에 직접 쓰는 것은 아래 두 가지뿐이다.
- 온라인 전용 기능: 로그인 화면(`P01`)은 클라이언트 페이지가 전용 JSON API(`POST /api/v1/auth/login`)를 호출하고, 임포트 화면(`P06`)도 4단계 상태를 한 페이지에서 다루므로 클라이언트 페이지가 아래 임포트 API를 `fetch`로 호출한다(`(online)` 레이아웃의 load는 로그인 검사만). `(local)` 설정 화면(`P07`) 내부의 온라인 섹션(다른 기기 조회·폐기, MCP 토큰 발급·폐기, 감사 로그, 백업·용량 상태)은 전용 JSON API를 호출한다. 데이터 변경 결과는 다음 풀에서 각 기기에 전달된다.
- MCP: 서버에서 서비스 계층을 바로 호출한다. 결과는 다음 풀에서 각 기기에 전달된다.
- AI 검토: P04 AI 검토 탭의 초안 승인·거부와 삭제 확정·취소는 전용 JSON API(`POST /api/v1/review/notes/:id/...`)를 호출한다. 서비스 계층이 노트 상태나 소프트 삭제를 바꾸고 `server_seq`를 올리므로 결과는 다음 풀에서 각 기기에 전달된다. 로컬 아웃박스의 동기화 경로로 같은 변경을 보내도 결과는 같다.

| 경로 | 사용자 | 인증 |
|---|---|---|
| 페이지, load 함수, 온라인 JSON API(로그인·임포트·기기) | 웹 UI (온라인 전용 화면 로드·호출) | 세션 쿠키 |
| `POST /api/v1/auth/logout` | 웹 로그아웃 (세션 삭제. H 문서 P07 로그아웃 시 온라인이면 호출) | 세션 쿠키 |
| `/api/v1/sync/push`, `/api/v1/sync/pull` | 모든 기기의 동기화 (F 문서 4절) | 세션 쿠키 |
| `POST /api/v1/media`, `GET /media/:sha256` | 미디어 단일 파일 업로드, 다운로드(불변, 긴 캐시). 다중 첨부 시 클라이언트가 파일 1개씩 순차 호출 | 세션 쿠키 |
| `POST /api/v1/imports`, `POST /api/v1/imports/:id/preview`, `POST /api/v1/imports/:id/run`, `GET /api/v1/imports/:id/errors.csv` | CSV/TSV 임포트 파일 업로드·미리보기 재계산·실행·오류 행 CSV 다운로드 (D 문서 5절, 형식은 이 문서 2절) | 세션 쿠키 |
| `GET /api/v1/devices`, `POST /api/v1/devices/:id/revoke` | 다른 기기 목록 조회 및 폐기 (H 문서 P07 기기 섹션, 온라인 시 호출) | 세션 쿠키 |
| `POST /api/v1/review/notes/:id/approve`, `POST /api/v1/review/notes/:id/reject`, `POST /api/v1/review/notes/:id/confirm-delete`, `POST /api/v1/review/notes/:id/cancel-delete` | AI 검토: 초안 승인·거부, 삭제 확정·취소 (H 문서 P04 AI 검토 탭, 형식은 이 문서 2절) | 세션 쿠키 |
| `GET/POST /api/v1/mcp-tokens`, `POST /api/v1/mcp-tokens/:id/revoke` | MCP 토큰 목록 조회·발급·폐기 (H 문서 P07 토큰 섹션, 온라인 시 호출) | 세션 쿠키 |
| `GET /api/v1/audit` | 감사 로그(`audit_log`) 조회 (H 문서 P07 토큰 섹션, 온라인 시 호출) | 세션 쿠키 |
| `GET /api/v1/ops/status` | 마지막 백업 시각·크기 및 DB·미디어·백업 디스크 용량 조회 (H 문서 P07 백업 섹션, 온라인 시 호출, 형식은 이 문서 2절) | 세션 쿠키 |
| `GET /api/v1/export` | 전체 JSON 내보내기 스트리밍 (백업 겸 이전용, 형식은 이 문서 2절) | 세션 쿠키 |
| `/mcp` | Claude 등 MCP 클라이언트 | Bearer 토큰 (OAuth 2.1은 후순위) |
| `/healthz` | Docker 헬스체크 | 없음 (DB 연결 여부만 반환) |

- `ops/status`와 `export`는 세션 쿠키 전용이며 기기 폐기 상태면 다른 웹 API와 같이 `403 forbidden`, 세션 없으면 `401 unauthorized`다. 응답에 파일 경로·비밀값을 넣지 않는다.

## 2. HTTP 엔드포인트 공통 규칙

- JSON 요청·응답. 응답은 `Response.json()`으로 만든다(SvelteKit 3에서 `json()` 헬퍼는 폐기 예정). 시각은 UTC 밀리초 정수, 일반 ID는 UUID 문자열이며 기본 유형·기본 버전·미디어 등은 B 문서의 예약 키를 허용한다.
- 입력은 `zod` 스키마로 검증하고, 같은 스키마를 MCP 도구 입력과 동기화 op 검증에도 쓴다.
- 오류 형식: `{ "error": { "code": "not_found", "message": "…", "details": {…} } }`.
- 오류 응답은 공통 헬퍼(`fail`·`toErrorResponse`)에서 `Cache-Control: no-store`를 붙인다. 특히 `410 gone` 같은 오류를 브라우저가 캐시해 서버 수정 뒤에도 같은 오류가 반복되지 않게 한다.
- 비밀값(세션 쿠키, MCP 토큰 원문 등)을 담은 성공 응답도 `Cache-Control: no-store`를 붙인다. `POST /api/v1/auth/login` 성공 응답과 `POST /api/v1/mcp-tokens`의 `201` 발급 응답이 해당한다.
- 요청 본문 한도: 임포트 10MB, 미디어 20MB, adapter-node `BODY_SIZE_LIMIT` 25MB를 넘으면 연결을 끊지 않고 `413 payload_too_large` JSON 오류로 답한다. 업로드 라우트(임포트·미디어)는 `Content-Length`가 라우트 한도를 넘으면 본문을 읽기 전에 `413`을 반환하고, 스트리밍 중 한도를 넘으면 남은 본문을 메모리에 쌓지 않고 폐기·드레인한다. JSON 라우트의 `request.json()`이 adapter의 `413` 오류를 내면 `invalid_input`(400)이 아니라 `payload_too_large`(413)로 변환한다. 본문 한도 오류도 공통 오류 형식과 `Cache-Control: no-store`를 따른다.
- 재전송 중복은 엔드포인트별로 막는다: 동기화는 `(device_id, device_seq)`, 미디어는 `sha256`, 임포트는 작업 상태(완료된 작업은 다시 실행하지 않음). 별도의 멱등성 키 표는 두지 않는다.

### 임포트 API (P06, `docs/D` 5절)
세션 쿠키 전용. 모든 응답은 JSON(오류 CSV 제외), 오류 형식은 위 공통 규칙. 한도: 파일 10MB·5만 행(초과 `413 payload_too_large`), UTF-8이 아니면 `422 invalid_input`(`details.reason = "encoding"`).

공통 `ImportOptions`(요청 JSON):
`{ delimiter: "auto"|"tab"|"comma"|"semicolon"|"pipe", has_header: boolean, notetype_id: string, version_id: string, deck_id: string, tags: string[], mapping: ColumnMap[], duplicate: "skip"|"add" }`
`ColumnMap = { kind: "field", field_id: string } | { kind: "tags" } | { kind: "ignore" }`. `mapping`은 열 번호 순서이며 길이는 열 수와 같다. `tags` 열은 공백 또는 쉼표로 나눈다.

| 요청 | 설명 |
|---|---|
| `POST /api/v1/imports?filename=<이름>&delimiter=<auto 기본>&has_header=<1 기본>` + 본문 파일 바이트(raw, 한 요청 한 파일) | 파싱해 `import_job(status=previewed)`와 원본 `/data/imports/<id>.csv` 저장. `201 { id, filename, delimiter(감지·적용 결과), has_header, row_count, columns: [{ index, header: string \| null }], sample_rows: string[][](처음 20행, 헤더 제외), notetype_id: "basic", version_id(basic의 현재 버전), suggested_mapping: ColumnMap[](헤더 자동 매핑) }` |
| `POST /api/v1/imports/:id/preview` + `ImportOptions` | 옵션 저장 후 미리보기 재계산. `200 { id, delimiter(적용 결과), has_header, row_count, columns: [{ index, header }], sample_rows: string[][](옵션의 구분자·헤더로 다시 계산한 처음 20행), version_id, rows: PreviewRow[](처음 20행), totals: { notes_to_add, cards_to_create, skipped, errors, warnings } }`. `PreviewRow = { row_number, fields: { [field_id]: string }, tags: string[], action: "add"\|"skip"\|"error", cards: number, warnings: string[], errors: [{ field_id: string \| null, reason: string }] }`. 선택한 `version_id`가 현재 버전이 아니면 `409 conflict`(`details.current_version_id`), 매핑 검증 실패(필수 필드 누락·같은 필드 두 번 연결·없는 필드)는 `422 invalid_input` |
| `POST /api/v1/imports/:id/run` + `ImportOptions` | 한 트랜잭션으로 노트·카드·태그·`note_fts` 생성. `200 { id, status: "done", summary: { notes_added, cards_created, skipped, errors }, error_count }`. 이미 `done`이면 이전 결과를 그대로 `200`으로 돌려준다(재실행 안 함). 버전 불일치 `409`, 없는 작업 `404` |
| `GET /api/v1/imports/:id/errors.csv` | `text/csv; charset=utf-8`, 첫 행 `row_number,reason,<원본 열 순서>`. 오류 행이 없거나 아직 `done`이 아니면 `404` |

- **보안·한도**: 5만 행·열 500개 한도는 파싱 중에 확인해 초과 즉시 `413`(`details.reason`은 `rows`/`columns`)으로 끝낸다(전체를 메모리에 올린 뒤 세지 않는다). 파일 끝의 빈 줄은 행으로 세지 않는다. `filename`은 255자 이하이고 제어문자(NUL 포함)가 없어야 하며 아니면 `422 invalid_input`이다(저장 경로에는 쓰지 않고 `import_job.filename`에만 기록). 오류 CSV는 CSV 인젝션을 막기 위해 `=`, `+`, `-`, `@`, 탭, 캐리지 리턴으로 시작하는 셀(헤더 포함)의 앞에 `'`를 붙이고 `Content-Disposition: attachment`로 내려준다. 단, 부호가 붙은 순수 숫자(`-5`, `+3`, `-1.5`)는 수식이 아니므로 그대로 둔다(고쳐서 다시 임포트할 때 값이 훼손되지 않게). `status = done`인 작업에 `preview`를 부르면 옵션을 바꾸지 않고 `409 conflict`(`details.reason = "already_done"`)로 답한다(오류 CSV는 실행 때 저장한 옵션 기준).
- 구분자·헤더 여부를 바꿔도 새 작업을 만들지 않고 같은 `id`로 `preview`를 다시 부른다(저장된 원본을 새 옵션으로 재파싱). 열 수가 바뀌면 `mapping` 길이가 맞지 않아 `422`이므로 클라이언트는 매핑을 다시 만든다.
- `has_header`는 `1`·`0`(또는 `true`·`false`)이다. 행 수 한도는 헤더를 뺀 데이터 행 기준이다. 헤더가 없는 파일의 열 이름은 `column_1`…로 둔다. 오류 CSV의 `reason`은 `<field_id>:<사유>`를 `;`로 이어 쓴다.
- 임포트로 만든 노트는 `source = 'import'`, `source_ref = <import_job.id>`, `status = 'active'`다. 사용하는 유형·버전·덱은 서버에 동기화된 것만 허용한다(F 문서 4절 유형 버전).
- 중복(`duplicate = "skip"`)은 같은 노트 유형 안의 `checksum`(`sort_text` 정규화 해시)이 기존 활성 노트 **또는 같은 파일의 앞선 행**과 같을 때다.
- 열이 모자란 행은 빈 필드로, 남는 열은 버리고 `warnings`에 남긴다. 필수 필드가 비면 `action = "error"`로 모으고 나머지는 계속한다.

### AI 검토 API (P04, `docs/H` P04)
세션 쿠키 전용. 요청 본문은 없다. 노트가 없거나 소프트 삭제됐으면 `404 not_found`, 현재 상태가 동작과 맞지 않으면 `409 conflict`(`details.reason`은 `"not_draft"` 또는 `"not_pending_delete"`).

| 요청 | 동작 | 성공 응답 |
|---|---|---|
| `POST /api/v1/review/notes/:id/approve` | `draft` → `active` | `200 { id, status: "active", deleted_at: null }` |
| `POST /api/v1/review/notes/:id/reject` | `draft` 거부: 노트·카드·태그 소프트 삭제 | `200 { id, status: "draft", deleted_at: <ms> }` |
| `POST /api/v1/review/notes/:id/confirm-delete` | `pending_delete` 삭제 확정: 노트·카드·태그 소프트 삭제 + `audit_log(note_delete_confirmed, actor="ui")` | `200 { id, status: "pending_delete", deleted_at: <ms> }` |
| `POST /api/v1/review/notes/:id/cancel-delete` | `pending_delete` → `active` | `200 { id, status: "active", deleted_at: null }` |

상태 변경은 `note.updated_at`과 `note.server_seq`를 갱신하고, 삭제 확정·거부는 `deleted_at`과 연쇄 소프트 삭제 행의 `updated_at`·`server_seq`도 함께 갱신한다.

### MCP 토큰·감사 API (P07, `docs/H` P07)
세션 쿠키 전용. 토큰 해시(`token_hash`)는 응답에 넣지 않는다.

| 요청 | 설명 |
|---|---|
| `GET /api/v1/mcp-tokens` | `200 { tokens: TokenSummary[] }`. 최신 생성 순(`created_at` 내림차순, 같으면 `id` 내림차순). `TokenSummary = { id, name, scopes, created_at, expires_at, last_used_at, revoked_at }` |
| `POST /api/v1/mcp-tokens` + `{ name: string, scopes: ("read"\|"write")[], expires_at?: number \| null }` | 이름은 앞뒤 공백을 제거해 1~100자, `scopes`는 1개 이상의 중복 없는 허용 범위, `expires_at`은 있으면 현재 시각보다 미래의 UTC 밀리초. `201 { token, id, name, scopes, created_at, expires_at, last_used_at, revoked_at }`로 원문 `token`을 이 응답에서만 보여 준다. 실패는 `400 invalid_input` |
| `POST /api/v1/mcp-tokens/:id/revoke` | 폐기 즉시 무효. `200 { id, revoked_at }`, 이미 폐기됐으면 저장된 `revoked_at`을 그대로 돌려주고 감사를 다시 남기지 않는다. 없으면 `404 not_found` |
| `GET /api/v1/audit?limit=<1..100>&cursor=<문자열>&actor=<ui\|mcp\|sync>&action=<문자열>&token_id=<문자열>&from=<ms>&to=<ms>` | `200 { items: AuditItem[], next_cursor: string \| null }`. 최신순(`created_at` 내림차순 같은 시각은 `id` 내림차순). `limit` 기본 50, 최대 100. `cursor`는 앞 응답의 `next_cursor`를 그대로 넘긴다. `from`·`to`는 `created_at` 포함 범위다. `AuditItem = { id, created_at, actor, token_id, action, target_ids, summary }` |

### 운영 상태·내보내기 API (M6)
세션 쿠키 전용, 요청 본문·쿼리 없음. 오류 형식은 2절 공통 규칙.

`GET /api/v1/ops/status` → `200`:
```json
{
  "last_backup_at": null,
  "last_backup_size_bytes": null,
  "last_backup_attempt_at": null,
  "last_backup_error_at": null,
  "last_purge_at": null,
  "last_purge_error_at": null,
  "usage_bytes": { "db": 0, "media": 0, "backups": 0 }
}
```
- `last_backup_at`·`last_backup_size_bytes`: 일간 백업 `srs-YYYYMMDD.db` 중 mtime이 가장 늦은 파일의 mtime(UTC ms)과 바이트 크기. 없으면 둘 다 `null`. `pre-migrate-*.db`는 제외.
- `last_backup_attempt_at`: 이 프로세스에서 백업 작업을 마지막으로 실행한 시각. 같은 날짜 파일이 있어 건너뛴 실행도 포함한다. `last_backup_error_at`: 마지막 백업 작업이 실패한 시각, 성공하면 `null`. `last_purge_at`: 마지막 정리 작업이 성공한 시각, `last_purge_error_at`: 마지막 정리 작업이 실패한 시각(성공하면 `null`). 프로세스를 재시작하면 이 네 값은 `null`로 시작한다.
- `usage_bytes`: `db`는 `srs.db`·`srs.db-wal`·`srs.db-shm`, `media`는 `/data/media` 아래 파일, `backups`는 `/data/backups` 아래 파일(마이그레이션 전 백업 포함)의 크기 합계(바이트). 파일 경로·이름은 응답에 넣지 않는다.

`GET /api/v1/export` → `200`, `Content-Type: application/json; charset=utf-8`, `Content-Disposition: attachment; filename="dims-export.json"`, `Cache-Control: no-store`. 응답 본문은 메모리에 전부 올리지 않고 표별 행을 청크로 흘려 보내는 UTF-8 JSON이다.
```json
{
  "format": "dims-export",
  "format_version": 1,
  "exported_at": 0,
  "data": {
    "settings": [],
    "deck": [],
    "note_type": [],
    "note_type_version": [],
    "note": [],
    "card": [],
    "note_tag": [],
    "review_log": [],
    "review_undo": [],
    "media": []
  }
}
```
- `format`은 `"dims-export"`, `format_version`은 현재 `1`, `exported_at`은 UTC ms다. 호환되지 않는 형식 변경 시 `format_version`을 올린다.
- 각 표 배열의 행은 B 문서 3절의 열 이름을 `snake_case`로 그대로 쓴다(동기화 와이어와 같은 이름). JSON 열(`definition`, `fields`, `weights`, `buried_card_ids`)은 문자열이 아니라 JSON 값으로 넣고, 불리언 열(`mcp_notes_as_draft`, `enable_fuzz`, `bury_siblings`, `suspended`)은 `true`/`false`로 넣는다. 소프트 삭제 행도 `deleted_at`과 함께 포함한다.
- 포함 표: `settings`, `deck`, `note_type`, `note_type_version`, `note`, `card`, `note_tag`, `review_log`, `review_undo`, `media`(메타데이터 행만, 파일 바이트는 제외). 이 내보내기만으로 노트·카드·덱·태그·노트 유형·복습 기록·설정을 읽을 수 있으며 미디어 파일은 `/data/media`를 따로 복사한다.
- 제외: 비밀번호 해시(환경 변수), `session`, `api_token`(토큰 해시 포함), `device`(기기 인증 정보), `schema_rejection`, `import_job`, `audit_log`, 서버 전용 `server_sync_state`·`note_fts`. 토큰·세션 해시와 기기 정보는 어떤 행에도 포함되지 않는다.
- 행 순서는 표별 저장 순서로 고정하지 않는다. 하나의 읽기 트랜잭션 스냅샷에서 읽는다.

### 검색 (텍스트 + 구조화 필터)
커스텀 검색 문법 파서(`deck:`, `prop:` 등)는 두지 않고, **자유 텍스트(`query`) + 구조화 필터** 조합으로 단순화한다.
- 필터 파라미터: `deck_id`, `group_name`, `tag`, `notetype`(기본 또는 사용자 정의 유형 ID), `status`(`active` | `draft` | `pending_delete`), `state`(`new` | `learning` | `review` | `relearning`), `suspended`(bool), `leech`(bool).
- 자유 텍스트(`query`):
  - 브라우저(`/notes`): 로컬 IndexedDB 사본에서 마크다운 구문을 제거한 필드 텍스트의 대소문자 무시 부분 일치.
  - 서버(MCP `search_notes`): 마크다운을 제거한 필드 텍스트를 SQLite FTS5 `trigram` 토크나이저 표(B 문서 `note_fts`)에 넣고 `LIKE '%검색어%'`로 찾는다. 한국어·일본어처럼 띄어쓰기로 단어를 나누기 어려운 언어에서도 부분 검색이 가능하며, 3글자 미만 검색어는 SQLite가 자동으로 표 전체 검색으로 처리한다([SQLite FTS5 문서](https://www.sqlite.org/fts5.html)).
  - `ESCAPE`를 쓰면 색인을 쓰지 못하므로, 검색어에 `%`나 `_`가 있을 때만 `ESCAPE`를 붙인다.
  - 브라우저와 서버가 같은 입력에서 같은 노트를 찾도록 공통 테스트로 맞춘다.

## 3. MCP 서버

### 구성
- `mcp-handler`의 `createMcpHandler`로 SvelteKit 서버 라우트 `src/routes/mcp/+server.ts`에 붙이고 GET·POST를 내보낸다([mcp-handler](https://github.com/vercel-labs/mcp-handler)).
- `withMcpAuth`로 Bearer 토큰을 검증한다.
- 전송은 Streamable HTTP. SDK는 `@modelcontextprotocol/server` v2이며 2026-07-28 사양을 구현한다([MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)).
- 도구 핸들러는 입력 검증 후 서비스 계층을 호출하는 얇은 계층으로 둔다.

### 도구 목록
| 도구 | 동작 | 위험도 |
|---|---|---|
| `list_note_types` | 사용 가능한 유형 ID·이름·현재 버전 목록 | 읽기 |
| `get_note_type` | 유형 ID 및 선택 버전 ID로 필드 ID·이름·형식·필수 여부, 정렬 필드, 템플릿(HTML 방식이면 코드와 유형 CSS 포함) 조회 | 읽기 |
| `list_decks` | 그룹·덱 목록과 카드 수 | 읽기 |
| `search_notes` | 구조화 필터 + 텍스트로 노트 조회 (최대 100건) | 읽기 |
| `get_note` | 노트 상세와 카드 상태 | 읽기 |
| `get_stats` | 오늘 요약, 덱/그룹별 수, 최근 30일 실제 기억률, 거머리 목록 | 읽기 |
| `add_notes` | 유형별 노트 여러 개 추가 (최대 100개/호출). 기본 `status=draft` | 쓰기 |
| `update_note` | 필드·태그 수정 | 쓰기 |
| `create_deck` | 덱 생성 (`name`, 선택 `group_name`, `description`) | 쓰기 |
| `delete_notes` | 대상 노트를 `status=pending_delete`로 전환 (사람 최종 확인 대기) | 삭제 제안 |
| `suspend_cards` | 카드 보류·해제 | 쓰기 |

사용자 유형은 `list_note_types → get_note_type → add_notes` 순으로 사용한다. 각 노트는 `deck_id`, `notetype`, `version_id`, `fields`(필드 ID → 값)를 보낸다. 기본 4종은 기존 키와 버전 생략을 허용한다. `get_note`는 버전과 필드 ID, 카드의 템플릿 ID를 반환한다. `update_note`는 해당 노트의 버전으로 변경 필드만 병합해 전체를 검증한다. 유형 변경·버전 전환·정의 편집은 MCP에 노출하지 않는다.

추가 시 서버의 현재 버전, 수정 시 저장된 노트 버전과 일치하지 않으면 쓰기 전에 `schema_changed`와 다시 조회할 버전 ID를 반환한다. 알 수 없는 필드, 잘못된 미디어, 필수 값 누락, 생성 카드 0장은 입력 인덱스와 필드별 사유를 반환한다. 한 호출의 입력을 전부 검증한 뒤 저장한다. 기본 초안 정책은 동일하다.

평가(학습 기록) 도구는 두지 않는다. AI가 대신 평가하면 기억 데이터가 오염된다.

### AI 검토 흐름 (`draft` · `pending_delete`)
AI의 추가와 삭제 모두 사람이 웹 UI의 **AI 검토 탭**(`/notes?tab=review`)에서 최종 확인하는 구조를 쓴다.
1. **추가(`draft`)**: AI가 `add_notes`로 노트를 만들면 `settings.mcp_notes_as_draft` 기본값에 따라 `status = 'draft'`로 저장된다. 학습 큐에서 제외되며, 사람이 웹 UI에서 승인(`active`)하거나 거부(삭제)한다. 사용자가 명시적으로 요청한 경우에만 `add_notes`의 `activate: true`로 바로 활성화할 수 있다.
2. **삭제(`pending_delete`)**: AI가 `delete_notes`를 호출하면 노트를 즉시 지우지 않고 `status = 'pending_delete'`로 바꾼다. 학습 큐에서 즉시 제외되며, 응답에는 "웹 UI의 AI 검토 탭에서 최종 확인 후 삭제됩니다"라는 안내와 대상 요약을 돌려준다. 사람이 웹 UI에서 "삭제 확정"을 누르면 소프트 삭제(`deleted_at`)되고, "취소"를 누르면 `active`로 돌아간다.
- 별도의 서버 메모리 `confirm_token`이나 휴지통 화면은 두지 않는다.

### 도구 입출력과 오류
- 모든 도구는 성공 시 `content: [{ type: "text", text: <요약> }]`와 `structuredContent`(JSON)을 함께 준다. 실패한 도구 호출은 `isError: true`와 `structuredContent: { error: { code, message, details? } }`를 돌려준다. `code`는 2절 오류 코드 또는 `conflict`(예: `details.reason = "schema_changed"`)다.
- 토큰 `scopes`에 `write`가 있으면 쓰기 도구를 호출할 수 있고, 읽기 도구는 `read` 또는 `write`로 호출할 수 있다. `read` 토큰의 쓰기 도구 호출은 `/mcp`가 HTTP `403`과 `{ error: { code: "forbidden", message, details: { tool, required_scope: "write" } } }`로 거절한다. JSON-RPC batch 요청은 본문의 모든 `tools/call`을 각각 검사하고, 도구 목록에 없는 알 수 없는 이름은 `write` 범위가 있어야 통과한다.
- 도구 입력은 `shared/schema/mcp.ts`의 zod 스키마로 검증한다. 목록·검색 도구의 `limit`은 기본 20·최대 100이고, `cursor`는 마지막으로 돌려준 행의 ID(String)다. 결과는 ID 오름차순이며 다음 페이지가 있으면 `structuredContent.next_cursor`에 마지막 ID를 준다.
- `list_note_types` 입력 `{}` → `{ note_types: [{ id, name, current_version_id, archived_at }], next_cursor }`. 보관(`archived_at` 존재)되지 않은 유형만 돌려준다.
- `get_note_type` 입력 `{ id, version_id? }` → `{ id, name, current_version_id, version_id, definition }`. `version_id`를 생략하면 현재 버전을 쓰고, 그 버전의 필드(`id`, `name`, `kind`, `required`), 정렬 필드, 템플릿(HTML 방식이면 `front_html`·`back_html`와 유형 `css` 포함)을 정의 그대로 돌려준다. 없으면 `not_found`.
- `list_decks` 입력 `{ limit?, cursor? }` → `{ decks: [{ id, group_name, name, description, counts: { new, learning, review } }], groups: [{ name, counts: { new, learning, review } }], next_cursor }`. 카드 수는 `core/queue`의 오늘 기준(그룹은 전역 한도 반영)이다.
- `search_notes` 입력 `{ query?, deck_id?, group_name?, tag?, notetype?, status?, state?, suspended?, leech?, limit?, cursor? }` → `{ notes: NoteSummary[], next_cursor }`. `NoteSummary = { id, deck_id, group_name, notetype, version_id, fields, sort_text, status, source, tags, created_at, updated_at }`. `status`를 생략하면 삭제되지 않은 모든 상태를 찾는다. `query`는 2절 검색 규칙(서버 `note_fts` `LIKE`)을 따르고, `state`·`suspended`·`leech`는 그 노트의 삭제되지 않은 카드 중 하나가 조건을 만족하면 포함한다. `leech: false`는 `leech` 태그가 없고 삭제되지 않은 카드 중 `lapses`가 임계값 이상인 카드도 없는 노트를 찾는다.
- `get_note` 입력 `{ id }` → `{ note: NoteSummary & { source_ref, deleted_at, cards: CardSummary[] } }`. `CardSummary = { id, note_id, template_id, card_ord, deck_id, state, due_at, stability, stability_fast, difficulty, step, reps, lapses, last_review_at, suspended, buried_until, model_version, created_at, updated_at }`. 없거나 삭제됐으면 `not_found`.
- `get_stats` 입력 `{}` → `{ today: { reviewed, study_ms }, retention_30d: number | null, decks: [{ id, group_name, name, counts: { new, learning, review } }], groups: [{ name, counts: { new, learning, review } }], leeches: [{ note_id, deck_id, notetype, sort_text }] }`. `today`는 하루 시작 경계와 되돌린 복습 제외 규칙(C 10절)을 따르고, `retention_30d`는 지난 30일 `state_before = Review` 평가 중 `rating != 1` 비율(없으면 `null`), `leeches`는 `leech` 태그가 있거나 카드 `lapses`가 임계값 이상인 노트다. 오늘과 30일 집계는 모두 하루 경계 `[오늘 시작, 다음 날 시작)` 안의 로그만 포함한다.
- `add_notes` 입력 `{ notes: [{ deck_id, notetype, version_id?, fields, tags? }], activate?: boolean }` (최대 100개). 기본 4종은 `version_id`를 생략할 수 있고 서버의 현재 버전을 쓴다. `activate: true`이거나 `settings.mcp_notes_as_draft = 0`이면 `active`, 아니면 `draft`로 저장한다(`source = "mcp"`). 서버의 현재 버전과 다르면 `schema_changed`와 `current_version_id`, 알 수 없는 필드·잘못된 미디어(존재하지 않거나 형식이 틀린 `/media/<sha256>`·`[sound:<sha256>]`)·필수 값 누락·생성 카드 0장은 입력 `index`와 필드별 사유를 돌려준다. 하나라도 오류가 있으면 아무것도 저장하지 않고 `isError: true`, `structuredContent: { added: [], errors: [{ index, code, message, details }] }`를 돌려준다. 성공은 `{ added: [{ index, note_id, card_ids }], status: "draft" | "active", errors: [] }`다.
- `update_note` 입력 `{ id, version_id?, fields?, tags? }` (`fields`·`tags` 중 하나 이상). `version_id`를 보내면 저장된 노트 버전과 일치해야 하고, 다르면 쓰지 않고 `conflict` + `details: { reason: "schema_changed", note_id, server_version_id }`를 돌려준다. 필드는 해당 노트 버전의 기존 값에 병합해 전체를 검증한다. `pending_delete` 노트는 `conflict`(`details.reason = "pending_delete"`), 없거나 삭제된 노트는 `not_found`다. 성공은 `{ note_id, status: "updated", card_ids }`다.
- `create_deck` 입력 `{ name, group_name?, description? }` → `{ id, group_name, name, description }`. 같은 그룹 이름 충돌은 `conflict`(`details.reason = "deck_name_conflict"`).
- `delete_notes` 입력 `{ note_ids: string[] }` (최대 100개) → `{ updated, unchanged, missing }`. 대상은 즉시 지우지 않고 `status = "pending_delete"`로 바꾼다. 이미 `pending_delete`인 노트는 `unchanged`에 넣어 재전송해도 같은 결과를 준다. 같은 id가 여러 번 들어오면 한 번만 처리해 결과 배열에도 한 번만 넣는다. 요약에는 "웹 UI의 AI 검토 탭에서 최종 확인 후 삭제됩니다" 안내를 넣는다.
- `suspend_cards` 입력 `{ card_ids: string[], suspended: boolean }` (최대 100개) → `{ updated, unchanged, missing }`. 카드 보류 상태만 바꾼다. 같은 id가 여러 번 들어오면 한 번만 처리해 결과 배열에도 한 번만 넣는다.
- MCP 쓰기·삭제 제안 도구(`add_notes`, `update_note`, `create_deck`, `delete_notes`, `suspend_cards`)는 성공 시 같은 트랜잭션에서 `audit_log`에 기록한다(5절). 카드 내용·토큰 원문은 요약에 넣지 않는다.
- `ping`은 M0 연결 확인용이었고 M5에서 제거한다.

## 4. 인증

### 웹 로그인
- 단일 사용자. 비밀번호 해시는 `ADMIN_PASSWORD_HASH` 환경 변수로만 넣는다. 웹에서 최초 비밀번호를 등록하는 화면은 만들지 않는다(공개 직후 남이 먼저 등록할 위험).
- 비밀번호는 argon2id로 해시한다. `ADMIN_PASSWORD_HASH`는 `$argon2id$`로 시작하는 argon2id PHC 문자열이어야 하며, 형식이 다르면 비밀번호를 검증하지 않고 `500 internal` `Login is unavailable`로 거부한다. 거부할 때 해시 본문은 응답·로그에 남기지 않는다.
- 세션: 무작위 256비트 토큰, DB `session` 표에는 SHA-256 해시만 저장. 쿠키는 `HttpOnly; Secure; SameSite=Lax`, 30일 슬라이딩 만료.
- 로그인 실패 5회/15분이면 15분 동안 새 로그인을 막는다. 터널 뒤에서는 접속 IP를 구분하지 않으므로(`ADDRESS_HEADER` 미사용) 전역 잠금이다. 이미 로그인한 기기의 세션(30일 슬라이딩)은 영향을 받지 않는다. 잠금 상태는 프로세스 메모리에 두고 앱을 재시작하면 초기화한다(단일 프로세스, G 문서 2절). 남이 일부러 잠그는 일이 실제로 생기면 그때 `ADDRESS_HEADER=CF-Connecting-IP`로 IP별 잠금으로 바꾼다.
- 로그인 실패 응답: 비밀번호가 틀리면 `401`과 함께 `error.details.remaining_attempts`(이 실패 뒤 잠금까지 남은 횟수, 0 이상 정수)를 준다. 잠금 중이면 `429`와 `error.details.retry_after_ms`(기존). 화면(P01)은 서버의 영문 `message`를 그대로 보이지 않고 한국어 문구로 바꾼다(H 문서 P01).
- 기기: 로그인에 성공하면 서버가 `device` 행을 만들고 `device_id`를 응답으로 돌려준다. 기기는 이 값을 `sync_state.device_id`에 저장한다(B 문서 6절). 세션이 만료돼 같은 기기에서 다시 로그인할 때는 저장된 `device_id`를 함께 보내고, 서버는 그 기기가 있고 폐기되지 않았으면 새 세션을 그 기기에 연결한다. 폐기된 기기면 새 기기를 만든다. 저장된 기기 ID가 없는 첫 로그인에서는 요청 본문에 `device_id` 필드를 넣지 않는다(`null`도 보내지 않는다). 기기는 응답의 `device_id`가 저장된 값과 다르면 남은 아웃박스를 바로 보내지 않고 사용자에게 처리를 묻는다(F 문서 6절).
- 기기 폐기: 폐기해도 그 기기의 세션은 지우지 않는다. 폐기된 기기의 세션으로 온 요청은 `403`으로 거부해, 기기가 로그인 만료(`401`)와 구분해 안내하게 한다. 그 세션은 만료 뒤 정리 작업이 지운다. 요청한 세션의 기기 자신을 폐기하는 요청은 `409`로 거부한다(실수로 스스로 잠기는 것을 막는다. 다른 기기에서 폐기).
- SvelteKit 3의 CSRF 검사는 항상 켜져 있으므로 `ORIGIN` 환경 변수(또는 우선 적용되는 `paths.origin`)를 실제 공개 주소로 맞춘다([adapter-node 문서](https://svelte.dev/docs/kit/adapter-node.md), [SvelteKit 3 이전 가이드](https://svelte.dev/docs/kit/migrating-to-sveltekit-3.md)).

### MCP용 Bearer 토큰
- 설정 화면(`/settings`)의 MCP 토큰 섹션에서 발급한다(2절 `mcp-tokens` API). 원문은 발급 시 한 번만 보여 주고 DB에는 SHA-256 해시만 저장한다(`api_token` 표).
- 토큰마다 이름, 범위(`read` / `write`의 배열, `write`는 읽기도 허용), 만료일(선택), 마지막 사용 시각을 둔다. 마지막 사용 시각은 성공한 인증에서 분 단위로 묶어 갱신한다. 폐기·만료된 토큰은 즉시 `401`이다. 웹 세션과 MCP 토큰은 서로의 경로에 쓸 수 없다.
- Claude 웹·앱의 커스텀 커넥터는 Anthropic 클라우드에서 접속하므로 서버가 인터넷에 공개되어 있어야 하고, 정적 헤더(`Authorization: Bearer`) 인증을 지원한다([Claude 커스텀 커넥터 안내](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [Claude 커넥터 인증 문서](https://claude.com/docs/connectors/building/authentication)).
- Claude Code는 `claude mcp add --transport http … --header "Authorization: Bearer …"`로 붙인다([Claude Code MCP 문서](https://code.claude.com/docs/en/mcp)).
- ChatGPT 연동을 위한 OAuth 2.1(동적 클라이언트 등록, PKCE, 동의 화면)은 후순위 기능으로 남긴다.

## 5. 감사
- `audit_log`(B 문서)에는 MCP의 쓰기·삭제 제안, 동기화 이름 충돌 처리, 파괴·보안 작업(삭제 확정, 토큰 발급·폐기, 기기 폐기)만 기록한다: 시각, 주체(`ui`, `mcp`, `sync`)와 토큰 id, 동작, 대상 ID, 요약. 동작 이름은 `mcp_add_notes`, `mcp_update_note`, `mcp_create_deck`, `mcp_delete_notes`, `mcp_suspend_cards`, `token_issue`, `token_revoke`, `note_delete_confirmed`, `device_revoke`, `deck_name_conflict`뿐이다.
- 요약에는 대상 ID·건수·동작만 적고 노트 필드 내용·카드 내용·토큰 원문·비밀번호는 넣지 않는다.
- 웹 UI의 AI 검토 탭에서 누른 "삭제 확정"은 2절 AI 검토 API(`confirm-delete`) 또는 동기화의 노트 `delete` op로 서버에 온다. 두 경로 모두 삭제 직전 `status`가 `pending_delete`인 노트의 삭제를 삭제 확정으로 보고 `actor = 'ui'` `note_delete_confirmed`를 기록한다. 그 밖의 웹 UI 노트 삭제(확인창 뒤 즉시 삭제), 초안 승인·거부·삭제 취소는 기록하지 않는다.
- 설정의 MCP 토큰 섹션에 활동 기록을 보여 준다(H 문서 P07, 2절 감사 API).
- 토큰별 속도 제한은 두지 않는다. 사용자가 한 명이고 토큰은 폐기로 즉시 막을 수 있다. 무차별 대입 방어는 로그인 실패 잠금(4절)이 맡는다.

## 6. 테스트 (M5 완료 기준)
- 같은 임포트 작업을 두 번 실행 요청 → 한 번만 적용.
- 2글자 검색어("구동")와 3글자 이상 검색어 + 구조화 필터(`deck_id`, `group_name`, `tag`, `status`)가 서버와 브라우저에서 같은 노트를 찾음.
- 폐기·만료한 토큰으로 MCP 호출 → 401. 세션 쿠키만으로 `/mcp` 호출 → 401. Bearer 토큰만으로 웹 API 호출 → 401.
- `read` 범위 토큰으로 `add_notes`·`delete_notes` → 403. 읽기·쓰기 도구를 섞은 JSON-RPC batch와 알 수 없는 도구 이름도 403이며 DB가 바뀌지 않는다.
- `add_notes`로 추가한 노트는 `status=draft`이며 학습 큐에 없음. `add_notes` 호출 내용은 같은 트랜잭션에서 `audit_log`에 남되 카드 내용·토큰 원문은 없음.
- `delete_notes` 호출 시 노트가 즉시 삭제되지 않고 `status=pending_delete`로 바뀌며 학습 큐에서 제외됨. 웹 UI(API 또는 동기화)에서 확정하면 삭제, 취소하면 `active` 복귀. 같은 `delete_notes`를 다시 보내도 중복 변경·감사 없음.
- `update_note`가 저장된 노트 버전과 다르면 `schema_changed`와 서버 버전 ID를 돌려주고 쓰지 않음.
- 토큰 발급 응답에만 원문이 있고 목록·감사 응답에 원문·해시가 없음. 폐기 즉시 MCP 호출 401.
- 현재 기기 자신의 폐기 요청 → 409.
- 다른 기기 폐기 API 호출 후 해당 기기의 동기화 요청 → 403 거부. 그 기기에서 다시 로그인하면 새 `device_id`를 받음.
- 프로토콜 자동 점검: `npm run build` 뒤 `npx tsx scripts/mcp-check.ts`가 임시 `DATA_DIR`·임시 포트(기본 4220, `MCP_CHECK_PORT`)에 자체 서버를 띄워 위 항목을 JSON-RPC(Streamable HTTP)와 웹 API로 직접 확인한다(인증 경계 401·범위 403, 도구 11종 목록, 읽기·쓰기·삭제 제안 흐름, 입력 오류 시 무저장, 감사 기록과 서버 로그에 카드 내용·토큰 없음, 폐기 즉시 401). 실패가 하나라도 있으면 종료 코드 1이다. 이 스크립트는 MCP Inspector나 Claude Code 실연결을 대체하지 않는다.
- Claude Code와 MCP Inspector로 도구 목록과 호출 확인(공개 주소가 있는 배포 뒤 수동).
