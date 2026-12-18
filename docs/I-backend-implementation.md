# I. 백엔드 구현 상세

A~H 문서가 정한 규칙을 서버와 공용 `core`에서 **어떻게** 구현할지 정리한다. 규칙 자체(무엇을 하는가)는 A~H가 기준이고, 이 문서와 어긋나면 A~H가 우선한다. 구현하다가 규칙을 바꿔야 하면 해당 문서를 먼저 고치고 이 문서를 맞춘다. 브라우저 쪽(IndexedDB, 동기화 클라이언트, 화면)은 J 문서가 다룬다.

- 범위: `src/lib/core`(서버·브라우저 공용), `src/lib/shared`, `src/lib/server`, 서버 라우트(`src/routes/api`, `media`, `mcp`, `login`, `(online)`), `hooks.server.ts`, 백그라운드 작업.
- 아래의 파일 이름, 함수 이름, 타입 모양은 구현 기준안이다. 라이브러리 API는 A 문서 2절 버전의 공식 문서로 M0에서 확인한 뒤 확정한다. 확인하지 않은 라이브러리 호출은 이 문서에 적지 않는다.
- 12절에 이 문서를 쓰면서 찾아 결정한 항목과 반영한 문서를 모았다.

## 1. 모듈 배치

A 문서 3절 디렉터리 구조를 파일 단위로 펼친다.

```
src/
  hooks.server.ts            세션 해석, 경로별 인증 분리, 요청 로그, 보안 헤더
  lib/
    core/                    순수 TS. Node·SvelteKit·DB 드라이버 import 금지, 이름에 server 금지
      ids/                   uuidv7.ts(단조), uuidv5.ts(카드 ID), sha256.ts
      time/                  day.ts(하루 경계), steps.ts(학습 단계 문자열 해석)
      scheduler/             create.ts(defineScheduler 래퍼), review.ts, replay.ts, leech.ts
      queue/                 build.ts(오늘 큐), counts.ts(남은 수·한도), mix.ts(신규 섞기)
      cardgen/               builtin.ts, custom.ts, index.ts(카드 목록 계산)
      notetype/              definition.ts(정의 검증), version-diff.ts(버전 비교·적용 미리보기)
      render/                markdown.ts, cloze.ts, typediff.ts, template.ts(HTML 치환·검사), css.ts(CSS 정제), media-ref.ts
      import/                delimiter.ts, mapping.ts, validate.ts
      text/                  plain.ts(마크다운 제거), normalize.ts(태그·이름·checksum)
      repo.ts                저장소 인터페이스(NoteRepo, CardRepo, ReviewLogRepo …)
      cascade.ts             삭제 연쇄 규칙(B 4절)
    shared/
      schema/                zod 스키마: sync op, push·pull 요청/응답, API 입출력, MCP 도구 입력
      types.ts               표 행 타입(서버·클라이언트 공용)
      errors.ts              오류 코드 목록과 HTTP 상태 대응
      limits.ts              프로토콜 번호, 미디어·임포트·푸시·풀 한도(10절)
    server/
      db/                    schema.ts, client.ts(연결·PRAGMA), migrate.ts, migrations/(Drizzle Kit 생성물)
      repo/                  core/repo.ts 인터페이스의 SQLite 구현
      service/               auth, sync, notes, notetypes, decks, study, media, import, devices, tokens, audit, ops, export, search, review
      mcp/                   tools/*.ts(도구 1개당 파일), handler.ts
      auth/                  password.ts, session.ts, bearer.ts, lockout.ts
      jobs/                  backup.ts, purge.ts, scheduler.ts(앱 안 타이머), shutdown.ts(정상 종료), ops-state.ts(작업 상태·용량 캐시), lock.ts(app.lock)
      http/                  errors.ts(오류 형식), body.ts(본문 한도·JSON 파싱·드레인), security-headers.ts, log.ts(JSON 로그)
  scripts/
    restore-backup.mjs       앱 밖 복원 스크립트(G 3절, 8절)
  routes/
    login/+page.svelte      P01 (클라이언트 페이지, POST /api/v1/auth/login 호출)
    (online)/+layout.server.ts, import/+page.server.ts
    api/v1/…/+server.ts      2절 경로표
    media/[sha256]/+server.ts
    mcp/+server.ts
    healthz/+server.ts
```

- `core`는 브라우저와 Node 24에서 같이 돌아야 하므로 해시·난수는 전역 Web Crypto(`globalThis.crypto.subtle`, `crypto.getRandomValues`)만 쓴다. Node 24는 이 전역을 제공하므로 `node:crypto`를 import하지 않아도 된다.
- `core` 함수는 현재 시각을 읽지 않고 `now: number`(UTC ms)를 인자로 받는다. 무작위가 필요한 곳(같은 날 복습 순서, fuzz)은 시드를 인자로 받아 테스트에서 고정한다.
- `shared/schema`의 zod 스키마 하나를 동기화 op 검증, API 입력 검증, MCP 도구 입력에 함께 쓴다(E 2절).

## 2. 진입점과 서비스 대응

진입점은 zod 검증 → 서비스 호출 → 응답 변환만 한다. 응답은 `Response.json()`으로 만든다.

| 경로 | 메서드 | 서비스 함수 | 인증 |
|---|---|---|---|
| `/api/v1/auth/login` | POST | `auth.login(password, deviceId?)` | 없음(잠금 검사) |
| `/api/v1/auth/logout` | POST | `auth.logout(sessionId)` | 세션 |
| `/api/v1/sync/push` | POST | `sync.push(deviceId, body)` | 세션 |
| `/api/v1/sync/pull` | GET | `sync.pull(deviceId, query)` | 세션 |
| `/api/v1/media` | POST | `media.upload(deviceId, sha256, mime, stream)` | 세션 |
| `/media/[sha256]` | GET | `media.open(sha256)` | 세션 |
| `/api/v1/imports` | POST | `importer.upload(file, query)` | 세션 |
| `/api/v1/imports/[id]/preview` | POST | `importer.preview(id, options)` | 세션 |
| `/api/v1/imports/[id]/run` | POST | `importer.run(id, options)` | 세션 |
| `/api/v1/imports/[id]/errors.csv` | GET | `importer.errorCsv(id)` | 세션 |
| `/api/v1/devices` | GET | `devices.list()` | 세션 |
| `/api/v1/devices/[id]/revoke` | POST | `devices.revoke(id, actorDeviceId)` | 세션 |
| `/api/v1/review/notes/[id]/approve` | POST | `review.approveDraft(ctx, id)` | 세션 |
| `/api/v1/review/notes/[id]/reject` | POST | `review.rejectDraft(ctx, id)` | 세션 |
| `/api/v1/review/notes/[id]/confirm-delete` | POST | `review.confirmPendingDelete(ctx, id)` | 세션 |
| `/api/v1/review/notes/[id]/cancel-delete` | POST | `review.cancelPendingDelete(ctx, id)` | 세션 |
| `/api/v1/mcp-tokens` | GET, POST | `tokens.list()`, `tokens.issue(ctx, { name, scopes, expiresAt? })` | 세션 |
| `/api/v1/mcp-tokens/[id]/revoke` | POST | `tokens.revoke(ctx, id)` | 세션 |
| `/api/v1/audit` | GET | `audit.list(ctx, query)` | 세션 |
| `/api/v1/ops/status` | GET | `ops.status()` | 세션 |
| `/api/v1/export` | GET | `exporter.stream()` | 세션 |
| `/mcp` | GET, POST | `mcp/tools/*` → 각 서비스 | Bearer |
| `/healthz` | GET | `ops.health()` | 없음 |

### `hooks.server.ts`의 `handle`
1. 요청 시작 시각을 잰다(로그용).
2. 경로로 인증 방식을 고른다. `/mcp`는 `Authorization: Bearer`만 보고 쿠키는 무시한다. 그 밖의 경로는 세션 쿠키만 보고 `Authorization` 헤더는 무시한다(E 4절: 서로의 경로에 쓸 수 없음).
3. 세션 쿠키가 있으면 `auth.resolveSession(token)`으로 `{ sessionId, deviceId }`를 `event.locals`에 넣는다. 세션의 기기가 폐기됐으면 `locals`에 `deviceRevoked`를 표시하고, 4단계에서 API는 `403 forbidden`, 페이지는 `/login?next=…`로 보낸다(E 4절 "기기 폐기", F 6절). 폐기 기기의 세션을 `401`로 바꾸면 기기가 로그인 만료와 구분하지 못한다.
4. 인증이 필요한 경로(`/healthz`, `/login`, 정적 자산을 뺀 전부)에서 세션이 없으면 API는 `401` JSON, 페이지는 `/login?next=…`로 보낸다. `(local)` 페이지는 서버 load가 없으므로 껍데기 HTML만 돌려주고 로그인 판단은 브라우저가 한다(H 8절). 껍데기 HTML 요청은 인증 없이 돌려준다. 데이터는 모두 인증된 API로만 나가므로 껍데기에는 사용자 데이터가 없다.
5. 응답 뒤 `http/log.ts`의 `logRequest`로 한 줄 JSON 로그(9절)를 남긴다(`/healthz` 제외). `handleError`는 `kind = 'unknown'`인 처리되지 않은 예외만 `logServerError`로 오류 이름·스택 프레임을 남긴다.

CSP는 SvelteKit `csp` 설정(`mode: 'hash'`)으로 페이지 응답에 넣고(G 6절), 나머지 보안 헤더(`X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`)는 `handle`에서 붙인다.

`server/http/security-headers.ts`가 기본 정책 값의 단일 원천이다. 실제 값은 `default-src 'self'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `frame-src 'none'`, `object-src 'none'`, `img-src 'self' data: blob:`, `media-src 'self' blob:`, `font-src 'self'`, `connect-src 'self'`, `worker-src 'self'`, `manifest-src 'self'`, `style-src 'self' 'unsafe-inline'`, `script-src 'self'` + `app.html` 테마 스크립트의 `sha256` 해시이다. SvelteKit `csp` 해시 모드가 페이지마다 앱·하이드레이션 인라인 스크립트의 `sha256` 해시를 `script-src`에 더한다. `script-src`에는 `'unsafe-inline'`·`'unsafe-eval'`을 쓰지 않는다. `style-src`의 `'unsafe-inline'`은 `app.html` 래퍼·`BrandMark`·`HtmlCssEditor`의 `style` 속성과 `CardView` Shadow DOM 안 정제된 CSS의 `<style>` 대체 경로 때문에 필요하다. 개발 서버(Vite)에서만 Vite HMR을 위해 `connect-src`에 `ws:`·`wss:`를 더하며 빌드(`node build`)는 항상 엄격 정책이다.

모든 응답(HTML 페이지, JSON API, `/mcp`, `/healthz`, 정적 자산, 서비스 워커)에 보안 헤더를 붙인다. `handle`은 SvelteKit 응답에 `X-Content-Type-Options: nosniff`·`Referrer-Policy: same-origin`을 붙이고, 페이지 응답의 SvelteKit CSP 헤더는 유지하며 CSP 헤더가 없는 응답(JSON API·`/mcp`·`/healthz` 등)에 기본 정책 CSP를 붙인다. adapter-node의 정적 자산 서빙은 `hooks.server.ts`를 거치지 않으므로 `vite.config.ts`의 adapter 래퍼가 생성하는 `build/index.js` Node 진입점에서 같은 보안 헤더를 응답 전에 먼저 붙이고, Vite 개발 서버는 미들웨어로 같은 헤더를 붙인다. `app.html` 인라인 테마 스크립트의 해시는 앱 템플릿과 일치하는지 테스트로 확인한다. 위반 보고(`report-uri`)는 두지 않는다.

### 오류 응답
`http/errors.ts`의 `fail(code, message, details?)`가 E 2절 형식 `{ error: { code, message, details } }`와 상태 코드를 함께 만들고, `toErrorResponse`도 같은 헬퍼로 변환해 오류 응답에 `Cache-Control: no-store`를 붙인다. 서비스는 `DomainError(code, details)`를 던지고 진입점이 변환한다. `DomainError` 정의는 `service/errors.ts` 하나뿐이고 코드→상태 맵(`DOMAIN_ERROR_STATUS`)과 `status` 필드를 함께 가진다. adapter-node가 `BODY_SIZE_LIMIT` 초과로 요청 스트림에서 내는 `status === 413` 오류는 `toErrorResponse`가 `payload_too_large` 413 JSON으로 변환한다. JSON 라우트는 `http/body.ts`의 `readJsonBody`로 본문을 읽어 `413`은 `payload_too_large`, 그 밖의 JSON 파싱 오류는 `invalid_input`(400 `Request body must be valid JSON`)으로 구분한다. 업로드 라우트는 `contentLengthExceeds`로 라우트 한도 초과 `Content-Length`를 본문 읽기 전에 거절한다.
세션 쿠키나 MCP 토큰 원문처럼 비밀값을 담은 성공 응답(`POST /api/v1/auth/login`, `POST /api/v1/mcp-tokens`의 `201`)도 라우트에서 같은 `Cache-Control: no-store`를 명시한다(E 2절).

| 코드 | 상태 | 쓰는 곳 |
|---|---|---|
| `invalid_input` | 400 | zod 검증 실패. `details`에 필드 경로별 사유. 예외: 임포트의 인코딩·열 매핑 검증 실패는 `422`(E 2절 임포트 API) |
| `unauthorized` | 401 | 세션·토큰 없음, 만료, 폐기 |
| `forbidden` | 403 | 폐기된 기기의 동기화, `read` 토큰의 쓰기 도구, 세션 기기와 다른 `device_id` |
| `not_found` | 404 | |
| `conflict` | 409 | 임포트 실행 시 버전 변경(재매핑 필요). 완료된 임포트 재실행은 오류가 아니라 이전 결과를 돌려준다(5절 import) |
| `gone` | 410 | 풀 `since` < `purged_through_seq`, `epoch` 불일치 |
| `payload_too_large` | 413 | 미디어 20MB, 임포트 10MB·5만 행 초과, adapter-node `BODY_SIZE_LIMIT`(25MB) 초과 |
| `unsupported_media_type` | 415 | 허용 MIME 밖 |
| `upgrade_required` | 426 | `protocol` 불일치 |
| `too_many_requests` | 429 | 로그인 잠금 |
| `internal` | 500 | 그 밖. 메시지에 내부 정보를 넣지 않음 |

## 3. 공용 core

### ID (`core/ids`)
- `uuidv7(now)`: 밀리초 타임스탬프 48비트 + 12비트 카운터 + 난수. 같은 밀리초에서 카운터를 올리고, 카운터가 넘치면 타임스탬프를 1 올려 단조 증가를 지킨다. 서버와 기기 모두 이 생성기를 쓴다(B 1절).
- `cardId(noteId, ord)` / `customCardId(noteId, templateId)`: UUIDv5(SHA-1). 이름 문자열은 B 4절 그대로 `"<note_id>:<card_ord>"`, `"<note_id>:template:<template_id>"`. 앱 고정 네임스페이스 UUID는 M0에 한 번 정해 `core/ids/uuidv5.ts`에 상수로 두고 바꾸지 않는다(바꾸면 모든 카드 ID가 달라짐).
- `sha256Hex(bytes)`: `crypto.subtle.digest('SHA-256', …)`.
- 모두 `crypto.subtle`을 쓰므로 비동기다. 브라우저는 HTTPS·localhost에서만 동작한다(F 7절).

### 하루 경계 (`core/time/day.ts`)
- `dayStart(now, timezone, dayStartHour)`: 그 시각이 속한 "오늘"의 시작 UTC ms. `Intl.DateTimeFormat(…, { timeZone })`로 현지 날짜를 구한 뒤 `dayStartHour` 이전이면 전날로 본다.
- `nextDayStart(...)`: 매장 해제 시각(C 5절)과 한도 계산의 끝.
- `nextLocalTime(now, timezone, hour, minute)`: `now`보다 나중인 현지 시각 `hour:minute`의 다음 UTC ms. 일간 백업 예약 계산(`jobs/scheduler.ts`)에 쓴다.
- 일광 절약 시간이 있는 시간대에서는 하루 길이가 23·25시간일 수 있으므로 "+24시간"으로 계산하지 않고 현지 날짜를 하루 올린 뒤 UTC로 바꾼다.

### 스케줄러 (`core/scheduler`)
- `createScheduler(settings)`: C 2절대로 `defineScheduler({ model: FSRS7Model, chrono: dateChrono })`에 미들웨어를 붙이고 `.create({ config })`로 만든다. `config`는 `settings`의 `desired_retention`, `learning_steps`, `relearning_steps`, `maximum_interval`, `enable_fuzz`, `weights`에서 만든다. 설정 키 이름과 미들웨어 구성은 M0에서 ts-fsrs 6 문서로 확인한다.
- 설정 행의 `updated_at`이 바뀔 때만 인스턴스를 다시 만들도록 `(updated_at) → scheduler`를 캐시한다.
- `review(card, rating, now, settings) → { card, log }`: 결과를 그대로 `card` 열과 `review_log` 행으로 옮긴다. `review_log`의 `*_before` 열은 입력 카드에서 채운다. 카드 행에는 `scheduleStatus`·`scheduledDays` 열이 없으므로 스케줄러 입력은 `state`에서 유도하고(`New → 'new'`, `Learning`·`Relearning → 'learning'`, `Review → 'review'`) `scheduled_days`는 `(due_at − last_review_at) / 1일`(소수 허용, `last_review_at`이 없으면 0)로 계산한다.
- `previewIntervals(card, now)`: 평가 버튼 4개에 표시할 다음 간격(C 2절).
- `replay(card0, logs, undos, settings) → card`: C 9절. 대상은 생성 또는 마지막 `reset` 이후, `review_undo`에 없는 로그를 `review_time` 순으로. 로그의 `weights_version`이 현재와 다르면 `due_at`은 유지하고 기억 상태만 갱신한다.
- `checkLeech(before, after, settings) → { leech: boolean, notify: boolean }`: `lapses`가 임계값에 도달하거나 그 뒤 절반 간격마다 `notify`(C 7절). 거머리 op 생성은 클라이언트가 한다(J 문서 5절).

### 큐 (`core/queue`)
- 입력: 대상 카드 목록(덱 또는 그룹), 노트 상태, `settings`, 오늘 로그 요약, `now`, 시드. 출력: 순서 있는 카드 ID 목록과 남은 수(신규·학습·복습), 한도 도달 여부.
- 수집과 정렬은 C 4절 표 순서 그대로 구현한다. 신규 정렬은 노트 ID 오름차순 → 노트 버전의 `card_ord` 순.
- 신규 섞기: 복습 사이에 고르게 넣는다. 복습 `R`장, 신규 `N`장이면 `i`번째 신규를 `round((i + 1) * (R + N) / (N + 1))` 근처에 넣는다.
- 당일 학습 카드는 남은 카드가 없을 때 최대 20분 앞당겨 보여 준다.
- 성능 목표(A 4절: 카드 5만 장, 200ms)를 위해 입력은 이미 인덱스로 거른 카드만 받는다. 서버는 `(deck_id, suspended, state, due_at)` 인덱스로, 브라우저는 Dexie 복합 인덱스로 거른다(J 3절). 브라우저의 여러 덱·그룹 일괄 계산도 대상 덱마다 인덱스 범위로 후보 카드와 활성 노트 ID 집합만 읽으며 표 전체 스캔을 하지 않는다. 어느 경로든 `core/queue`에는 카드를 ID 오름차순으로 넘겨, 같은 seed에서 같은 큐 순서가 나오게 한다.
- 서버는 학습 큐를 만들지 않는다. 서버가 큐를 쓰는 곳은 MCP `get_stats`와 `list_decks`의 남은 수 계산뿐이다. 여러 덱·그룹 대상은 설정·오늘 로그·후보 카드를 한 번의 조회로 모아 `core/queue.buildQueues`로 배치 계산한다(대상마다 카드·로그를 다시 조회하지 않는다). 배치 결과의 각 대상은 같은 상태에서 `getQueue`를 하나씩 호출한 결과와 같아야 한다.

### 카드 생성 (`core/cardgen`)
- `computeCards(note, version) → Promise<Array<{ id, template_id, card_ord }>>`: B 4절 규칙. 카드 ID가 UUIDv5(`crypto.subtle`)라 비동기다. 기본 유형은 필드 값, 사용자 정의는 D 1절 "양쪽 모두 비어 있지 않은 블록" 판정(HTML 방식은 참조 필드 판정, `{{@앞면}}`은 앞면 판정 상속).
- `diffCards(existing, computed) → { create, revive, softDelete, keep }`: 같은 ID가 소프트 삭제 상태면 `revive`(B 4절).
- 서버 `notes` 서비스와 브라우저 로컬 쓰기가 같은 함수를 부른다. 결과가 다르면 서버 결과가 이긴다(F 5절).

### 렌더링 (`core/render`)
DOM 없이 문자열만 다룬다. 정제와 DOM 작업은 브라우저 `CardView`가 한다(D 4절, J 7절).
- `renderFaces(note, version, card, context) → { front: string, back: string, css?: string, mode }`: D 4절 1~2단계. `context`는 덱 이름·태그(`{{@덱}}`, `{{@태그}}`).
- `markdown.ts`: `marked` 인스턴스를 한 번 만들어 재사용한다. 원시 HTML 처리 옵션은 정제 전에 무엇이 남는지 골든 테스트로 고정한다.
- `cloze.ts`: `{{cN::정답::힌트}}` 해석. 중첩 발견 시 경고 목록을 돌려준다(D 2절).
- `typediff.ts`: 입력값과 정답 평문의 글자 단위 비교. LCS 기반으로 `good`·`bad`·`missed` 구간 배열을 돌려준다(D 3절).
- `template.ts`:
  - `compileTemplate(source, fields) → { ast, errors[], warnings[] }`: 편집기 표시용 `{{필드 이름}}`을 저장용 `{{f:<field_id>}}`로 바꾸고, 없는 필드·어긋난 구역·앞면의 `{{@앞면}}`·32KB 초과를 줄 번호와 함께 오류로 돌려준다(D 1절).
  - `decompileTemplate(stored, fields)`: 저장형을 편집기 표시형으로 되돌린다.
  - `starterTemplate(blocks | fields)`: 블록 배치 또는 필드 목록으로 시작 코드를 만든다.
  - `templateToBlocks(stored)`: HTML → 블록 되돌리기. 쓰인 필드를 나온 순서대로 본문 블록으로.
- `css.ts` `sanitizeCss(source) → { css, findings[] }`: D 4절 5단계 목록을 제거하고 제거 항목을 경고로 돌려준다. 정규식이 아니라 토큰 단위 해석기로 구현한다(주석·문자열 안의 `url(` 오검출 방지). 주석을 마스킹한 각 규칙·선언의 따옴표·`()`·`[]`·`{}` 균형과 닫히지 않은 주석을 검사해 불균형 항목은 `sanitize_css_syntax` finding과 함께 제거한다. 결과 `css`에는 사용자 CSS만 담고(정제 결과만 돌려줌) `HOST_CONTAINMENT_CSS`(`:host` `contain: layout paint`·`overflow: hidden`)는 별도 상수로 두어 `CardView`가 별도 `CSSStyleSheet`/`<style>`로 붙인다.
- `media-ref.ts`: `[sound:<sha256>]` → `<audio controls src="/media/<sha256>">`, 필드 값에서 참조 `sha256` 목록 추출(미리 받기, 유효성 검사용).

### 텍스트 (`core/text`)
- `scanCloze(text) → { tokens, nested }`: `{{cN::정답::힌트}}` 토큰 규칙의 원천이다. `core/cardgen`(카드 `card_ord` 판정)과 `core/render`(치환)가 같은 해석을 쓴다. 정답·힌트에 홑중괄호는 허용하고, `{{c<숫자>`로 중첩되면 그 열린 쪽을 토큰으로 보지 않고 `nested`로 알린다(D 2절).
- `hasFieldValue(value)`: D 1절의 값 판정(공백·서식만 제외, 유효 미디어 참조는 값으로 인정). 카드 생성과 렌더 조합이 같은 판정을 쓴다.
- `plainText(markdown)`: 마크다운·클로즈 구문 제거. `sort_text`, 검색 색인, 중복 검사에 같은 함수를 쓴다(E 2절 "브라우저와 서버가 같은 노트를 찾도록").
- `decodeHtmlEntities(text)`: 이름 엔티티와 양의 유니코드 스칼라 값(서로게이트 제외, `U+10FFFF` 이하)인 숫자 엔티티만 치환한다. 범위 밖 숫자 엔티티·서로게이트·`&#0;`은 예외 없이 원문을 유지한다.
- `checksum(sortText)`: 정규화(NFC, 앞뒤 공백 제거, 연속 공백 하나로, 소문자) 후 SHA-256 앞 8바이트를 부호 있는 정수로. SQLite `integer`와 IndexedDB `number`에 같이 들어가도록 53비트로 자른다.
- `normalizeTag(tag)`: 소문자, 앞뒤 공백 제거, 공백을 `_`로, `::` 앞뒤 공백 제거.
- `normalizeGroupName(name)`: 앞뒤 공백 제거, 빈 문자열이면 `null`(B `deck`).

### 노트 유형 정의 (`core/notetype`)
- `validateDefinition(def) → errors[]`: D 1절 표의 저장 규칙(필드 이름 규칙, 정렬 필드, 템플릿 최소 1개, 면별 유효 필드, HTML 크기, CSS 크기).
- `diffVersions(from, to)`: P09 저장 확인창의 "바뀐 필드·템플릿", "제외될 필드·템플릿"(H P09).
- `planVersionApply(note, from, to) → { fields, missingRequired[], droppedFields[], cards: { create, keep, drop } }`: D11 미리보기.

## 4. 데이터베이스 계층

### 연결 (`server/db/client.ts`)
- `better-sqlite3`로 `/data/srs.db`를 열고 G 2절 PRAGMA를 건다: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`.
- 앱 프로세스는 하나이고 연결도 하나다. `better-sqlite3`는 동기 API이므로 트랜잭션 안에서 `await`를 쓰지 않는다. 외부 호출·파일 쓰기는 트랜잭션 밖에서 한다(AGENTS.md).
- 트랜잭션 헬퍼 `tx(fn)`는 `BEGIN IMMEDIATE`로 연다. 동기화·MCP·임포트가 동시에 와도 쓰기 잠금을 처음부터 잡아 교착을 피한다.

### 스키마 (`server/db/schema.ts`)
B 3절 표를 그대로 Drizzle 표로 옮긴다. 표 정의에서 특히 지킬 것:

| 표 | 구현 메모 |
|---|---|
| 공통 | 시각 열은 `integer`(UTC ms). 동기화 열 `created_at`, `updated_at`, `deleted_at`, `device_id`, `server_seq`. `server_seq` 인덱스 |
| `deck` | 부분 식 유니크 인덱스 `(COALESCE(group_name, ''), lower(name)) WHERE deleted_at IS NULL`. Drizzle 스키마로 표현되지 않으면 사용자 지정 마이그레이션 SQL로 만든다 |
| `note_type_version` | `(type_id, id)` 복합 유니크와 `note`의 `(notetype, version_id)` 복합 외래 키로 소속 검증(B) |
| `note` | 인덱스 `(deck_id)`, `(notetype, checksum)`(중복 검사), `(status)` |
| `note_tag` | 기본 키 `(note_id, tag)`, 인덱스 `(tag)` |
| `card` | 인덱스 `(deck_id, suspended, state, due_at)`, `(note_id)`, `(server_seq)`. 사용자 정의 `(note_id, template_id) WHERE template_id IS NOT NULL` 부분 유니크 |
| `review_log` | 유니크 `(device_id, device_seq)`, 인덱스 `(card_id, review_time)` |
| `review_undo` | 유니크 `(device_id, device_seq)`, 인덱스 `(review_id)` |
| `media` | 기본 키 `sha256` |
| `session`, `api_token` | 유니크 `token_hash` |
| `audit_log` | 인덱스 `(created_at)` |

외래 키는 B 4절 연쇄를 DB가 대신하지 않도록 `ON DELETE` 동작 없이 선언한다(AGENTS.md: `ON DELETE CASCADE` 금지). 소프트 삭제만 하므로 실제 `DELETE`는 정리 작업(8절)에서만 일어난다.

### 검색 색인 (FTS5)
- 서버 전용 가상 표 `note_fts(note_id UNINDEXED, body)`를 `tokenize='trigram'`으로 만든다(E 2절). `body`는 `plainText`로 만든 필드 텍스트를 이어 붙인 값이다.
- Drizzle 스키마로 가상 표를 만들 수 없으므로 사용자 지정 마이그레이션 SQL로 만든다. 사용자 지정 마이그레이션은 생성기가 만든 빈 파일에 직접 쓰는 것이므로 "생성물 직접 편집 금지"(AGENTS.md)에 해당하지 않는다. 다만 생성된 다른 마이그레이션 파일은 고치지 않는다.
- 갱신은 트리거가 아니라 `notes` 서비스가 노트를 쓰는 같은 트랜잭션에서 한다. `plainText`가 TypeScript에 있으므로 SQL 트리거로는 같은 결과를 낼 수 없다.
- 이 표는 동기화·풀·내보내기 대상이 아니고 `server_seq`도 없다(B `note_fts`).

### `server_seq` 부여
- 서버의 모든 쓰기는 `nextSeq(tx)`로 번호를 받아 행의 `server_seq`에 넣는다. 번호는 트랜잭션 안에서 증가시키고 커밋과 함께 확정한다. 한 트랜잭션에서 여러 행을 쓰면 행마다 새 번호를 받는다.
- 단일 쓰기 주체(G 2절)와 `BEGIN IMMEDIATE`로 번호 순서와 커밋 순서가 같다. 그래서 풀은 `server_seq > since`만으로 빠짐없이 받는다.
- 카운터는 `server_sync_state.last_seq`에 둔다(B 1절).

### 마이그레이션 (`server/db/migrate.ts`)
- 앱 시작 시: 적용할 마이그레이션이 있으면 → `db.backup()`으로 `/data/backups/pre-migrate-<시각>.db` 생성 → 성공 시 적용 → 실패하면 프로세스를 종료해 시작하지 않는다(G 4절).
- 적용은 Drizzle의 better-sqlite3용 마이그레이터로 한다. 정확한 import 경로는 M0에서 Drizzle 0.45 문서로 확인한다.
- 처음 시작이면 `server_sync_state` 행(`epoch` = 무작위 값)과 기본 4종 `note_type`·`note_type_version`(`<id>@1`)을 한 번만 넣는다(B `note_type`).

## 5. 서비스 계층

모든 서비스 함수는 `(ctx, input)`을 받는다. `ctx`는 `{ db, now, actor: 'ui' | 'mcp' | 'sync', deviceId?, tokenId? }`이다. `now`를 밖에서 넣어 테스트에서 시각을 고정한다.

### sync — 푸시 (`service/sync/push.ts`)
F 4절 푸시를 다음 순서로 처리한다.

1. `protocol`이 서버 값과 다르면 `426`.
2. 본문의 `device_id`가 세션의 `device_id`와 다르면 `403`. 기기가 폐기됐으면 `403`.
3. `ack_seq`까지의 `schema_rejection` 행을 지운다(B).
4. op를 `device_seq` 오름차순으로 하나씩, op마다 별도 트랜잭션으로 처리한다. 한 op가 거부돼도 다음 op를 계속한다(F 4절).
   - `device_seq ≤ device.last_applied_seq`면 다시 적용하지 않는다. `schema_rejection`에 행이 있으면 보관된 거부 결과를, 없으면 `duplicate`.
   - op를 zod로 검증 → kind별 처리기 → 같은 트랜잭션에서 `device.last_applied_seq = device_seq`.
5. 응답: `{ applied_through, server_time: ctx.now, results: [{ device_seq, status, reason?, card_ids?, renamed_to? }] }`. `device.last_sync_at`, `clock_offset_ms`를 갱신한다.

kind별 처리기:

| kind · entity | 처리 |
|---|---|
| `review` | `review_log` 추가. 카드의 마지막 유효 복습보다 `review_time`이 늦고 `*_before`가 서버 카드와 같으면 op의 결과 상태를 다시 계산해 적용(스케줄은 클라이언트 값을 믿지 않고 `core/scheduler.review`로 서버가 계산). 아니면 `replay`. `buried_card_ids`의 형제 매장 적용. 카드가 삭제됐으면 로그만 남김(F 5절) |
| `reset` | `review_log(kind='reset')` 추가, 카드 초기화 |
| `undo` | `review_undo` 추가. 되돌린 복습이 서버 기준 마지막 유효 복습이면 `*_before`로 복원, 아니면 `replay`. 형제 매장 해제(C 8절) |
| `upsert settings` | 행 LWW(`updated_at`). C 2절 값 규칙(timezone·steps·desired_retention·leech_action·model·weights·weights_version) 위반은 `invalid_input`으로 거부 |
| `upsert deck` | 행 LWW. 같은 그룹 이름 충돌이면 ` (2)`, ` (3)`… 붙여 저장하고 `conflict_resolved` + `renamed_to` + `audit_log`(F 5절). `deleted_at`이 실려 LWW에서 이기면 `delete deck`과 같은 연쇄(B 4절)와 `note_fts` 정리 |
| `upsert note_type` | payload의 `note_type_version` 전체를 같은 트랜잭션에서 검증·저장. 같은 버전 ID에 다른 내용이면 거부. 현재 포인터는 LWW, 시각이 같으면 버전 ID 사전순 최댓값(F 5절) |
| `upsert note` | 버전 불일치와 `notetype` 변경(D 1절) 검사를 LWW보다 먼저(F 5절). 버전 불일치면 `rejected: schema_changed` + `schema_rejection` 보관, `notetype`이 다르면 `invalid_input` 거부. `status`·`source`는 허용 enum만 받고 다른 값은 `invalid_input`. `deleted_at`이 실려 LWW에서 이기면 `delete note`와 같은 연쇄(B 4절)와 `note_fts` 정리. 통과하면 행 LWW → `cardgen`으로 카드 목록 확정(덱 이동 시 `card.deck_id` 갱신) → `note_fts` 갱신 → `card_ids` 응답 |
| `upsert note_tag` | `(note_id, tag)` 행 LWW. 정규화 결과가 빈 태그는 `invalid_input` 거부 |
| `upsert card` | `suspended`, `buried_until` 열만 LWW. 다른 열은 무시(F 3절) |
| `delete note_tag` | `(note_id, tag)` 행 소프트 삭제. 같은 행의 upsert와는 `updated_at` LWW로 정한다. 정규화 결과가 빈 태그는 `invalid_input` 거부 |
| `delete deck` · `delete note` | 삭제 우선. `core/cascade`로 연쇄 소프트 삭제. 삭제한 노트의 직전 `status`가 `pending_delete`면 "삭제 확정"으로 `audit_log` 기록(E 5절) |

- LWW 비교는 `updated_at`이 같으면 `device_id` 사전순으로 정해 두 서버 실행 결과가 늘 같게 한다.
- 시계 오차: `client_time`과 `ctx.now` 차이가 5분을 넘는 op는 결과에 `clock_skew: true`를 붙인다(F 5절).

### sync — 풀 (`service/sync/pull.ts`)
1. `protocol` 불일치 `426`. `since ≠ 0`이고 `epoch`가 서버와 다르면 `410`. `since ≠ 0`이고 `since < purged_through_seq`면 `410`이지만, 선택 쿼리 `full_purge_seq`가 현재 `purged_through_seq`와 같으면 `since=0`에서 시작한 전체 풀의 후속 페이지로 허용한다(값이 없거나 다르면 `410`; 퍼지가 풀 도중 진행돼도 값이 달라져 `410`). `since=0`은 `epoch`·`purged_through_seq`를 비교하지 않는다.
2. 읽기 트랜잭션 하나에서 표별로 `server_seq > since`인 행을 `server_seq` 순으로 합쳐 최대 2,000행을 가져온다(소프트 삭제 포함). 표 순서는 응답 안에서 의미가 없고, 클라이언트가 정의 → 유형 → 노트 → 카드 순으로 반영한다(F 5절).
3. 응답: `{ epoch, purged_through_seq, last_backup_at, server_time, next_since, has_more, rows: { settings: [], deck: [], … }, counts? }`. `purged_through_seq`는 현재 정리 워터마크로 클라이언트가 전체 풀 후속 페이지의 `full_purge_seq`에 쓴다. `next_since`는 페이지의 마지막 행 `server_seq`(행이 없으면 요청 `since`)이고, 마지막 페이지(`has_more = false`)에서는 `purged_through_seq`보다 작을 수 없도록 둘 중 큰 값을 쓴다. `counts=1`이고 마지막 페이지면 같은 트랜잭션에서 활성 행 수(`deck`, `note`, `card`, `note_tag`)를 센다.
4. `device.last_server_seq`를 갱신한다.

- `last_backup_at`은 `readLastBackupAt`이 `/data/backups/srs-YYYYMMDD.db` 일간 백업만 골라 최신 mtime을 돌려준다(`pre-migrate-*.db` 제외).

### notes · notetypes · decks
- 웹 UI는 이 서비스를 직접 부르지 않는다(쓰기 경로는 동기화 하나, A 3절). 호출자는 `sync` 처리기, MCP, 임포트, AI 검토 API뿐이다. 그래서 규칙 검증(필수 값, 버전 일치, 카드 0장 거부)은 이 서비스에 한 번만 둔다.
- `notes.add(ctx, inputs[])`: 입력 전체를 먼저 검증하고 전부 통과할 때만 저장한다(E 3절). 결과는 입력 인덱스별 오류 또는 생성된 노트·카드 ID. `ctx.actor = 'mcp'`이면 같은 트랜잭션에서 `audit_log(mcp_add_notes)`를 남긴다.
- `notes.addFromMcp(ctx, { notes, activate })`: E 3절 MCP `add_notes` 규칙. `settings.mcp_notes_as_draft`와 `activate`로 `draft`·`active`를 정하고, 현재 버전 불일치(`schema_changed` + `current_version_id`), 잘못된 미디어 참조, 필수 값·알 수 없는 필드·카드 0장을 입력 인덱스별 오류로 모은다. 하나라도 오류면 아무것도 쓰지 않는다.
- `notes.update(ctx, id, patch)`: 저장된 노트 버전으로 변경 필드만 병합한 뒤 전체 검증. `ctx.actor = 'mcp'`이면 같은 트랜잭션에서 `audit_log(mcp_update_note)`.
- `notes.getDetail(ctx, id)`: MCP `get_note`. 노트·태그·카드 상태를 한 번에 읽는다.
- `notes.markPendingDelete(ctx, ids)`: MCP `delete_notes`. 중복 id는 한 번만 처리한다. `status = pending_delete`, `updated_at = now`, 이미 `pending_delete`인 ID는 바꾸지 않고 `unchanged`로 돌려준다. 바뀐 행이 있을 때만 같은 트랜잭션에서 `audit_log(mcp_delete_notes)`.
- `search.searchNotes(ctx, query)`: E 2절 검색 규칙. `note_fts`의 `LIKE`와 구조화 필터(`deck_id`, `group_name`, `tag`, `notetype`, `status`, `state`, `suspended`, `leech`)를 조합하고 노트 ID 오름차순 `cursor` 페이지를 돌려준다. `leech: false`는 거머리 조건의 부정을 적용한다. `note_fts`는 노트 쓰기 트랜잭션에서 함께 갱신한다.
- `notetypes.list(ctx)`·`notetypes.get(ctx, id, versionId?)`: MCP 조회용. 보관되지 않은 유형 목록과 선택 버전 정의(HTML 코드·CSS 포함)를 돌려준다.
- `decks.create(ctx, input)`: 이름 충돌은 MCP에서는 오류로 돌려준다(동기화가 아니므로 ` (2)`를 붙이지 않는다). `ctx.actor = 'mcp'`이면 같은 트랜잭션에서 `audit_log(mcp_create_deck)`.
- `decks.listWithCounts(ctx, { limit?, cursor? })`: MCP `list_decks`. 현재 페이지의 덱과 모든 그룹의 오늘 카드 수를 대상 목록으로 한 번에 `getQueues`(`core/queue.buildQueues`)로 계산한다.
- `study.stats(ctx)`: MCP `get_stats`(오늘 요약·최근 30일 기억률·덱/그룹별 수·거머리 목록). 덱·그룹별 수는 모든 활성 덱과 그룹을 대상 목록으로 한 번에 `getQueues`로 계산한다. `study.setCardsSuspended(ctx, { cardIds, suspended })`: MCP `suspend_cards`. 중복 id는 한 번만 처리하고, 상태가 달라지는 카드만 갱신하며 `ctx.actor = 'mcp'`이면 `audit_log(mcp_suspend_cards)`.

### review — AI 검토
- `review.approveDraft(ctx, id)`: `draft`만 `active`로 바꾸고 `updated_at`·`server_seq`를 올린다.
- `review.rejectDraft(ctx, id)`: `draft` 노트를 `core/cascade` 연쇄와 함께 소프트 삭제한다.
- `review.confirmPendingDelete(ctx, id)`: `pending_delete` 노트를 연쇄와 함께 소프트 삭제하고 같은 트랜잭션에서 `audit_log(note_delete_confirmed, actor='ui')`를 남긴다.
- `review.cancelPendingDelete(ctx, id)`: `pending_delete`만 `active`로 되돌린다.
- 상태가 맞지 않으면 `409 conflict`(`details.reason = not_draft | not_pending_delete`), 없거나 삭제된 노트는 `404 not_found`다.

### study
- `study.buildQueue(ctx, target)`: 오늘 큐. 대상(덱 또는 그룹)의 활성 카드를 모아 `core/queue`로 순서·한도를 정한다(C 4절). 한도 차감은 대상과 무관하게 오늘의 유효한 복습 로그(`review_undo`에 없는 것)를 센다.
- `study.buildQueues(ctx, targets)`: 여러 덱·그룹 대상의 오늘 큐. 설정·오늘 로그·대상 덱·후보 카드·노트를 한 번씩만 읽어 덱별로 나눈 뒤 `core/queue.buildQueues`로 계산한다. 각 결과는 같은 입력에서 `buildQueue`로 그 대상만 계산한 결과와 같다.
- `study.replayCardInTransaction(tx, cardId, now, options)`: 해당 카드의 로그·되돌리기를 읽어 `core/scheduler.replay` 결과로 스케줄 열을 덮는다(`persist`면 카드 행에 반영). 동기화 푸시 처리기(`sync/review-ops.ts`)가 지연·재생 경로에서 쓴다.
- 서버의 복습·초기화·되돌리기 쓰기는 동기화 수신 `sync/review-ops.ts`의 `handleReview`·`handleReset`·`handleUndo`가 맡는다(C 8·9절, F 5절). 클라이언트가 `core` 계획으로 아웃박스 op를 만들고, 서버는 그 op를 검증·재생해 카드 상태를 갱신한다. 별도의 서버 학습 쓰기 서비스(`recordReview`·`undoLastReview`·`resetCard`·`setCardSuspended`·`buryStudyCards`)는 두지 않는다.
- `study.stats(ctx)`: MCP `get_stats`와 같은 계산. 오늘 요약과 지난 30일 기억률은 `[오늘 시작, 다음 날 시작)` 안의 로그만 포함한다(C 10절). 실제 기억률은 그 범위의 `review_log`에서 `state_before = Review`인 평가 중 `rating ≠ 1` 비율(C 10절). `study.setCardsSuspended(ctx, { cardIds, suspended })`도 중복 id를 한 번만 처리한다.

### media
- 업로드: 스트림을 `/data/media/tmp/<무작위>`에 쓰면서 SHA-256과 크기를 잰다 → 20MB 초과면 남은 요청 본문을 메모리에 쌓지 않고 드레인(adapter 스트림이 이미 `413`으로 오류 났으면 그 오류를 삼킴)한 뒤 임시 파일을 삭제하고 `413` → 해시가 요청 값과 다르면 `400` → 이미 `media` 행이 있으면 임시 파일을 지우고 성공 → 없으면 `data/media/<앞 2자>/<sha256>`로 `rename` 후 `media` 행 삽입(파일 이동은 트랜잭션 밖, 행 삽입은 그 뒤 트랜잭션). 스트림 오류 시 `reader.cancel()`을 부르지 않는다(adapter-node는 취소 시 소켓을 destroy한다).
- 허용 MIME은 이미지(`image/png`, `image/jpeg`, `image/webp`, `image/gif`)와 오디오(`audio/mpeg`, `audio/mp4`, `audio/ogg`, `audio/wav`, `audio/webm`)로 시작한다. 파일 앞부분 바이트로 형식을 확인하고, 요청의 `Content-Type`만 믿지 않는다. SVG는 스크립트를 품을 수 있으므로 받지 않는다.
- 다운로드: `Cache-Control: private, max-age=31536000, immutable`, `ETag: "<sha256>"`, `Content-Type`은 저장된 `mime`, `Content-Disposition: inline; filename="<sha256>"`(고정 파일명). 범위 요청(`Range`)은 오디오 탐색에 필요하므로 지원한다.

### import (`service/import`)
- `upload(file, query)`: 크기·행 수 확인 → `core/import`로 파싱·구분자 감지 → `import_job(status='previewed')` 저장. 원본 파일은 `/data/imports/<job_id>.csv`에 보관한다(실행·오류 CSV용). 응답은 열 목록·처음 20행 원문(`sample_rows`)·`suggested_mapping`이다. 필드 값 해석, 행별 오류, 예상 결과는 `preview`가 돌려준다(E 2절). 스트림이 10MB를 넘으면 남은 본문을 메모리에 쌓지 않고 드레인한 뒤 `payload_too_large`(413)를 던지며 `reader.cancel()`로 소켓을 끊지 않는다. 라우트는 `Content-Length > 10MB`를 본문 읽기 전에 `413`으로 거절한다.
- `preview(id, options)`: 저장된 원본을 옵션으로 다시 검증해 처음 20행·합계를 돌려준다(저장 상태는 `previewed` 유지, E 2절 형식).
- `run(id, options)`: 상태가 `done`이면 이전 결과를 그대로 돌려준다(E 2절 재전송 중복). 선택한 버전이 현재 버전과 다르면 `409`(D 5절). 한 트랜잭션에서 노트·카드·태그·`note_fts` 생성 → `status='done'`, `summary`, `error_rows`. 실패하면 전체 롤백.
- 임포트로 만든 행도 `server_seq`를 받아 다음 풀에서 기기로 간다.
- 보관한 원본 파일은 정리 작업(8절)이 30일 뒤 지운다.

### devices · tokens · audit · ops · export
- `devices.revoke`: `revoked_at` 설정과 `audit_log`. 그 기기의 세션은 지우지 않는다. 남겨 둔 세션으로 온 요청은 `hooks`가 `403`으로 거부하고(2절), 세션 정리 작업(8절)이 만료 뒤 지운다.
- `tokens.issue(ctx, { name, scopes, expiresAt? })`: 이름 앞뒤 공백 제거 1~100자, `scopes`는 `read`/`write`의 중복 없는 비어 있지 않은 배열, `expiresAt`은 있으면 미래 시각만 허용. 무작위 256비트 → base64url 원문을 발급 응답에만 한 번(응답에 `Cache-Control: no-store`) → `token_hash = sha256(원문)` 저장 → 같은 트랜잭션 `audit_log(token_issue)`. 원문·해시를 로그·감사에 남기지 않는다.
- `tokens.list(ctx)`: `token_hash`를 빼고 `{ id, name, scopes, created_at, expires_at, last_used_at, revoked_at }` 최신순. `tokens.revoke(ctx, id)`: 이미 폐기됐으면 기존 `revoked_at`을 유지하고 감사는 처음 폐기 때만 남긴다. 없으면 `not_found`.
- `audit.record(tx, ctx, action, targetIds, summary)`: 같은 트랜잭션에서 기록. 기록 대상·동작 이름은 E 5절 목록만. `audit.list(ctx, query)`: `actor`, `action`, `token_id`, `from`, `to` 필터와 `(created_at DESC, id DESC)` 복합 커서(`<created_at>:<id>`), `limit` 1~100(기본 50). 응답은 `{ items, next_cursor }`.
- `auth/bearer.ts`: `sha256(token)`으로 `api_token`을 찾아 폐기·만료를 거절하고, 성공 시 `last_used_at`을 60초 간격으로만 갱신한다. 반환한 `AuthInfo`의 `clientId`는 토큰 id, `scopes`는 저장 범위다. `/mcp` 경로만 이 검증을 쓰고 다른 API는 세션 쿠키만 본다.
- `ops.status({ dataDir })`: E 문서 2절 응답을 만든다. 마지막 일간 백업은 `readLastBackupInfo(dataDir)`(`service/sync/last-backup.ts`)가 `srs-YYYYMMDD.db` 중 mtime 최신 파일 하나의 mtime·size를 돌려주고 `pre-migrate-*.db`는 무시한다. `jobs/ops-state.ts`의 프로세스 메모리 상태(마지막 백업·정리 시도·실패 시각)와 용량 캐시를 합친다. `computeDiskUsage(dataDir)`는 `srs.db`·`srs.db-wal`·`srs.db-shm`, `/data/media` 파일, `/data/backups` 파일(마이그레이션 전 백업 포함) 크기 합계를 센다. 백업 작업이 끝날 때 계산해 `dataDir`별 캐시에 넣고, 캐시가 없으면 첫 `ops.status` 조회에서 한 번 계산해 넣는다(요청마다 다시 세지 않음). 응답에는 경로·파일 이름·카드 내용·토큰을 넣지 않는다.
- `exporter.stream({ db, now })`: E 문서 2절 `dims-export` `format_version: 1`을 `ReadableStream`으로 돌려준다. DB 파일이면 별도 읽기 전용 연결을 열어 `BEGIN` 읽기 트랜잭션 하나를 유지하고 표를 정해진 순서(`settings`, `deck`, `note_type`, `note_type_version`, `note`, `card`, `note_tag`, `review_log`, `review_undo`, `media`)로 각각 `iterate()`하며 약 64KB 청크로 `TextEncoder` 출력을 enqueue한다. 표 사이·행 사이 쉼표는 스트림 상태로 관리하고, 소비자가 취소하면 트랜잭션을 롤백하고 연결을 닫는다. 각 표는 명시한 열만 `snake_case` 객체로 매핑하며 JSON 열은 파싱해 값으로 넣는다. `session`·`api_token`·`device`·`schema_rejection`·`import_job`·`audit_log`·`server_sync_state`·`note_fts`는 쿼리하지 않는다. 라우트는 `Content-Type: application/json; charset=utf-8`, `Content-Disposition: attachment; filename="dims-export.json"`, `Cache-Control: no-store`만 붙인다.

## 6. MCP

- `routes/mcp/+server.ts`에서 `mcp-handler`의 `createMcpHandler`로 도구를 등록하고 `withMcpAuth`로 Bearer를 검증해 GET·POST로 내보낸다(E 3절). `mcp-handler` 2.5.0의 `registerTool`은 `inputSchema`에 `zod` 스키마를 받고 핸들러 두 번째 인자 `ctx.http.authInfo`로 인증 정보를 준다.
- Bearer 검증(`auth/bearer.ts`, `mcp/auth.ts`가 재노출): `sha256(token)`으로 `api_token` 조회 → 폐기·만료면 `401` → 성공 시 `last_used_at` 갱신(60초 간격으로 묶음) → `clientId = tokenId`, `scopes`를 `withMcpAuth`가 요청에 붙인다. 쿠키는 `/mcp`에서 보지 않는다.
- 도구 하나당 파일 하나(`server/mcp/tools/*.ts`): `list_note_types`, `get_note_type`, `list_decks`, `search_notes`, `get_note`, `get_stats`, `add_notes`, `update_note`, `create_deck`, `delete_notes`, `suspend_cards`. `ping`은 M5에서 제거한다.
- 각 도구는 `scope`(`read` | `write`)를 선언하고 공통 래퍼가 범위를 검사한다. `write` 토큰은 읽기 도구도 호출한다. `read` 토큰의 쓰기 도구 호출은 MCP 핸들러 바깥의 인증 래퍼가 요청 본문의 `tools/call` 도구 이름을 보고 HTTP `403` JSON 오류(E 2절 형식, `details.tool`, `details.required_scope`)로 끝낸다. 요청 본문이 JSON-RPC batch 배열이면 모든 `tools/call`을 각각 검사하고, 알 수 없는 도구 이름은 `write` 범위를 요구한다.
- 입력 스키마는 `shared/schema/mcp.ts`의 zod를 쓴다. 출력은 요약 텍스트(`content[0].text`)와 `structuredContent`를 함께 주고, 도구 오류는 `isError: true` + `structuredContent.error`다. 목록·검색 도구는 `cursor`(마지막 ID)로 다음 페이지를 안내한다(E 3절).
- 도구 진입점은 `ctx.actor = 'mcp'`, `ctx.tokenId = ctx.http?.authInfo?.clientId`, `ctx.now = Date.now()`로 서비스 함수만 호출한다. 규칙·검증·감사 기록은 서비스 계층에 둔다. `add_notes`의 `source_ref`에는 요청의 JSON-RPC id를 문자열로 남긴다.
- `mcp-handler`의 `withMcpAuth`는 검증된 `AuthInfo`를 `req.auth`에 붙인 뒤 내부 핸들러를 호출하므로, 그 안쪽에서 요청 본문을 복사해 모든 `tools/call`의 도구 범위를 먼저 검사한다.

## 7. 인증

- `auth/password.ts`: argon2id 검증만 한다(해시는 환경 변수 `ADMIN_PASSWORD_HASH`로만 들어옴, E 4절). `$argon2id$` 접두사가 없는 해시(예: `$argon2i$`·`$argon2d$`)는 검증 라이브러리를 호출하지 않고 거부하며, 서비스는 `500 internal` `Login is unavailable`로 응답한다(해시 본문은 로그에 남기지 않음). 비교 시간은 라이브러리의 상수 시간 비교에 맡긴다.
- `auth/lockout.ts`: 15분 창의 실패 시각 목록을 프로세스 메모리에 둔다. 5회 차면 15분 잠금, 잠금 중 시도는 검증하지 않고 `429`. 전역 잠금이다(E 4절). 재시작하면 초기화된다(E 4절).
- 로그인 성공: 기기를 정한다. 로그인 요청에 기존 `device_id`가 있고 그 기기가 존재하며 폐기되지 않았으면 그 기기를 이어 쓴다(세션 만료 뒤 재로그인, F 6절). 그 밖에는 기기 행을 새로 만든다(`id = uuidv7`, `name`은 User-Agent에서 만든 기본 이름, 나중에 P07에서 변경). 세션 토큰(256비트)을 만들어 `session`에 해시만 저장한다. 쿠키 이름은 `dims_session`이고 `HttpOnly; Secure; SameSite=Lax; Path=/`, 만료 30일. 응답은 `Cache-Control: no-store`로 본문에 `device_id`를 돌려준다. 기기는 이 값이 저장된 값과 다르면 아웃박스 처리를 사용자에게 묻는다(J 6절).
- 슬라이딩 만료: `resolveSession`이 `last_seen_at`이 하루 넘게 지났을 때만 `expires_at`을 연장하고 쿠키를 다시 보낸다(요청마다 쓰지 않기 위해).

## 8. 백그라운드 작업

`server/jobs/scheduler.ts`가 앱 프로세스 안에서 다음 실행 시각까지 `setTimeout`을 건다. 별도 cron 컨테이너는 두지 않는다(단일 프로세스, G 2절).

| 작업 | 시각 | 내용 |
|---|---|---|
| 백업 | 매일 `day_start_hour` + 30분, `settings.timezone` 기준(기본 04:30, G 3절) | `db.backup('/data/backups/srs-YYYYMMDD.db')` → 성공하면 보관 정책(일간 14·월간 12)대로 오래된 파일 삭제 → 용량 계산 → 정리 작업 실행 |
| 톰스톤 정리 | 백업 성공 직후만 | 30일 지난 소프트 삭제 행을 표별로 영구 삭제하고, 지운 행의 최대 `server_seq`로 `purged_through_seq` 갱신(한 트랜잭션). 실제 삭제한 노트의 `note_fts` 행은 id 집합으로 한 번에 지움. 30일 지난 임포트 원본 파일 삭제. 미디어 파일은 지우지 않음 |
| 세션 정리 | 하루 1회 | 만료된 `session` 행 삭제(동기화 대상이 아니므로 톰스톤 불필요) |

- `jobs/backup.ts`의 `runBackupJob({ db, dataDir, now })`: `settings.timezone`·`day_start_hour`로 `dayKey(now, timezone, dayStartHour)`를 구해 대상 `backups/srs-YYYYMMDD.db`를 정한다. 이미 있으면 `skipped`로 끝내고 백업·보관 정리·톰스톤 정리를 다시 하지 않는다. 없으면 `backups/` 임시 파일에 `db.backup(temp)`(better-sqlite3) 후 rename하고, G 3절 보관 규칙(최신 일간 14 + 최근 12개 완료 월의 마지막 일간)으로 오래된 `srs-YYYYMMDD.db`만 지운 뒤 용량을 캐시에 넣고 백업 성공을 기록한 다음 `runPurgeJob`을 호출한다. 백업 성공 뒤 `runPurgeJob`만 실패하면 백업 성공·`last_backup_error_at = null`을 유지하고 정리 실패 상태만 남기며, `PurgeJobError`로 구분해 스케줄러가 `purge_failed`로 로그하게 한다. `pre-migrate-*.db`는 절대 지우지 않는다. 날짜·시각 계산은 `core/time`의 `dayKey`·`nextLocalTime`에 `now`를 넘겨 쓰며 작업 함수는 시계를 직접 읽지 않는다.
- `jobs/purge.ts`의 `runPurgeJob({ db, dataDir, now })`: `cutoff = now - 30 * 24 * 60 * 60 * 1000`. 한 트랜잭션에서 `deleted_at IS NOT NULL AND deleted_at <= cutoff`인 `note_tag` → `card` → 삭제 가능한 `note` → 삭제 가능한 `deck` 순으로 영구 삭제한다(외래 키 위반 방지). `note`는 `card`·`note_tag` 중 남은 자식 행이 없을 때만(`NOT EXISTS`, 자식 삭제 직후 판정), `deck`은 `note`·`card` 중 남은 자식 행이 없을 때만 같은 트랜잭션에서 판정해 삭제한다. 각 삭제는 `RETURNING`으로 실제로 삭제한 행을 받아 카운트와 `server_seq` 최댓값을 계산하고, 선택 조건과 삭제 조건이 어긋나지 않게 한다. 실제 삭제한 `note`가 있으면 그 id 집합으로 `note_fts`에서 한 번만 지운다(노트 id마다 `DELETE`를 반복하지 않는다. `note_id`가 인덱스되지 않은 FTS5 표라 반복 삭제는 매번 전체를 훑는다). `server_sync_state.purged_through_seq = max(기존 값, 실제 삭제한 행의 최대 server_seq)`를 갱신한다(실제 삭제한 행이 없으면 그대로). `review_log`·`review_undo`·`audit_log`·`media`·`session`·`api_token`·`device` 행은 지우지 않는다. 트랜잭션 밖에서 `import_job.created_at <= cutoff`인 작업의 `imports/<job id>.csv` 원본 파일만 지운다(`import_job` 행은 남김). 미디어 파일은 지우지 않는다.
- `jobs/ops-state.ts`: `dataDir`별로 마지막 백업 시도·성공·실패 시각, 마지막 정리 성공·실패 시각, 용량 캐시를 모듈 메모리에 둔다. 백업/정리 성공은 실패 시각을 `null`로 지우고 실패는 현재 시각을 기록한다. 테스트용 초기화 함수를 둔다.
- `jobs/scheduler.ts`: `init`에서 `startJobSchedulerOnce(opened, DATA_DIR)`로 한 번만 등록한다. `createJobScheduler({ db, dataDir, clock?, setTimeout?, clearTimeout?, logError? })`가 타이머 본체이며 테스트는 가짜 타이머를 주입한다. 예약 시각은 현재 설정을 읽어 `nextLocalTime(now, timezone, dayStartHour, 30)`으로 계산한다. 시작 시 `readLastBackupAt`이 `null`이거나 `now - lastBackupAt > 24h`이면 지연 없이 비동기로 한 번 실행하고(그 밖에는 다음 예약까지 기다림), 실행 뒤 다시 다음 예약을 건다. 매 타이머 실행은 만료된 `session` 행(`expires_at <= now`)도 정리한다. `runBackupJob`이 백업 단계에서 던진 오류는 잡아 `logError`로 `{ t, level: "error", job: "backup", code: "backup_failed", stack }`만 로그(오류 메시지·카드 내용·토큰 없음)하고 1시간 뒤 재시도하며, 연속 3회 실패하면 실패 횟수를 초기화하고 다음 정규 시각으로 돌아간다. 백업은 성공하고 정리만 실패(`PurgeJobError`)하면 `{ t, level: "error", job: "purge", code: "purge_failed", stack }`로 로그하고 백업 실패로 세거나 재시도하지 않으며 다음 정규 예약을 건다. `stop()` 뒤에는 타이머와 재시도를 걸지 않는다. 앱을 종료하지 않는다. 실행 중인 주기 작업(시작 직후·타이머·재시도 포함)은 추적해 `waitForRunning()`으로 기다릴 수 있다. 실패하면 정리하지 않는다.
- `jobs/shutdown.ts`: `init`에서 `registerGracefulShutdown`으로 `sveltekit:shutdown` 리스너를 한 번 등록한다. adapter-node가 HTTP 연결을 모두 닫은 뒤 이 이벤트를 보내면 `createGracefulShutdownHandler`가 ① 스케줄러를 멈춰 새 작업 예약·재시도를 막고 ② 진행 중 작업(`waitForRunning()`)이 있으면 끝날 때까지 최대 10초 기다리며(초과 시 포기) ③ SQLite를 닫고(`db/client.ts`의 `closeDatabaseConnection`, `PRAGMA wal_checkpoint(TRUNCATE)` 뒤 close) ④ `releaseAppLock(dataDir)`으로 자기 pid 락만 지우고 ⑤ 종료 코드 0으로 프로세스를 끝낸다. 호출이 겹치면 같은 실행 약속을 돌려줘 한 번만 정리한다. DB 닫기·락 해제 오류는 메시지 없이 `{ t, level: "error", job: "shutdown", code, stack }`으로 로그하고 나머지 정리와 종료 코드 0은 계속 진행한다.
- 앱 시작 시 `initializeDatabase`가 `DATA_DIR/app.lock`에 `{ "pid": <process.pid>, "started_at": <now>, "hostname": <os.hostname()> }`를 원자적으로 쓰고 `process` exit에서 지운다. `releaseAppLock`은 현재 락의 pid가 `process.pid`일 때만 지우므로 다른 pid가 쓴 락·읽을 수 없는 락은 남긴다. 정상 종료에서는 `jobs/shutdown.ts`가 DB를 닫은 뒤 락을 지우고, 비정상 종료에서는 `exit` 훅이 락만 지운다. 이 파일은 복원 스크립트가 앱 실행 중 여부를 확인하는 데만 쓴다(단일 프로세스 전제).
- 복원은 앱 밖 작업이다(G 3절): `scripts/restore-backup.mjs <백업 파일> [--force-stale-lock]`은 `DATA_DIR`(기본 `/data`)의 `app.lock`을 확인한다. 락의 `hostname`이 현재 호스트와 같으면 pid로 판단해 살아 있으면 `--force-stale-lock`이 있어도 거부하고 죽은 pid면 진행한다. `hostname`이 다르거나 없는 구버전 락은 pid로 판단하지 않고 기본은 거부하며, `--force-stale-lock`이 있으면 통과시킨다. 거부 메시지는 다른 호스트/컨테이너에서 만든 락임을 알리고 앱 정지 확인 후 `--force-stale-lock`으로 다시 실행하거나 `app.lock`을 지우라고 안내한다. 백업 파일은 원래 경로에서 열면 WAL 모드일 때 `backups/`에 `-shm`·`-wal` 보조 파일이 생기므로 임시 디렉터리에 복사한 사본을 읽기 전용으로 열어(임시 디렉터리는 검사 뒤 지운다) `PRAGMA quick_check`가 `ok`인지, `__drizzle_migrations`·`server_sync_state`·`settings` 표가 있는지, `__drizzle_migrations`의 최대 `created_at`이 `drizzle/meta/_journal.json`의 알려진 `when` 중 하나이면서 최신 값 이하인지 확인한다. 통과하면 대상 디렉터리에 임시 사본을 만들어 `server_sync_state`(`id='singleton'`)의 `epoch`를 다른 새 UUID로 바꾸고, 기존 `srs.db`가 있으면 `srs.db.bak`으로, `-wal`·`-shm`가 있으면 `srs.db.bak-wal`·`srs.db.bak-shm`으로 옮긴 뒤 임시 사본을 `srs.db`로 rename한다. 중간 실패 시 기존 파일을 건드리지 않거나 남은 임시 파일을 지우고 0 아닌 종료 코드로 끝난다. 앱 시작 시 자동 복원은 하지 않는다.

## 9. 로그·관찰

- `http/log.ts`: `handle`이 요청 완료 시 `logRequest`로 `{ t, level, method, path, status, duration_ms }` 한 줄 JSON을 stdout에 남긴다. `t`는 UTC 밀리초(`Date.now()`), `level`은 `status < 500`이면 `'info'`·`500` 이상이면 `'error'`, `path`는 `event.url.pathname`(쿼리 문자열 제외)이다. `/healthz` 요청은 남기지 않는다. `method`·`path`·`status`·`duration_ms`만 넘기므로 쿼리 문자열·헤더·본문·쿠키·토큰·카드 내용·파일명이 로그에 들어가지 않는다.
- `handleError`는 `kind = 'unknown'`인 예외만 `logServerError`로 `{ t, level: 'error', name, stack }`을 stderr에 남긴다. `name`은 오류 이름, `stack`은 V8 스택에서 메시지 첫 줄을 뺀 `at …` 프레임만이다. 요청 본문, 카드 내용, 토큰, 쿠키, 미디어 메타데이터는 어떤 단계에서도 로그에 넣지 않는다(G 5절).
- `/healthz`: `SELECT 1` 성공 여부만 `200`/`503`으로.

## 10. 설정값

| 환경 변수 | 쓰는 곳 | 비고 |
|---|---|---|
| `ADMIN_PASSWORD_HASH` | `auth/password.ts` | argon2id 해시 문자열. 없으면 시작하지 않음 |
| `ORIGIN` 또는 `paths.origin` | adapter-node, CSRF | 하나만 설정(A 2절) |
| `PORT`, `HOST`, `BODY_SIZE_LIMIT`, `SHUTDOWN_TIMEOUT` | adapter-node | G 2절 값. `SHUTDOWN_TIMEOUT`은 compose에서 5초(진행 중 HTTP 요청 대기), 기본값 30초는 Docker `stop_grace_period` 20초를 넘으므로 쓰지 않는다 |
| `DATA_DIR` | `db/client.ts`, media, backups | 기본 `/data`. 테스트는 임시 디렉터리 |

환경 변수는 `$app/env/private`로 읽는다(A 2절). 프로토콜 번호(`2`, F 4절)와 미디어·임포트 한도는 `shared/limits.ts` 상수로 두고 서버·클라이언트가 같이 쓴다.

## 11. 테스트 배치

A 8절 전략을 파일 위치로 나눈다. 실행 명령은 M0에서 `package.json` 스크립트가 생기면 AGENTS.md에 적는다. 골든 파일은 `UPDATE_GOLDEN=1 npx vitest run`으로만 갱신하고 플래그 없이 재실행해 비교를 통과시킨다.

| 대상 | 종류 | 위치 | 근거 목록 |
|---|---|---|---|
| `core/scheduler`, `core/queue`, `core/time` | 단위(Vitest) | `src/lib/core/**/*.test.ts` | C 11절 1~11 |
| `core/cardgen`, `core/render`, `core/notetype` | 단위·골든 | 같은 위치, 골든 파일은 `__golden__/` | D 6절 |
| `core/import` | 단위 | 같은 위치 | D 6절 임포트 |
| `core/text` 검색 정규화 | 단위 | 같은 위치 | E 6절 "서버와 브라우저에서 같은 노트" |
| `server/service/*` | 통합(임시 SQLite 파일) | `src/lib/server/**/*.test.ts` | E 6절, F 8절 서버 쪽 |
| 동기화 두 기기 시나리오 | 통합 | `src/lib/server/service/sync/*.scenario.test.ts` | F 8절 1~5, 8, 10, 12, 18, 19 |
| MCP 도구 | 서비스 단위 + `scripts/mcp-check.ts` 프로토콜 점검 + MCP Inspector 수동 | | E 6절 |

- 통합 테스트는 테스트마다 새 임시 DB에 마이그레이션을 적용해 시작한다. 실제 홈서버 데이터는 쓰지 않는다(AGENTS.md).
- 시각과 시간대, 하루 시작은 테스트마다 명시한다. 문서의 예시 값(`Asia/Tokyo` 등)을 고정값으로 복사하지 않는다.

## 12. 결정 기록

이 문서를 쓰면서 찾은 미정 항목이다. 모두 결정해 기준 문서에 반영했다(A 문서 9절 2026-12-14 기록).

| # | 항목 | 결정 | 반영 문서 |
|---|---|---|---|
| 1 | 검색 색인 표 `note_fts` | 서버 전용 파생 표. 동기화·풀·내보내기 대상 아님 | B `note_fts`, E 2절 |
| 2 | `server_seq` 카운터 위치 | `server_sync_state.last_seq` | B 1절, `server_sync_state` |
| 3 | 백업 시각 | `settings.timezone` 기준 `day_start_hour` + 30분(기본 04:30) | G 3절 |
| 4 | 웹 UI "삭제 확정"의 감사 기록 | 직전 `status = pending_delete`인 노트의 삭제를 삭제 확정으로 보고 `actor = 'ui'`로 기록 | E 5절 |
| 5 | 로그인 잠금 상태 보관 | 프로세스 메모리, 재시작 시 초기화 | E 4절 |
| 6 | 재로그인 시 기기 유지 | 로그인 요청에 기존 `device_id`를 보내 이어 씀. 폐기된 기기면 새 기기 | E 4절, F 6절 |
| 7 | 허용 미디어 형식 | 5절 media 목록. 파일 앞부분 바이트로 확인, SVG 제외 | D 4절 |
| 8 | M5 MCP API·도구 계약 | 웹 API는 `/api/v1/mcp-tokens`, `/api/v1/audit`, `/api/v1/review/notes/:id/{approve,reject,confirm-delete,cancel-delete}`. AI 검토만 서버 직접 쓰기 예외로 추가하고 결과는 `server_seq`로 풀에 전달. 토큰은 `scopes` 배열(`write`가 `read` 포함), 마지막 사용 시각은 60초 단위 갱신, 도구 범위 위반은 HTTP 403 JSON, 목록·검색 커서는 마지막 ID. 감사 동작 이름은 E 5절 목록으로 고정 | A, E, I |
