# Dims · A. 범위·아키텍처·로드맵

Dims는 개인용 간격 반복(SRS) 학습 웹 앱이다. 이 문서는 설계 문서 8종(A~H) 중 A로, 다른 문서의 전제가 되는 범위, 기술 스택, 모듈 구조, 개발 순서를 정의한다. I·J는 A~H의 규칙을 코드로 옮기는 방법을 적은 구현 상세 문서이며, 내용이 어긋나면 A~H가 우선한다.

| 문서 | 내용 |
|---|---|
| A | 범위·아키텍처·로드맵 (이 문서) |
| B | 데이터 모델 |
| C | 학습 규칙 |
| D | 콘텐츠·임포트 |
| E | API·MCP·인증 |
| F | 동기화·오프라인 |
| G | UI·배포·운영 |
| H | 화면 설계 (화면 목록과 상세의 기준) |
| I | 백엔드 구현 상세 (공용 `core`, 서버 DB·서비스·API·MCP·작업) |
| J | 프론트엔드 구현 상세 (IndexedDB 사본, 동기화 클라이언트, 화면 상태, 카드 렌더링, 테마, 서비스 워커) |

## 1. 목적과 범위

### 목적
- FSRS 스케줄러 기반의 심플한 개인용 간격 반복 웹 앱을 만든다.
- Claude 등 AI 클라이언트가 MCP로 카드를 만들고 삭제를 제안할 수 있게 하되, 추가(`draft`)와 삭제(`pending_delete`) 모두 사람이 최종 검토한다.
- 홈서버에서 24시간 운영하고, 폰과 PC에서 오프라인으로도 학습과 편집을 이어 갈 수 있게 한다.

### 전제
- 사용자는 1명이다. 다중 사용자, 공유 덱, 권한 체계는 만들지 않는다.
- 기존 Anki와의 호환(`.apkg`, AnkiWeb 동기화, Anki 템플릿 문법, Anki 텍스트 헤더)은 목표가 아니다. 사용자 정의 유형의 HTML/CSS 템플릿은 Dims 자체 문법으로 지원한다(D 문서 1절). Anki 코드를 쓰지 않으므로 AGPL 의무도 없다.
- 1인 사용자의 단순한 운영을 우선한다. 기본 4종과 사용자 정의 노트 유형, `그룹 + 덱` 2단계 구조, 전역 학습 설정 1개로 복잡도를 최소화한다.

### 포함 / 제외

| 구분 | 포함 (MVP~1차) | 후순위 |
|---|---|---|
| 학습 | FSRS-7 복습, 신규·복습 한도, 보류, 형제 매장, 거머리, 되돌리기, 기억 초기화 | 시뮬레이터, 파라미터 최적화, Easy Days, 검색 기반 임시 세션 |
| 콘텐츠 | 필드·카드 템플릿 편집(블록 방식, 사용자 정의 유형의 HTML/CSS 방식), 기본 4종(`basic`, `reversed`, `cloze`, `type`), Markdown + 정제 렌더링, 태그, 2단계 덱(`그룹 + 덱`), 이미지·오디오 첨부 | 템플릿 안 스크립트, 이미지 가리기, 후리가나 필터, TTS |
| 임포트 | CSV/TSV(자동 구분자 감지, 컬럼 매핑, 미리보기, 중복 건너뛰기) | CSV 내보내기, `.apkg`, Anki 헤더 지시어, 임포트 되돌리기 |
| AI 연동 | MCP 서버(Bearer 토큰), AI 추가(`draft`)·삭제(`pending_delete`) 검토 흐름 | OAuth 2.1(ChatGPT), BYOK, 이미지·음성 생성, 공개 REST API |
| 기기 | PWA(폰·PC), 오프라인 학습·편집, 단일 경로 동기화 | 네이티브 앱 래핑 |

## 2. 기술 스택

2026-12-13 기준 npm 최신 안정판으로 확인한 버전이다. 시작 시점에 `package.json`에 고정한다.

| 영역 | 선택 | 버전 기준 | 근거 |
|---|---|---|---|
| 런타임 | Node.js 24 LTS | ≥ 24 | ts-fsrs 6이 Node 24 이상을 요구 ([ts-fsrs 빠른 시작](https://open-spaced-repetition.github.io/ts-fsrs/ja-JP/guide/quick-start.md)). SvelteKit 3은 22.17 이상 ([SvelteKit 3 이전 가이드](https://svelte.dev/docs/kit/migrating-to-sveltekit-3.md)) |
| 언어 | TypeScript | ≥ 6 | SvelteKit 3 최소 요건 |
| 프레임워크 | SvelteKit 3 + `@sveltejs/adapter-node` 6 | 3.x·6.x 최신 패치 | 2026-10-01 안정판 출시 ([SvelteKit 3 발표](https://svelte.dev/blog/sveltekit-3-is-here)). 보안 수정이 이어지므로 최신 패치를 유지 |
| DB | SQLite + `better-sqlite3` 13 + `drizzle-orm` 0.45 / `drizzle-kit` 0.31 | 안정판 고정 | Drizzle 1.0은 아직 rc이므로 사용하지 않음. M0에서 드라이버 조합 동작 확인 |
| 스케줄러 | `ts-fsrs` 6 (FSRS-7 모델) | 6.0.x | C 문서 |
| MCP | `@modelcontextprotocol/server` 2.x + `mcp-handler` 2.x + `zod` 4 | 2.5.x | [mcp-handler](https://github.com/vercel-labs/mcp-handler) |
| Markdown·정제 | `marked` + `DOMPurify` 3 | 최신 안정판 / 3.5.x | D 문서 |
| 비밀번호 해시 | argon2id (`@node-rs/argon2` 등) | 최신 안정판 | E 문서 |
| CSV 파서 | PapaParse | 최신 안정판 | D 문서 |
| 클라이언트 저장소 | IndexedDB + Dexie | 최신 안정판 | F 문서 |
| 테스트 | Vitest, Playwright | | 8절 |

### SvelteKit 3에서 달라진 점 (구현 시 주의)
[SvelteKit 3 이전 가이드](https://svelte.dev/docs/kit/migrating-to-sveltekit-3.md) 기준이다. 이전 대화와 대부분의 블로그 자료는 SvelteKit 2 기준이므로 아래를 따른다.
- 설정은 `svelte.config.js`가 아니라 `vite.config.ts`의 `sveltekit({...})` 플러그인 옵션에 둔다.
- `$lib` 별칭이 없어지고 `package.json`의 `imports`에 선언하는 `#lib`를 쓴다. 가져올 때 확장자(`.js`/`.ts`)를 붙인다.
- `$app/environment`는 `$app/env`로 바뀌었다. 환경 변수는 `$app/env/private`, `$app/env/public`을 쓴다.
- 서비스 워커는 `$service-worker` 대신 `$app/manifest`, `$app/env`, `$app/service-worker`를 쓴다. 파일은 `src/service-worker/index.ts`와 별도 `tsconfig.json`으로 둔다(F 문서).
- 공개 주소는 `paths.origin` 옵션이 adapter-node의 `ORIGIN` 환경 변수보다 우선한다. 둘 중 하나로만 설정한다.
- 응답 헬퍼 `json()`·`text()`는 폐기 예정이므로 `Response.json()`을 쓴다.
- 이름에 `server`가 들어간 모든 파일·디렉터리가 서버 전용이 된다. 브라우저에서도 실행하는 `core`에는 이런 이름을 쓰지 않는다.

## 3. 아키텍처

```
[폰/PC 브라우저(PWA)]          [Claude 등 MCP 클라이언트]
  UI ─ core ─ IndexedDB             │ HTTPS (MCP, Bearer)
   │ sync(push/pull)                │
   └──────── HTTPS ── 터널 ── SvelteKit(Node) ──────┘
                                ├ routes(UI·form action, /api/v1/auth·sync·media·imports·devices·tokens·audit·ops·export, /media/:sha256, /mcp)
                                ├ service 계층
                                ├ core (공용)
                                └ SQLite + media/
```

### 계층 규칙
1. `core`: 순수 TypeScript. 스케줄링, 큐 계산, 기본·사용자 정의 카드 생성, Markdown/클로즈/입력형 렌더링(HTML 정제는 브라우저가 담당, D 문서 4절), CSV 해석을 담는다. Node API, SvelteKit 모듈, DB 드라이버를 가져오지 않는다. 서버와 브라우저가 같은 코드를 실행한다.
2. 저장소 인터페이스: `core`는 `NoteRepo`, `CardRepo`, `ReviewLogRepo` 같은 인터페이스만 안다. 서버는 SQLite 구현, 브라우저는 IndexedDB 구현을 쓴다.
3. `service`(서버): 트랜잭션, 감사 로그, 권한 검사를 맡는다. 동기화 수신, MCP, 온라인 전용 기능의 API·form action이 모두 이 계층을 거친다. 진입점별로 비즈니스 로직을 따로 만들지 않는다.
4. 진입점: `routes/`의 페이지와 서버 라우트는 입력 검증(zod)과 응답 변환만 한다.
5. 쓰기 경로는 하나: 학습, 노트, 덱, 태그, 설정의 쓰기는 온라인이어도 항상 "로컬 사본 + 아웃박스 → 동기화"로 서버에 간다(F 문서). 웹 UI가 이 데이터를 서버에 직접 쓰는 별도 API는 만들지 않는다. 같은 규칙을 두 경로로 구현하고 테스트하는 일을 없애기 위해서다.

### 디렉터리 구조

```
src/
  lib/
    core/            ids/, time/, scheduler/, queue/, cardgen/, notetype/, render/, import/, text/
    shared/          zod 스키마, 타입, 오류 코드, 한도 (MCP·sync·API·form action 공용)
    client/          IndexedDB 저장소, 로컬 쓰기·outbox, sync 클라이언트, 미디어 캐시
    ui/              컴포넌트, 화면 상태, tokens.css
    server/
      db/            schema.ts, client.ts, migrations/
      repo/          SQLite 저장소 구현
      service/       auth, sync, notes, notetypes, decks, study, media, import, devices, tokens, audit, ops, export, search
      mcp/           도구 정의
      auth/          세션, Bearer 토큰, 로그인 잠금
      jobs/          백업, 톰스톤 정리
      http/          오류 응답, 로그
  routes/
    login/           로그인 (P01, form action)
    (local)/         오프라인 가능 화면. ssr = false, 서버 load 없음 (H 문서 8절)
    (online)/        온라인 전용 화면. +page.server.ts의 load·form action
    api/v1/          auth/, sync/(push, pull), media/, imports/, devices/, tokens/, audit/, ops/, export/
    media/[sha256]/+server.ts   미디어 다운로드
    mcp/+server.ts   MCP 엔드포인트
    healthz/         헬스체크
  service-worker/    index.ts, tsconfig.json
```

파일 단위 배치는 I 문서 1절(서버·`core`)과 J 문서 1절(클라이언트·`ui`)에 있다.

## 4. 품질 요건

| 항목 | 기준 |
|---|---|
| 데이터 보존 | 복습 로그는 추가 전용. MCP 삭제는 `pending_delete`로 사람이 최종 확인. 소프트 삭제 톰스톤은 30일 보관 후 백업 직후 정리 |
| 성능 | 카드 5만 장 기준 오늘 큐 계산 200ms 이하(서버·브라우저), 평가 후 다음 카드 표시 100ms 이하. 단 **온라인 홈 요약 첫 표시는 500ms 이하**로 한다(2026-12-16 결정, 아래 9절 기록) |
| 오프라인 | 인터넷 없이 오늘 복습, 노트 추가·수정·삭제, 미디어 첨부, 설정 변경 가능 (F 문서) |
| 보안 | 외부 공개 엔드포인트는 모두 인증 필요. 카드 렌더링은 DOMPurify로 엄격히 정제하고, HTML/CSS 템플릿은 Shadow DOM으로 격리 |
| 복구 | 매일 백업, 복구 절차 문서화와 분기 1회 복구 연습 (G 문서) |
| 접근성 | 키보드만으로 학습 가능, 폰 한 손 조작 |

## 5. 로드맵

각 단계는 완료 기준을 만족해야 다음으로 넘어간다.

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| M0 기반 | 프로젝트 생성, adapter-node, Drizzle 스키마와 마이그레이션, `ping` MCP 도구. 라이브러리 조합 시험(SvelteKit 3 + mcp-handler + MCP SDK v2, ts-fsrs 6, Drizzle 0.45 + better-sqlite3 13, `(local)` 경로 묶음에서 네트워크를 끊은 뒤 화면 이동, 폰의 사설 HTTPS 접속에서 `crypto.subtle` 동작) | MCP Inspector로 `tools/list` 성공, `npm run build && node build` 실행, 시험 항목 모두 동작 |
| M1 학습 코어·렌더링 | 기본·사용자 정의 노트·카드 생성, Markdown+DOMPurify 렌더링(클로즈·입력형 diff 포함), ts-fsrs 6 연동, 오늘 큐, 복습 로그, 되돌리기, 형제 매장, 거머리 | C 문서 11절 및 D 문서 6절 테스트 통과, XSS 테스트 통과 |
| M2 로컬 저장소·동기화 | IndexedDB 전체 사본, 아웃박스, 미디어 업로드·푸시·풀, LWW·복습 재생·덱 이름 충돌(` (2)`), 건수 확인 | F 문서 8절 테스트 통과(오프라인은 네트워크 차단으로 흉내) |
| M3 웹 UI | 로그인, 홈(그룹+덱·오늘 요약·30일 기억률), 학습, 노트 유형·필드·템플릿 관리(블록·HTML/CSS), 노트 목록·편집·AI 검토, 설정(학습·기기) | 폰·PC에서 한 사이클 학습, 두 기기 사이 동기화 |
| M4 임포트 | CSV/TSV 파싱, 컬럼 매핑, 미리보기, 실행 | 샘플 CSV/TSV 파일 임포트 및 중복 건너뛰기 확인 |
| M5 MCP | MCP 도구, `draft`·`pending_delete` 검토 흐름, Bearer 토큰 인증, 활동 기록 | Claude Code와 MCP Inspector에서 카드 생성·삭제 제안 후 웹 UI 검토 확인 |
| M6 배포·PWA | Docker Compose, 터널, 백업·정리, 서비스 워커 앱 셸 캐시, 설치·지속 저장 안내 | 재부팅 후 자동 복구, 백업 복구 연습 성공, 비행기 모드에서 앱 실행·학습, claude.ai 커스텀 커넥터에서 카드 생성 |
| 후순위 | OAuth 2.1(ChatGPT), 상세 통계 차트·히트맵, 파라미터 최적화, BYOK 미디어 생성, 이미지 가리기 | |

M5까지는 로컬에서 검증하고, M6에서 처음 외부에 공개한다. 인증 없는 상태로 인터넷에 노출되는 구간을 만들지 않기 위해서다.

M2부터 폰으로 시험할 때는 Tailscale Serve 같은 사설 HTTPS 주소로 접속한다. 기기에서 하는 sha256·UUIDv5 계산(`crypto.subtle`)과 지속 저장 요청은 HTTPS나 localhost에서만 동작해서, LAN의 http 주소로 붙이면 미디어 첨부와 노트 추가가 실패하기 때문이다. 사설망 안의 주소라 위의 공개 원칙과 충돌하지 않는다.

동기화(M2)를 웹 UI(M3)보다 먼저 두는 이유: 쓰기 경로를 하나로 정했으므로(3절 규칙 5) 화면은 처음부터 로컬 사본과 아웃박스 위에서 만든다. 나중에 오프라인을 붙이면 화면의 데이터 접근을 다시 짜야 한다. 서비스 워커처럼 앱을 오프라인에서 여는 기능은 화면 구조와 무관하므로 M6에 둔다.

## 6. 후순위 기능을 위한 확장 지점
- 미디어 테이블(`sha256` 기준 불변 저장)과 필드 안의 미디어 참조 방식(D 문서)을 지금 정해 두면, 나중에 생성 이미지·음성도 같은 경로로 들어간다.
- AI 호출 계층(`server/ai/`)은 아직 만들지 않는다. MCP, 동기화 수신, API·form action이 `service`만 호출하도록 지키면 나중에 추가해도 구조가 바뀌지 않는다.

## 7. 위험과 대응

| 위험 | 대응 |
|---|---|
| ts-fsrs v6 API가 v5와 크게 다름(`defineScheduler`, FSRS-7) | 처음부터 v6 API만 사용. 레거시 `fsrs()` 금지 ([ts-fsrs 이전 가이드](https://open-spaced-repetition.github.io/ts-fsrs/ja-JP/guide/migration.md)) |
| SvelteKit 3 자료 부족 | 공식 문서와 `llms.txt` 기준으로 작성, 블로그 예제는 v2 여부 확인 |
| 홈서버 장애 | 오프라인 학습으로 학습 중단을 막고, 백업과 자동 재시작으로 복구 |
| 노트 콘텐츠 XSS | Markdown 변환 결과를 DOMPurify로 엄격히 정제 (D 문서 4절) |
| 사용자 HTML/CSS가 앱 화면을 가리거나 외부로 요청 | 템플릿 HTML 정제, CSS 정제(외부 `url()`·`@import` 제거), Shadow DOM 격리와 `contain`, CSP(G 문서 6절) |

## 8. 테스트 전략
- 단위(Vitest): `core` 전체. 스케줄러와 큐는 고정 시각(`now`)으로 재현 가능한 테스트를 쓴다. 기본·사용자 정의 카드 생성과 Markdown/클로즈/입력형 렌더링은 골든 테스트를 둔다.
- 통합: `service` 계층을 임시 SQLite 파일로 테스트한다. 동기화는 기기 2대를 흉내 낸 시나리오 테스트를 둔다.
- 클라이언트: 아웃박스·푸시·풀·복구 로직(`client`)은 Vitest에서 IndexedDB 대체 구현(예: `fake-indexeddb`)으로 단위 테스트한다. 어떤 구현을 개발 의존성으로 넣을지는 M2 시작 때 확정한다.
- E2E(Playwright): 학습 한 사이클, AI 검토(`draft`·`pending_delete`), 임포트, 오프라인 전환(네트워크 차단) 시나리오를 세로 폰(360×800)·데스크톱(1280×800) 뷰포트에서 실행한다. 가로 폰(844×390)과 태블릿 폭(768px)은 홈·학습·노트 목록의 가로 넘침과 패널 전환을 확인하는 최소 시나리오만 전용 프로젝트로 실행한다. E2E는 `waitForTimeout` 같은 고정 대기 대신 조건 기반 대기(`expect`·`expect.poll`·로컬 사본/서버 상태 폴링)을 쓰고, 설정을 바꾸는 테스트는 앞뒤로 서버 설정을 초기화해 다른 테스트에 새지 않게 격리한다.
- 서비스 워커 업데이트 E2E: 실제 두 빌드(버전 A·B)의 전환은 기본 `npm run test:e2e` 실행 시간을 늘리지 않도록 별도 `npm run test:e2e:sw`(`playwright.sw.config.ts`, `tests/e2e/sw-update.spec.ts`)로 분리한다. 이 스크립트는 `DIMS_BUILD_VERSION` 환경변수로 빌드 버전을 고정한 두 빌드를 임시 디렉터리에 만들고, 임시 `DATA_DIR`와 별도 포트(기본 4202, `E2E_PORT`로 지정)에서 서버를 A→B로 교체해 오프라인 셸 진입, B 감지 후 `waiting`, C2 배너, `SKIP_WAITING` 뒤 `controllerchange`·새 버전 활성, 옛 `dims-shell-<A>` 캐시 삭제와 `dims-shell-<B>` 생성, 자동 `skipWaiting` 없음, IndexedDB 로컬 사본·미전송 아웃박스 보존을 확인한다. 기본 `test:e2e` 프로젝트는 이 spec을 `testIgnore`로 제외한다. CI 포함 여부는 소요 시간과 안정성 측정 뒤 정한다.
- Chromium 외 브라우저 CSS 정제·격리 E2E: 기본 `npm run test:e2e` 실행 시간을 늘리지 않도록 별도 `npm run test:e2e:browsers`(`playwright.browsers.config.ts`, `tests/e2e/css-containment.spec.ts`)로 분리해 Playwright Firefox·WebKit에서 containment 우회·문법 균형·URL 정제를 확인한다. 별도 포트 기본 4203을 쓰며 firefox·webkit 바이너리 설치가 전제다.
- MCP: MCP Inspector로 수동 확인하고, 도구 핸들러는 `service` 단위 테스트로 덮는다. 추가로 `npx tsx scripts/mcp-check.ts`(`docs/E` 6절)가 임시 서버에서 `/mcp` 인증·범위·도구 11종·감사·로그를 프로토콜 수준으로 점검한다(CI 미연결, Inspector 실연결 대체 아님).
- 성능 측정 절차: 5만 장 규모 합성 데이터셋(20덱·3그룹, `basic` 4만 + `reversed` 5천 = 노트 4.5만·카드 5만, 태그 200종 노트당 0~3개, `review_log` 10만 건, 오늘 만기 복습 약 2천 장, 신규·학습·복습·재학습 혼합, 소량의 미디어 참조, 합성 텍스트)을 임시 `DATA_DIR`에 결정적으로 시드한다. 두 스크립트 모두 `npm run build` 뒤 실행한다. 서버 측정은 `npx tsx scripts/perf/server.ts`(빌드한 앱을 임시 `DATA_DIR`에서 HTTP로 띄워 풀·푸시·`GET /api/v1/export`를 측정하고, 임시 SQLite에서 큐·검색·백업·퍼지·마이그레이션 시간과 RSS를 측정한 뒤 디렉터리를 정리), 브라우저 측정은 `npx tsx scripts/perf/browser.ts`(임시 `DATA_DIR`와 4200대 포트로 빌드한 앱을 띄우고 Playwright Chromium·IndexedDB로 최초 로그인·홈·학습·노트 목록·오프라인을 측정)로 실행한다. 두 스크립트는 `PERF_RUNS`(기본 3회, 워밍업 별도)·`PERF_PORT`·`PERF_NOW` 환경 변수를 받으며 CI에는 연결하지 않고 운영 데이터를 사용하지 않는다. 데이터셋 정의는 `scripts/perf/dataset.ts`, 측정 결과 보고에는 중앙값·최댓값·목표 판정과 병목 구간 귀속을 적는다.
- 커버리지 측정: `npm run test:coverage`(`vitest run --coverage`, `@vitest/coverage-v8`)로 수치만 참고용으로 산출한다. 측정 범위는 `src/lib/core`, `src/lib/server/service`, `src/lib/server/jobs`, `src/lib/server/auth`, `src/lib/ui`의 로직 파일(`.ts`, `.svelte` 제외)이며 생성물(`.svelte-kit`, `build`)·`drizzle`·테스트 파일은 제외한다. 리포터는 `text-summary`와 `html`이고 출력은 `.gitignore`에 이미 있는 `coverage/`에 쓰며 커밋하지 않는다. 커버리지 수치·임계값은 CI 통과 조건으로 강제하지 않는다.

## 9. 설계 개편 기록 (2026-12-14)

초기 Anki 호환 설계를 **1인 사용자의 단순한 사용 + 오프라인 필수** 전제로 간소화하고, 교차 검토에서 드러난 모순을 함께 해결했다.

| 구분 | 결정 내용 | 반영 문서 |
|---|---|---|
| 단순화 | 기본 4종 유지. 사용자 정의 필드와 순서가 있는 앞뒷면 블록을 지원한다. 임의 HTML/CSS 실행은 제외한다(D 1절). 이후 아래 "범위 변경" 행으로 HTML/CSS 템플릿을 다시 포함했다. | A, B, D, G, H |
| 단순화 | 무제한 트리 덱(`parent_id`) 제거 → **`그룹(group_name) + 덱` 2단계 구조** | A, B, C, E, F, H |
| 단순화 | `preset` 표·`day_rule_pending`·검색 기반 세션·플래그 제거 → 전역 `settings` 1개, 시간대·하루 시작 즉시 적용, 형제 매장 단일 on/off | B, C, H |
| 단순화 | `entity_alias` 자동 병합·`note_revision`·직전 프로토콜 변환 계층 제거 → 덱 이름 충돌 ` (2)` 통일, 태그는 정규화 문자열 키(`note_tag`), 단순 `protocol` 일치 검사(426) | B, F |
| 단순화 | Anki `#` 헤더 임포트·`external_id`·임포트 되돌리기·커스텀 검색 문법 파서 제거 → 단순 CSV/TSV 임포트, 텍스트 + 구조화 필터 검색 | D, E, H |
| 단순화 | MCP 삭제를 `confirm_token` 2단계 호출 + 휴지통(`P13`) 대신 **`note.status = pending_delete` 후 사람이 웹 UI에서 최종 확인**으로 일원화. OAuth 2.1은 후순위 | A, B, C, E, H |
| 단순화 | 핵심 8개 화면(`/login`, `/`, `/study/*`, `/notes`, `/notes/new·[id]`, `/note-types`, `/import`, `/settings`)으로 통합. 노트 유형 목록은 설정 `노트 유형` 탭(`/settings?tab=types`)에 포함하고 `/note-types`는 이 탭으로 리다이렉트, 편집은 `/note-types/[id]`·`/note-types/new` 전체 화면 | H |
| 모순 해결 | `media` 참조를 `sha256` 기반으로 통일해 `sha256`·`filename` 이중 유니크 충돌 제거. `media`·`settings`를 오프라인 사본·동기화 대상에 명시 | B, D, F |
| 모순 해결 | `review_log`에 `step_before`, `reps_before`, `lapses_before` 추가(Undo 정확성 확보), 아웃박스 `kind`에 `reset` 추가 | B, C, F |
| 모순 해결 | 기기 관리 API(`GET /api/v1/devices`, `POST /api/v1/devices/:id/revoke`) 및 `pull` 응답의 `last_backup_at`(C8 경고용) 명시, `BODY_SIZE_LIMIT=25M` 및 단일 파일 순차 업로드 명시 | E, F, G, H |
| 범위 변경 | 사용자 정의 유형에 HTML/CSS 템플릿 방식 추가. 블록 배치로는 필드 위치와 모양을 정할 수 없어서다. 블록 → HTML 전환 시 시작 코드(기본 카드 템플릿) 생성, Dims 자체 치환 문법(`{{필드}}`, `{{#}}`·`{{^}}` 구역, `{{@앞면}}`), 유형별 CSS 1개. 스크립트는 실행하지 않고, 템플릿 HTML·CSS 정제와 Shadow DOM 격리, CSP로 막는다. 기본 4종은 그대로 읽기 전용이며 빈칸·입력형은 HTML 방식에서 쓸 수 없다 | A, B, D, E, G, H |
| 화면 결정 | Figma 디자인 리뷰 반영: 가로로 돌린 폰도 아래쪽 탭 4개를 유지(임포트는 탭에서 제외), 설정(`P07`)의 5개 섹션은 상단 탭으로 전환해 표시 | H |
| 화면 결정 | 폰의 `P09` 유형 편집 하위 화면은 공통 헤더·아래쪽 탭을 숨기고 자체 헤더에 뒤로·취소·저장만 둔다(`P05`는 유지). `P09` 목록은 설정 `노트 유형` 탭(`/settings?tab=types`)에 포함하고 `/note-types`는 이 탭으로 리다이렉트한다. `P09` 저장 시 `ConfirmDialog`로 새 버전 번호, 바뀐 필드·템플릿, 기존 노트 수(현재 버전 유지), 새 버전 적용 시 제외될 필드·템플릿을 보여 주고, 쓰는 노트가 없으면 바로 저장 | D, H |
| 문서 추가 | 구현 상세 문서 I(백엔드)·J(프론트엔드) 추가. 규칙은 A~H가 기준이고 I·J는 구현 방법만 적는다. 작성 중 찾은 미정 항목은 아래 행으로 결정해 반영했다(I 12절, J 13절) | A, I, J |
| 구현 결정 | `server_seq` 카운터 `server_sync_state.last_seq`, 서버 전용 파생 검색 표 `note_fts`, 기기 `sync_state`에 `device_id`·`next_device_seq` 추가. 재로그인 시 같은 `device_id` 유지, 폐기된 기기(`403`)의 미전송은 사용자가 새 기기로 보내기·버리기 선택. 삭제 확정 감사는 `pending_delete` 노트의 삭제로 판별(`actor = 'ui'`), 로그인 잠금은 프로세스 메모리. 허용 미디어 형식 목록(SVG 제외), 백업 시각은 하루 시작 + 30분, CSP `style-src`·`font-src 'self'`, 색 토큰은 `tokens.css` 하나, 정답 공개 직후 300ms 입력 무시, 클라이언트 테스트는 IndexedDB 대체 구현. AGENTS.md의 옛 "HTML/CSS 템플릿 제외" 문구를 A 1절 범위에 맞춤 | A, B, D, E, F, G, H, I, J |
| 교차 확인 정리 | 폐기된 기기 처리: 폐기해도 세션을 지우지 않고 그 세션 요청은 `403`(로그인 만료 `401`과 구분). 로그인 응답의 `device_id`가 저장값과 다르면 남은 아웃박스를 보내기 전에 새 대화상자 `D12`에서 "새 기기로 보내기"·"버리기"를 고름(세션 만료와 폐기가 겹친 `401` 경우 포함). 완료된 임포트 재실행은 `409`가 아니라 이전 결과 반환. 화면 검증 폰 폭은 H의 360px로 통일. 그 밖에 잘못된 절 참조, 3절 디렉터리 구조, 푸시 처리기 `delete note_tag`, AGENTS.md 교차 확인 범위(A~J)를 맞춤 | A, E, F, H, I, J, AGENTS.md, CLAUDE.md |
| M1 구현 확정 | 일일 한도는 오늘의 전체 평가 기준(대상별 아님), 되돌린 복습은 한도·통계에서 제외, 서버 되돌리기 상한은 카드별 `review_undo` 누적 10회(세션은 클라이언트 담당), 기억 초기화 시 매장(`buried_until`)도 해제하고 보류는 유지, 기본 방식 정제는 제목 `h1`~`h6` 허용, 클로즈 토큰 규칙(`scanCloze`)·값 판정(`hasFieldValue`)을 `core/text`에 두어 카드 생성과 렌더가 같은 해석을 씀 | C, D, I |
| M2 구현 확정 | 미디어 업로드 와이어는 `?sha256=` 쿼리 + raw body(MIME은 서버 스니핑), 푸시 응답 `applied_through`·풀 응답 `next_since`, 세션 쿠키 이름 `dims_session`, 클라이언트 `checksum`·태그·그룹 정규화·삭제 연쇄는 `core` 공용 구현으로 통일, 와이어 계약은 `shared/schema/sync.ts` zod가 진실이고 클라이언트 op가 이를 통과하는 왕복 계약 테스트를 둠, 오프라인 30초 재시도는 온라인 상태에서만, 형제 매장 기준은 평가 시각(`review_time`), reset 이후 undo는 `already_reset` 거부·삭제된 카드의 undo·reset은 로그만 남김 | C, F, I, J |
| M3 구현 확정 | 로그인은 클라이언트 페이지 + `POST /api/v1/auth/login` JSON API(잠금 5회/15분·`dims_session` 슬라이딩), 노트·덱 삭제는 클라이언트 아웃박스 경로로 통일, 미리보기도 `CardView`(Shadow DOM)로 그려 `{@html}` 지점을 하나로 유지, 기본 유형의 저장 게이트는 B 4절 방향별 규칙(사용자 정의만 정의 `required`), 토큰 명명은 J 10절 실제 내보내기 표로 확정 | B, E, H, I, J |
| M3 Wave 2 결정 | 이 기기 초기화는 오프라인에서 사용할 수 없음, 서버는 자기 기기 폐기 요청을 `409`로 거부, P07 화면 E2E는 Wave 2 PR에 포함, 홈 5만 장 요약은 배치 계산 개선분을 수용하고(fake-indexeddb 약 350ms, 병목은 행 읽기) 실제 Chromium 측정 후 인덱스·스키마 변경 여부를 결정, 기기 이름은 읽기 전용 표시(이름 변경 API 없음) | E, F, H |
| M3 Wave 2 동기화 계약 | 복습·초기화·되돌리기 op가 기기 UUIDv7 `id`를 보내고 서버가 보존, 풀의 `review_log`·`review_undo`에 `device_seq` 포함, 예전 로컬 중복 행은 풀 때 병합(서버는 추가 전용 유지). 형식이 바뀌었으므로 `protocol` 2 → 3 | B, F, G |
| M4 임포트 계약 | `ImportOptions`·미리보기 단계 분리: `POST /api/v1/imports`(업로드·파싱), `POST /api/v1/imports/:id/preview`(옵션 재계산, 새 경로), `POST …/run`, `GET …/errors.csv`. 요청·응답 형식은 E 2절. 중복 검사는 같은 파일 앞선 행 포함 | D, E, I, H |
| 디자인 점검 반영 (A·B) | Figma 전수 점검(2026-12-15) 결과 중 토큰·문구 항목만 먼저 반영: (A) 토큰을 Figma 변수 값으로 정렬(canvas·soft·active 값 변경, tint·line·body·border-danger 추가, 다크 on-primary), 노트 컴포넌트의 미정의 변수·하드코딩 폴백 제거. (B) 로그인 실패·잠김 상태와 한국어 문구(로그인 401 응답에 `remaining_attempts` 추가), 404/500/C7 문구·버튼, 화면 문구 정리. 화면 구조 차이(C)는 화면별 별도 작업 | E, H, J |
| 디자인 점검 반영 (C10) | P08 오류·공통 상태 구조를 Figma에 맞춤: 404/500/C7은 상태 칩(404 neutral·500 danger·C7 warning)·제목·안내·버튼 행·구분선 아래 도움말/경로 순서의 480px 카드와 16px 반지름으로 정리(500 도움말 한 줄, C7 모바일 상단 오프라인 띠·전폭 세로 버튼). C3/C9는 홈 상단 한 줄 배너(아이콘·문구·우측 링크: C3 `동기화 상태` → 설정 기기·동기화, C9 `학습 설정` → 설정 일반·학습). C4 426은 모달(칩·제목·안내·실제 미전송 변경/미디어 수 요약·지금 새로고침하여 업데이트)로 바꾸며 새로고침은 로컬 사본·아웃박스를 보존한다. C8·C2는 M6까지 미구현 | H, J |
| 디자인 점검 반영 (C2) | P01 로그인 구조를 Figma에 맞춤: 데스크톱 가운데 정렬 브랜드(36px 아이콘·"Dims"·"개인 학습 공간에 로그인하세요")와 카드(그림자 없음·`--dims-line` 테두리·`--dims-radius-lg` 16px·폭 400px·버튼 44px·`--dims-canvas` 단색 배경), 모바일은 카드 밖 위 로고+제목과 "오프라인 우선 간격 반복 학습", 비밀번호 보기 토글(데스크톱 눈 아이콘·모바일 "보기"/"숨기기", `aria-pressed`·잠김 시 비활성), 힌트 위치(데스크톱 입력 아래·모바일 버튼 아래), 초기 동기화 진행 상태(아이콘·"로컬 사본을 준비하는 중…"·받은 노트·미디어 건수·불확정 진행 막대·완료 안내). 동작·문구는 유지. 토큰과 `SyncStatus.pullProgress` 추가 | H, J |
| C1 셸 | Figma 기준 공통 셸: 사이드바 로고·접기 버튼(접으면 64px, `localStorage` `dims.sidebar`), AI 검토 대기 배지(삭제되지 않은 `draft`·`pending_delete`, 0 숨김·`99+`, "검토 대기 N건" 접근성 라벨), `/import`에서 설정 활성 강조, 하단 동기화 블록(상태+마지막 동기화 시각·미전송 건수), P07에 테마가 있어 사이드바 테마 행 제거, 모바일 공통 헤더(Dims+상태 칩)와 하단 탭 AI 검토 대기 배지 | H, J |
| M5 구현 확정 | MCP 도구 11개(`list_note_types`, `get_note_type`, `list_decks`, `search_notes`, `get_note`, `get_stats`, `add_notes`, `update_note`, `create_deck`, `delete_notes`, `suspend_cards`)와 `ping` 제거. 웹 JSON API는 `/api/v1/mcp-tokens`(목록·발급·폐기), `/api/v1/audit`(필터·커서), `/api/v1/review/notes/:id/{approve,reject,confirm-delete,cancel-delete}`(AI 검토, 서버 직접 쓰기 예외). 토큰 `scopes` 배열은 `write`가 `read`를 포함하고 마지막 사용 시각은 60초 단위 갱신, `read` 토큰 쓰기 도구는 HTTP 403 JSON. `add_notes`는 현재 버전 검사·잘못된 미디어 검사 뒤 전부 통과할 때만 저장하고 기본 `draft`, `delete_notes`는 `pending_delete` 전환만(재전송은 `unchanged`). 감사 동작 이름은 `mcp_add_notes`, `mcp_update_note`, `mcp_create_deck`, `mcp_delete_notes`, `mcp_suspend_cards`, `token_issue`, `token_revoke`, `note_delete_confirmed`, `device_revoke`, `deck_name_conflict`만. 카드 내용·토큰 원문·해시는 응답(발급 제외)·감사·로그에 남기지 않음 | A, B, E, I |
| M5 UI 결정 | P04 AI 검토 탭은 로컬 사본 목록(오프라인 표시)과 온라인 전용 서버 JSON API 처리(오프라인 비활성·안내), 개별·다중 선택 일괄 승인/거부, 삭제 확정 확인 대화상자, 성공 뒤 즉시 풀·토스트. P07 MCP·활동 기록은 온라인 전용으로 토큰 목록·폐기 확인·D03(이름·범위 입력 뒤 원문 1회 표시·닫으면 지움)·플레이스홀더 연결 안내 복사·감사 표 필터/커서 더 보기, 401/403/5xx 한국어 오류 | E, H, J |
| C3 홈 | P02 홈·덱 구조를 Figma에 맞춤: 요약은 `--dims-tint` 카드 1개("오늘의 학습"·날짜·3지표), 덱 목록은 열 머리글(색 점)이 있는 단일 표와 그룹 행(접기 화살표·폴더 아이콘·그룹 학습 버튼·⋯ 메뉴)·하위 덱 들여쓰기·미분류 최상위 행, 페이지 제목 제거. 그룹 연필 버튼을 키보드 접근 가능한 ⋯ 메뉴(그룹 학습·그룹 이름 변경)로 교체하고 폰에서는 그룹 학습 버튼을 메뉴 안에 둔다. D01은 528px·닫기 X·여러 줄 설명, D02는 경로·통계 상자(삭제할 노트/카드)·위험색 경고문·휴지통 아이콘 버튼, 빈 상태는 폴더 아이콘 배지. 큐·한도·파생 값 계산·덱 CRUD·삭제 연쇄 규칙은 바꾸지 않는다 | H, J |
| C9 설정 | P07 설정 구조를 Figma에 맞춤: 밑줄 텍스트 탭 5개(모바일에서 잘리지 않게 글자·간격 축소, 키보드 이동 유지), 제목 아래 설명문 제거, 일반·학습을 "라벨 \| 컨트롤" 압축 행(복습 빈도·테마 분할 버튼, 일일 한도 인라인, 고급 학습 설정 접기, 시간대·하루 시작, 세션 종료)으로 정리하되 필드·검증·저장·접근성 라벨과 기존 설명 문구(툴팁) 유지. 기기·동기화는 요약 4칸+[지금 동기화][이 기기 초기화]+다른 기기 표로 재배치하고 나머지 정보는 "상세" 접기에 보존, D09 설치 안내는 M6까지 미구현. D05 기기 초기화는 미전송 시 칩·경고 상자·[먼저 동기화][취소][그래도 초기화] 변형, 없으면 기존 단순 확인. MCP·활동 기록 섹션과 데이터·백업 M6 자리표시는 유지 | H, J |
| C8 임포트 | Figma 기준 P06 구조: 제목 "임포트"·진행선 스테퍼(완료 체크, 모바일 얇은 띠), 1단계 전폭 드롭존·파일 형식 예시 표·모바일 안내 카드, 2단계 파일 칩·가져오기 설정 4열·대상 버전 select 제거(현재 버전 vN 보조 텍스트, 전송 값 유지)·열 매핑 표, 3단계 통계 띠·노트 미리보기 전체 행 텍스트 표(오류 행 강조, `CardView` 미사용), 4단계 완료 요약·오류 카드(오류 있을 때만)·CSV 다운로드·다른 파일 가져오기. 동작·API·검증 규칙 유지 | D, E, H, J |
| C4 학습 | P03 학습 구조를 Figma에 맞춤: 상단 바(데스크톱 브레드크럼·동기화·[편집]·5항목 ⋯ 메뉴, 모바일 뒤로·덱명·✎·⋯), 카드 위 남은 카드·신규/학습 중/복습 점 카운트, 808px 가운데 컬럼 카드(기본 방식(블록)에만 28px 표제·부제·구분선 아래 뒷면 계층, HTML/CSS 템플릿 영향 없음), 검은 정답 보기 버튼+Space/Enter 힌트 칩, 번호 배지·"N 후" 4버튼 평가 행과 평가 도움말 링크, 카드 안 입력형(칩·질문·입력·안내, 정답 후 내 답 상자·정답·해설)·빈칸 채우기(칩·큰 문장·[···] 상자), 완료·대기 카드(체크·문구·3칸 통계·실제 한도 칩·홈으로), D07 칩·제목·경고·등급 4행·[확인] 하나. 모바일 메뉴는 아이콘 5항목(노트 편집은 상단 ✎). 학습 규칙·큐·단축키·300ms 가드는 유지, D06 패널은 별도 | D, H, J |
| C7 노트 편집 | P05 노트 추가·편집 구조를 Figma에 맞춤: 헤더 [취소][노트 저장/변경 사항 저장](폰 [저장])와 저장되지 않은 변경 표시, 데스크톱 2열(왼쪽 덱·유형 선택+서식 툴바+구분선 필드 상자+태그, 오른쪽 카드 미리보기+생성될 카드/카드 상태 표), 선택 영역 Markdown 래핑 순수 동작(굵게·기울임·코드)과 기존 미디어 첨부·클로즈 삽입, 사용자 정의 유형의 라벨|값 압축 행, 폰 편집/미리보기 분할 탭(값 유지)·2열 선택·미디어 첨부 버튼, D11 유지·생성·제외 3칸 요약과 "자세히" 접기 값 이전 목록. 저장·검증 규칙과 `{@html}` 단일 지점은 바꾸지 않는다 | H, J |
| C6 노트 목록 | P04 노트 목록 구조를 Figma에 맞춤: 제목 아래 설명문 제거, 검색+덱+노트 유형+태그+[필터] 한 줄과 나머지 조건·초기화를 담은 [필터] 패널(기존 필터·"n / m개" 유지), 전폭 표(체크·노트 제목/부제·유형·덱·태그·상태 점+라벨·다음 복습·⋯, 무채색 선택 행), 폰 카드 목록+칩형 필터 한 줄, 하단 플로팅 일괄 작업 바와 D08 대화상자(덱 이동·태그 추가/제거, 보류 해제·편집은 메뉴), 오른쪽 고정 상세 편집 패널(C7 `NoteEditor` 재사용, 편집/미리보기 탭·전체 화면 링크·닫기·연결된 카드 상태 칩·하단 취소/저장). 목록·검색·필터·일괄 작업·삭제 동작과 데이터 규칙, AI 검토 탭(M5)은 바꾸지 않는다 | H, J |
| C6 필터 선택과 닫기 | 전체 노트와 데스크톱 AI 검토의 값 선택 목록에 동일한 모양·키보드 조작을 적용. 상세 필터 밖을 한 번 누르면 열린 선택 목록과 상세 패널을 함께 닫고 Esc는 한 단계씩 닫음 | H, J |
| C11a 노트 유형 목록·필드 | P09 목록·필드 탭·새 유형·새 버전 저장 확인을 Figma에 맞춤: 데스크톱 "노트 유형"+[+ 새 유형 만들기], "사용자 정의" 카드(아이콘·메타·[노트 추가→/notes/new][유형 편집][⋯ 메뉴: 이름 변경·복제·삭제])와 "기본 제공" 잠금 행(설명·[복제], 이름은 필드 보기 링크) 분리, [← 설정으로], 모바일 자체 상단 바(← 설정·노트 유형·+ 새 유형)와 압축 행. 필드 탭 헤더(노트 유형 뒤로·제목 ✎ 인라인 이름 편집·[취소][변경 사항 저장]), 탭 "필드 N / 카드 템플릿 M", 필드 표(순서 번호·이름+연필·형식 표시명 텍스트/이미지/오디오·필수 입력·정렬 기준·⋯ 메뉴 삭제/위로/아래로), 버전 안내. **드래그 핸들 대신 번호+메뉴**(Figma와 다른 점, 기존 ↑↓ 열·상시 이름 입력 제거). 새 유형 전체 화면(유형 이름·지원 시작 방식 "직접 구성"만·필드 목록·첫 카드 템플릿 `CardView` 미리보기·[취소][유형 만들기]). 새 버전 저장 확인은 제목·"유형 · vN → vN+1"·통계 2칸·변경 요약 두 줄·"자세히" 접기로 정리. 저장·버전·검증 규칙과 카드 템플릿 편집(C11b)은 유지 (목록 구성은 이후 '설정 노트 유형 탭 통합' 행에서 대체) | H, J |
| C11b 템플릿 편집 | P09 카드 템플릿 탭 구조·모양을 Figma에 맞춤(동작·저장·버전 규칙과 `CardView` 정제 경로 유지): 데스크톱 3열, 상단 템플릿 선택·[+ 템플릿 추가]·⋯ 템플릿 메뉴(이름·복제·이동·삭제)·[블록 \| HTML/CSS]. 블록은 왼쪽 필드 목록([앞면에 추가]·[뒷면에 추가]), 가운데 앞·뒷면 세로 배치(블록 ⋯ 메뉴: 위로·아래로·앞/뒷면 옮기기·글자 스타일(지원 3종만)·제거), 오른쪽 "카드 미리보기 1/N"(`CardView`, 앞/뒤 전환). HTML/CSS는 왼쪽 필드·삽입, 가운데 코드 탭·줄 번호·[시작 코드로 되돌리기]·진단 패널("문제 N · 경고 M"), 오른쪽 미리보기. 모바일 헤더 "취소 \| 템플릿 \| [저장]"·분할 탭·압축 행·미리보기 탭. HTML→블록 확인은 칩·통계(앞면·뒷면 줄 수, 삭제 범위)·위험색 [블록 방식으로 전환]. **드래그 배치·개별 pt/Bold 스타일은 만들지 않는 의도적 차이** | H, J |
| C11b 블록 편집 레이아웃 | 데스크톱 필드 목록을 넓히고 앞·뒷면 패널의 폭과 안쪽 여백을 줄임. 필드 이름은 줄바꿈으로 모두 표시하고 좁은 행에서는 추가 버튼 묶음을 다음 줄에 표시 | H, J |
| C11a 메뉴 안정화 | 노트 유형 목록의 버스 기반 재조회(`note_type`·`note_type_version`·`note` 갱신)는 초기 로딩 표시를 다시 켜지 않는 `load(false)`로 실행해 목록 DOM을 교체하지 않는다. 데이터 갱신 중 열려 있던 유형 ⋯ 메뉴가 닫히거나 분리되지 않게 하며 `NoteList`와 같은 패턴을 쓴다. 테스트에서는 메뉴가 열린 상태에서 버스 갱신을 보내 메뉴가 유지되는지 검증한다 | H, J |
| C5 D06 학습 중 편집 | P03 학습 중 노트 편집(D06)을 `/notes/[id]` 이동 대신 `NoteEditor` study 모드로 연다: 데스크톱 오른쪽 오버레이 패널(약 440px·어두운 덮개·"단축키 E" 칩·편집/미리보기·닫기 ×)과 폰 전체 화면 시트(취소\|노트 편집\|저장), 유형(고정)/덱 정보 행, 필드·태그 칩+추가·[미디어 첨부 (≤20MB)]·연결된 카드 N장 요약, 하단 안내·[취소][저장 후 돌아가기]. `E`·[편집]·✎로 열고 패널 열린 동안 학습 단축키·평가 차단, 저장·취소 뒤 현재 카드 재렌더링(정답 공개 유지), 이탈 확인, `role="dialog"`·`aria-modal`·포커스 가두기/복귀. 학습 규칙·세션 상태는 바꾸지 않는다 | C, H, J |
| D04 노트 삭제 확인 복원 | Figma `50:3190`(밝게)·`50:3273`과 H D04에 맞춰 노트 단건 삭제 확인창에 경로·통계 상자(삭제할 노트 1개·삭제할 카드 M장)·위험색 경고문·휴지통 아이콘을 복원한다. 카드 수는 카드 행 캐시가 아니라 `core/cardgen`으로 원천 노트·버전 정의에서 계산하며 P05 노트 편집과 P04 데스크톱 행 메뉴의 단건 삭제가 같은 `NoteDeleteDialog`를 쓴다. P04 일괄 삭제·기억 초기화 확인창, 삭제 연쇄·아웃박스 경로·기존 `data-testid`·`aria-*`는 바꾸지 않는다 | H, J |
| FIX-F4 프런트 소수정 | AI 검토 `CardView`는 블록/HTML 모드를 바꿀 때 이전 Shadow DOM이 남지 않게 다시 렌더한다. C9는 하루 복습 한도로 자르기 전 기한 지난 활성 복습 카드 수로 센다. 학습 완료 대기 문구는 가장 이른 `due_at`에 타이머로 자동 재계산한다. 화면 오류 문구는 영어 원문 대신 한국어로 매핑하고 원문은 내부 상태에만 둔다. 이미 업로드된 미디어 재첨부는 `uploaded`를 유지하고 200MB 대기 한도에 넣지 않는다. HTML/CSS 진단은 "오류 N · 경고 M", `N행` 표기, 한국어 메시지로 표시한다 | C, H, J |
| 서버 하드닝 1 | MCP JSON-RPC batch의 모든 `tools/call`을 각각 범위 검사(알 수 없는 도구는 `write` 필요), 동기화 `upsert note`의 `notetype` 변경을 `invalid_input` 거부, `upsert settings`의 C 2절 값 규칙(timezone·steps·desired_retention·leech_action·model·weights) 검증, `decodeHtmlEntities`의 범위 밖·서로게이트·NUL 엔티티 원문 유지, `buried_card_ids`는 같은 노트 형제만 매장·기록·해제 | C, D, E, F, I |
| FIX-F1 로그인·이탈 확인 | 새 기기 첫 로그인은 저장된 기기 ID가 없으면 로그인 본문에서 `device_id`를 생략하고, 서버 `epoch`가 없으면 첫 풀에서 `epoch` 쿼리를 보내지 않는다. P05 `NoteEditor`는 저장하지 않은 변경이 있으면 페이지 모드의 브라우저 뒤로 가기·새로고침·화면 이동과 데스크톱 패널의 다른 노트 선택·전체 화면 이동 전에 공용 `ConfirmDialog`로 확인한다(C5 D06·C6 패널의 기존 이탈 확인은 유지) | E, F, H, J |
| 퍼지 후 첫 전체 풀 410 수정 | 전체 풀 후속 페이지는 선택 쿼리 `full_purge_seq`(첫 페이지 응답의 `purged_through_seq`)로 이어받는다. 값이 서버 현재 워터마크와 같으면 `since < purged_through_seq`여도 허용하고, 오래된 증분 커서·워터마크 불일치·`epoch` 불일치는 `410`을 유지한다(풀 도중 새 퍼지는 재시작). 마지막 페이지의 `next_since`는 `purged_through_seq` 이상으로 올려 다음 증분 풀이 곧바로 `410`이 되지 않게 한다. 자동 `410` 복구는 동기화 실행당 1회로 멈춘다. 호환 추가형이라 `SYNC_PROTOCOL`은 3 유지. 공통 오류 응답에 `Cache-Control: no-store`를 붙인다 | A, E, F, G, I |
| 서버 하드닝 3 | MCP `get_stats` 오늘·30일 집계를 하루 경계 `[오늘 시작, 다음 날 시작)`로 상한, 동기화 upsert의 `deleted_at` 톰스톤에 B 4절 연쇄와 `note_fts` 정리 적용, `search_notes` `leech:false` 필터 구현, 동기화 note·note_tag의 상태/출처 enum·빈 태그 검증, MCP 중복 id 한 번만 처리, `last_backup_at`은 일간 백업 `srs-YYYYMMDD.db`만 집계 | B, C, E, F, G, I |
| FIX-F6 프런트엔드 정리 | `CardView`는 캐시에 없는 미디어를 온라인일 때 원래 주소로 표시하며 백그라운드로 받아 `media_cache`에 저장하고, 오프라인 미캐시는 "미디어 없음"으로 바꾸며, 새 blob URL은 정리한다. 같은 CSS의 카드 시트는 재사용한다. `docs/J` 7절 6항의 `data-theme`은 D 4절 정제 규칙(`:host` 제거)과 충돌하므로 D 4절(테마 변수 상속)을 따른다. M0 개발용 `/m0` 프로브 경로와 로그인 가드 예외를 제거하고 오프라인 클라이언트 이동 검증을 실제 `(local)` 화면으로 옮긴다. 설정 데이터 탭에 내부 마일스톤 이름을 노출하지 않는다. 새 노트 유형에서 이름만 입력한 변경도 이탈 확인 대상에 포함한다. 노트 목록의 데스크톱 표·우측 편집 패널 기준은 폭 768px 하나로 공유한다 | H, J |
| FIX-F3 대화상자 포커스 | P04/P05의 중복 `notes/ConfirmDialog`를 공용 `ConfirmDialog`로 통합하고 삭제한다. 위험 동작 확인창은 취소(또는 안전한 요소)에 초기 포커스를 두고 일반 확인창은 주 동작 버튼에 둔다. D05 경고 모달·`UpgradeRequiredModal`에도 공용 포커스 헬퍼로 초기 포커스·Tab 가두기·Esc(닫을 수 있는 창)·닫을 때 이전 포커스 복귀를 적용한다. 노트 편집기 미리보기는 요청 스냅샷·최신 요청 토큰·언마운트 무효화로 경쟁을 막고 미리보기 오류를 화면 오류 상태로 표시한다 | H, J |
| FIX-F1 로그인·이탈 확인 | 새 기기 첫 로그인은 저장된 기기 ID가 없으면 로그인 본문에서 `device_id`를 생략하고, 서버 `epoch`가 없으면 첫 풀에서 `epoch` 쿼리를 보내지 않는다. P05 `NoteEditor`는 저장하지 않은 변경이 있으면 페이지 모드의 브라우저 뒤로 가기·새로고침·화면 이동과 데스크톱 패널의 다른 노트 선택·전체 화면 이동 전에 공용 `ConfirmDialog`로 확인한다(C5 D06·C6 패널의 기존 이탈 확인은 유지) | E, F, H, J |
| 보안 헤더 1 | `Content-Security-Policy`·`X-Content-Type-Options: nosniff`·`Referrer-Policy: same-origin`을 HTML·API·`/mcp`·`/healthz`·정적 자산·서비스 워커 응답에 일관 적용. SvelteKit `csp` 해시 모드 + `app.html` 테마 스크립트 고정 `sha256` 해시, `style-src 'self' 'unsafe-inline'`(인라인 style 속성·Shadow DOM 정제 CSS `<style>` 대체 경로), `script-src`는 `'self'`+해시만(`'unsafe-inline'`·`'unsafe-eval'` 금지), dev만 Vite HMR용 `connect-src`에 `ws:`·`wss:` 추가. 정적 자산은 adapter 래퍼 Node 진입점과 Vite 미들웨어가 같은 헤더 적용 | G, I, J |
| FIX-F2 기기 변경·상태 표시 | 기기 변경 확인(D12)을 전역 대화상자로 두고, 런타임 시작 시 기기 변경 표시와 아웃박스·미업로드 미디어를 확인해 선택 전에는 트리거를 시작하지 않고 D12를 다시 연다(새로고침·`/` 직접 진입 포함). `StatusBar`는 `device_changed`를 경고 톤, `upgrade_required`를 위험 톤으로 표시하고 클릭 시 `auth_required`·`device_revoked`는 현재 주소를 `next`로 넘긴 `/login`, `device_changed`는 D12, `upgrade_required`는 C4 업데이트 안내를 연다 | F, H, J |
| FIX-F7 프런트 낮음 항목 | 사용되지 않는 export·모듈을 제거한다. 노트 목록·편집·노트 유형 화면의 로딩은 0.3초 전 텍스트/뼈대를 띄우지 않고 지연 후 뼈대를 쓴다. 토스트는 현재 1개+대기열로 4초씩 표시하며 같은 문구 반복은 갱신한다. 폰 터치 대상은 44px 히트 영역을 두되 공용 컴포넌트 재작성은 후속으로 둔다 | H, J |
| FIX-F5 디자인 토큰 | 컴포넌트의 하드코딩 색·그림자·스크림을 토큰으로 치환: 모달 덮개 `--dims-scrim`, 작은 컨트롤 그림자 `--dims-shadow-control`, 패널 그림자 `--dims-shadow-panel`을 새로 두고 화면별 중복 값을 통일(밝게 기존 대표값, 어둡게 기존 `--dims-shadow-popover`와 같은 검정 계열). 위험 버튼 글자는 Figma `content-inverse` 값의 `--dims-on-danger`로 바꿔 밝게·어둡게 4.5:1 이상을 단위 테스트로 확인한다. 간격·반지름은 8px 기반 간격 5단·반지름 6/8/16px 토큰에 정확히 맞는 `px` 값만 치환하고 스케일 밖 값은 남긴다. `tokens.css` 밖 색 리터럴·비토큰 그림자를 막는 가드 테스트와 관련 규칙을 J 10절에 추가 | A, J |
| 디자인 최종 수정 C(알림 배너) | Figma Alert Banner(`128:5724`, 다크 `66:3856`·`89:5195`) 3톤(Warning·Neutral·Action)으로 `AlertBanner`와 C7 모바일 오프라인 띠를 통일한다. 공통은 최소 높이 38px(고정 높이 아님)·패딩 8/14px·반경 8px·안내 13px Medium/1.45·오른쪽 링크·액션 12px Bold/1.45·양끝 정렬이며 폰 줄바꿈 시 최소 높이와 패딩을 유지한다. Warning 밝게는 배경 `#fdf6ec`·테두리 `#f2d9b1`·글자 `#9a560b`, Neutral 밝게는 `#f4f4f5`·`#d4d4d8`·`#141414`, Action 밝게는 `#141414`·테두리 없음·`#ffffff`이고 다크는 Neutral `#1c1c1f`/`#3f3f46`/`#f4f4f5`, Action `#f4f4f5`·`#111113`, Warning 글자 `#f0a14a`이며 Warning 다크 배경·테두리는 Figma 미정의로 기존 앱 토큰(`#2a2013`)과 기존 `color-mix` 계산값(`#745c47`)을 유지한다. 현재 톤 이름은 의미를 보존해 `warning`·`alert`→Warning, `neutral`·`success`→Neutral, `action`→Action으로 매핑하고 `role`·`aria-live`·`data-testid`·동작을 바꾸지 않는다. 새 토큰은 `--dims-banner-*`로 추가만 하며 기존 토큰 값은 변경하지 않는다 | H, J |
| 문서 정리 (J·D 카드 호스트 테마) | `docs/J` 7절 6항이 호스트 `data-theme`와 `:host([data-theme="dark"])` 사용자 CSS를 허용한다고 적었으나 `docs/D` 4절과 `core/render/css.ts`는 사용자 CSS의 `:host*` 선택자를 정제 단계에서 제거한다. 우선순위(D가 J보다 높음)에 따라 J를 고쳐, 다크 모드는 `--dims-*` 변수 상속으로만 맞추는 것으로 통일. 코드 변경 없음 | J |
| M6 착수 결정·구현 분담 | 배포 방식을 사용자가 확정: Cloudflare 터널 + 본인 도메인, 운영 호스트는 Linux 홈서버(Docker Compose), 외부 백업 사본은 rclone으로 클라우드 저장소. 도메인·저장소 종류는 값을 문서·저장소에 쓰지 않고 `.env`·호스트 설정으로만 둔다. M6 구현은 두 묶음: **M6-S(서버·인프라)** `Dockerfile`·`docker-compose.yml`·`.env.example`, 일간 백업·보관 정리·톰스톤 영구 정리 작업, 복원 스크립트(`epoch` 갱신), `GET /api/v1/ops/status`·`GET /api/v1/export`, 마이그레이션 전 자동 백업 점검; **M6-C(클라이언트)** 서비스 워커 앱 셸 캐시·웹 매니페스트와 아이콘, C2 업데이트 배너, C8 백업 경고 배너, D09 설치 안내·지속 저장 요청, P07 데이터·백업 섹션 실제 연결. 완료 기준(재부팅 후 자동 복구, 복구 연습, 비행기 모드 학습, claude.ai 커넥터 카드 생성)은 코드로 대신할 수 없는 항목(도메인·터널·홈서버 실배포·폰 확인)을 포함하므로 해당 항목은 사용자 검증으로 표시한다 | G |
| M6-C PWA 결정 | 서비스 워커는 `src/service-worker/index.ts` 모듈 워커로 `$app/manifest`·`$app/env`를 써 `dims-shell-<version>` 캐시에 immutable·정적 자산·`(local)` 껍데기 HTML을 프리캐시하고, `/api/*`·`/mcp`·`/media/*`·비GET 요청은 건드리지 않으며 자동 `skipWaiting` 없이 C2의 사용자 확인 후 `SKIP_WAITING` 메시지로 갱신한다. 웹 매니페스트·192/512+maskable 아이콘은 `static/` 정적 파일로 두고 `app.html`에 연결한다. C2는 한 덩어리 문구 "새 버전이 준비되었습니다. 새로고침하여 업데이트하세요."+[새로고침](미전송 시 " (미전송 N건 · 먼저 동기화 권장)"과 [먼저 동기화]), C8은 `last_backup_at` 없음 또는 36시간 초과(정각 제외)이며 온라인일 때만 "백업을 확인하세요" 링크(`/settings?tab=data`), D09는 P07 설치 안내 카드(C1 링크)와 `navigator.storage.persist()` 요청·결과(미지원 시 생략), P07 데이터·백업은 `GET /api/v1/ops/status`·`GET /api/v1/export`를 읽기 전용으로 연결하고 오프라인 안내를 유지한다 | F, G, H, J |
| M6-S1 백업·정리·운영 API | 일간 백업은 현지 `dayKey` 날짜의 `srs-YYYYMMDD.db`, 같은 날짜 파일이 있으면 건너뜀, 보관은 최신 일간 14개와 최근 12개 완료 달력 월의 마지막 일간의 합집합(`pre-migrate-*.db` 제외). 톰스톤 정리는 새 백업 성공 직후 한 트랜잭션으로 `note_tag`→`card`→`note`→`deck`만 30일 기준 영구 삭제(추가 전용 표·미디어·세션·토큰·기기 보존), 30일 지난 임포트 원본 파일만 별도 삭제. 스케줄러는 앱 시작 시 한 번 등록하고 `core/time.nextLocalTime`으로 매일 `day_start_hour:30` 예약, daily 백업이 있고 24시간 초과면 시작 시 한 번 보충, 실패는 오류 메시지 없이 JSON 로그·상태로 남기고 계속 실행. `DATA_DIR/app.lock`으로 앱 중지를 확인하는 `scripts/restore-backup.mjs`는 SQLite·알려진 마이그레이션 이하 버전·`server_sync_state` 검사 뒤 기존 DB를 `srs.db.bak` 계열로 옮기고 새 `epoch`로 교체. `GET /api/v1/ops/status`는 경로 없이 백업·정리 시각과 크기·용량 바이트만 반환, `GET /api/v1/export`는 `format` `"dims-export"` `format_version: 1` JSON을 표별 스트림으로 내보내고 세션·토큰·기기·감사·임포트·서버 전용 표를 제외 | B, E, G, I |
| M6-S2 Docker 인프라 | `Dockerfile`(node:24-slim 멀티스테이지·네이티브 빌드 도구는 빌드 단계만·비루트 사용자 10001·`/data` 볼륨·`/healthz` HEALTHCHECK·`scripts/`와 `drizzle/` 포함), `docker-compose.yml`(`app` 날짜 태그 `${APP_TAG}`, `cloudflared`는 `app` healthy 뒤 시작, 호스트 포트 비공개), `.env.example`·`.dockerignore` 추가. 실제 도메인·토큰·비밀번호 해시·rclone 값은 넣지 않는다 | G |
| C2 업데이트 배너 Figma 정렬 | C2를 Figma `C2 / 앱 업데이트 배너`에 맞춤: 한 덩어리 문구 "새 버전이 준비되었습니다. 새로고침하여 업데이트하세요.", 미전송 시 " (미전송 N건 · 먼저 동기화 권장)"(미디어가 있으면 `미디어 M개`도 함께)과 [먼저 동기화](`app.syncNow()`, 배너 유지) 버튼 추가, [새로고침]은 미전송이 있어도 막지 않고 `SKIP_WAITING` 후 `controllerchange`에서 새로고침. 폰 360px에서 버튼 줄바꿈 시에도 44px 터치 영역 유지 | H, J |
| M-11 E2E 위생 | E2E 뷰포트에 가로 폰(844×390)과 태블릿 폭(768px) 최소 레이아웃 프로젝트를 추가하고, 각 프로젝트는 전용 spec만 `testMatch`로 실행해 기존 spec의 중복 실행을 막는다. 가로 폰·태블릿 최소 시나리오는 홈·학습·노트 목록의 가로 넘침과 노트 목록의 카드/표·상세 패널 전환을 확인한다. E2E는 고정 대기(`waitForTimeout`) 대신 조건 기반 대기(`expect`·`expect.poll`·응답·로컬 사본/서버 상태 폴링)를 쓰고, 설정을 바꾸는 spec은 앞뒤로 서버 설정을 초기화해 격리한다 | A, H, J |
| 운영 견고성 3건 | `app.lock`에 `hostname`을 기록하고 복원 스크립트는 같은 호스트의 살아 있는 pid만 실행 중으로 거부(다르거나 없는 hostname 락은 기본 거부+안내, `--force-stale-lock`으로 우회, 같은 호스트 살아 있는 pid는 옵션도 거부); 톰스톤 퍼지는 자식 → 부모 순서에 남은 자식이 없는 부모만 `NOT EXISTS`로 삭제하고 실제 삭제 행의 `server_seq`만으로 `purged_through_seq` 갱신, 백업 성공 뒤 정리만 실패하면 `backup_failed` 대신 `purge_failed`로 기록·로그; 스케줄러는 백업 기록이 없는 첫 시작에 지연 없이 비동기 1회 실행, 백업 실패 시 1시간 뒤 재시도(연속 3회 실패 후 정규 시각 복귀, `stop()` 뒤 재시도 없음) | G, I |
| SW 업데이트 E2E | 실제 두 빌드(A·B)의 서비스 워커 전환을 기본 E2E와 분리된 `npm run test:e2e:sw`(`playwright.sw.config.ts`, `tests/e2e/sw-update.spec.ts`, 별도 포트 기본 4202)로 검증한다. 빌드 버전은 환경변수 `DIMS_BUILD_VERSION`으로만 고정하고(미설정 시 기본 타임스탬프 유지), 두 빌드를 임시 디렉터리에 복사해 같은 주소의 서버를 A→B로 교체한다. 오프라인 셸 진입, B 감지 후 `waiting`·C2 배너, 자동 `skipWaiting` 없음(클릭 전 controller 유지), [새로고침] 뒤 `controllerchange`·B 활성·옛 `dims-shell-<A>` 삭제·`dims-shell-<B>` 존재, 미전송 아웃박스와 IndexedDB 로컬 사본 보존을 확인한다. 기본 `npm run test:e2e`에서는 제외한다 | A, J |
| 성능 측정 절차 | 5만 장 합성 데이터셋과 `scripts/perf/{dataset,server,browser}.ts` 측정 스크립트를 두고, 서버(Node)와 실제 Chromium에서 큐·풀/푸시·검색·내보내기·백업/퍼지/마이그레이션·홈/학습/노트 목록/오프라인 시간을 측정해 인덱스·스키마 변경 여부를 수치로 판단한다(CI 미연결, 임시 `DATA_DIR`만 사용) | A, J |
| 커버리지 측정 | `@vitest/coverage-v8`과 `npm run test:coverage`로 `src/lib/core`·`src/lib/server/{service,jobs,auth}`·`src/lib/ui` 로직 파일(`.ts`, `.svelte` 제외)의 줄·분기 커버리지를 참고용으로 측정한다(`text-summary`·`html`, `coverage/` 출력, 커밋 금지). 생성물·`drizzle`·테스트 파일은 제외하고 CI 통과 조건으로 강제하지 않는다 | A |
| 풀 적용 배치화 | 풀 페이지 적용은 페이지 단위 IndexedDB 트랜잭션 안에서 행을 표별로 모아 `bulkPut`으로 쓴다. 중복 병합은 `server_seq = 0`인 로컬 임시 `review_log`·`review_undo`가 있을 때만 같은 트랜잭션에서 실행한다. 동기화 의미·프로토콜(`protocol` 3)·서버 API는 바꾸지 않는다 | F, J |
| 로그인 직후 큐·미리 받기 | 브라우저 큐 입력은 대상 덱마다 `[deck_id+suspended+state+due_at]` 인덱스로 후보 카드만 읽고 활성 노트 ID 집합은 `note.status`·`note.deleted_at` 인덱스 키로 만든다(전체 카드·노트 스캔 제거, 홈 8덱 이상 예외 제거). 오늘 큐 미디어 미리 받기는 동기화 결과를 막지 않도록 유휴 시점에 백그라운드로 예약하고 읽기·다운로드를 청크로 나눠 양보한다. 필요한 `sha256` 집합·순서는 동일하며, 새 동기화·초기화·기기 변경 시 중단하고 다음 성공 동기화에서 캐시에 없는 파일만 재시도한다. 스키마·서버·프로토콜은 바꾸지 않는다 | A, F, I, J |
| 풀 적용 성능 보강 | 풀 페이지 행은 표별 `bulkPut`으로 일괄 쓰고, 중복 병합은 `server_seq = 0`인 로컬 임시 `review_log`·`review_undo`가 있을 때만 같은 트랜잭션에서 실행한다. 활성 행 수 확인은 `deleted_at` 인덱스(null은 색인되지 않음)로 삭제 행 수를 세어 전체 `count()`에서 빼고 행을 읽지 않는다(Dexie 스키마 v2). 동기화 의미·프로토콜(`protocol` 3)·서버 API는 바꾸지 않는다 | A, F, J |
| 서버 성능 배치 | 톰스톤 퍼지는 실제 삭제한 `note` id 집합으로 `note_fts` 행을 한 번에 지운다(노트 id마다 반복 `DELETE`하지 않는다). MCP `get_stats`·`list_decks`의 덱·그룹별 카드 수는 활성 덱·그룹 대상을 한 번의 조회로 모아 `core/queue.buildQueues`로 계산하고, 단일 덱·그룹의 `getQueue` 결과와 같게 유지한다. 퍼지 의미·동기화 API·스키마는 바꾸지 않는다 | A, G, I |
| 학습·홈 지연 | 5만 장 합성 데이터 프로파일에서 평가→다음 카드 지연은 평가마다 전체 큐를 다시 읽고 버스 알림까지 겹쳐 여러 번 계산한 것이었고, 전체 페이지 학습 첫 카드·홈 요약 지연은 시작 동기화의 오늘 큐 미디어 수집과 홈의 카드·노트·30일 로그 전체 읽기(IndexedDB에서 각각 약 2초)였다. 평가 후에는 세션 시작 시 읽은 카드·노트·오늘 로그 스냅샷에 방금 평가 결과만 반영해 `core/queue`를 다시 계산하고 다음 카드도 메모리에서 그린다(되돌리기·매장·보류·편집·하루 경계·외부 변경은 전체 다시 읽기, C 4절). 홈 요약은 카드 인덱스 범위에서 New·Learning/Relearning·오늘 만기 Review 카드와 제외 카드 행만 병렬로 읽어 `core/queue` 요약을 계산하고, 오늘 로그는 먼저, 30일 기억률 로그는 첫 표시 약 0.25초 뒤 읽으며 화면을 떠나면 취소한다. 오늘 큐 미디어 수집은 같은 인덱스 입력과 큐 카드의 노트만 `bulkGet`하고, 기기·하루 경계·10분 구간·동기화 커서 조합이 지난 성공한 미리 받기와 같은 반복 동기화에서는 서명(`localStorage`)으로 건너뛰며 실패한 파일은 다음 성공 동기화에서 다시 시도한다. 스키마·서버·동기화 프로토콜은 바꾸지 않는다 | C, F, J |
| 노트 목록 가상 스크롤 | 5만 장 합성 데이터 측정에서 노트 목록 첫 표시 약 21초·검색 후 결과 약 1.7초·맨 아래 스크롤 0.3~0.8초의 병목은 IndexedDB 전체 읽기와 45k행 DOM 생성이었고 순수 모델 계산 `buildNoteListItems` 약 390ms·검색 필터 `filterNoteItems` 약 6ms는 병목이 아니었다. `plain_text` 캐시 열은 측정으로 정당화되지 않아 스키마 변경을 도입하지 않고 가상 스크롤을 우선한다. 고정 높이 스크롤(표 행 84px·폰 카드 슬롯 132px, 위아래 6행 오버스캔), 헤더 고정·열 최소 폭, 필터 전체 대상 전체 선택, 키보드 행 이동·포커스 유지, 검색·필터 변경 시 맨 위·상세 패널 스크롤 유지. 초기 로딩은 노트+작은 표를 먼저 읽어 첫 행을 그리고 카드·태그는 이어서 읽으며, 부제·검색 텍스트는 지연 계산한다 | H, J |
| Figma 선택 요소 통일 | 셀렉트 27건 점검에서 구현이 7가지 높이·여백·서체로 갈리고 대부분 브라우저 기본 화살표를 쓰던 문제를 Figma 기준 공용 `Select` 하나로 통일한다. 토큰은 소형 34/표준 44(폰 표준도 44), 좌우 여백 10/12, 반경 8, 글자 13/14 Medium·줄높이 145~150%, chevron 16px이며 색은 기존 토큰(`paper`·`border`·`ink`·`ink-muted`·`soft`·`focus`)으로 매핑한다. 네이티브 `<select>` + `appearance:none` + 형제 chevron(`Icon`), 비활성은 배경 `soft`·글자 `ink-muted`. `DeckPicker`는 공용 `Select`의 변형(그룹별 `optgroup`, 옵션 문구 `그룹 / 덱`)으로 두고 일반 `<select>`는 컴포넌트 밖에서 쓰지 않는다 | H, J |
| DeckDialog 그룹 입력 콤보박스 | `DeckDialog`의 그룹 입력은 기존 그룹 선택과 새 그룹 이름 입력을 모두 지원해야 하므로 `<select>`가 아니라 입력 가능한 콤보박스(`input` + `datalist`)로 유지한다. 모양(높이 44px·테두리·반경 8px·14px Medium·오른쪽 chevron 16px·토큰)만 `Select` 표준과 맞추고 자유 입력·제안·검증 동작은 바꾸지 않는다 | H, J |
| 홈 요약 목표 완화 | 5만 장 합성 데이터·온라인에서 홈 요약 첫 표시는 약 465ms(처음 약 4.3초에서 개선)로 큐 계산 200ms 목표에 못 미친다. 더 줄이려면 덱별 카드 수 같은 파생 값을 미리 계산·저장하는 스키마·인덱스 변경이 필요한데, 파생 값은 원천 데이터 기준으로 계산하고 직접 갱신하지 않는다는 규칙(AGENTS.md "데이터 정합성")과 부딪히고 동기화·되돌리기·삭제와 얽혀 오류 위험이 크다. 사용자 결정으로 **온라인 홈 요약 첫 표시 목표만 500ms 이하로 완화**하고, 학습 첫 카드·평가 후 다음 카드·오늘 큐 계산 목표(200ms·100ms)는 그대로 둔다. 실제 폰에서 느리게 체감되면 다시 최적화한다(측정은 8절 성능 스크립트). |
| Figma 메뉴 패널 통일 | 팝오버 메뉴 10개의 패널·항목 구현이 반경·높이·글자에 제각각인 문제를 공용 `MenuPanel`/`MenuItem` 하나로 통일한다. 토큰 `--dims-menu-*`(패널 반경 12·여백 6·간격 2·테두리 밝게 `#d4d4d8`/어둡게 `#3f3f46`(그룹 작업 메뉴만 `--dims-line`), 항목 높이 42·좌우 여백 12·반경 8·글자 14 Medium, 그룹 작업 메뉴 항목만 Bold)와 `--dims-shadow-popover`(y8 blur20 알파 0.10, 밝게·어둡게 같은 값)를 두고, 폰에서는 H 2절 44px 터치 규칙을 위해 항목 최소 높이만 44px로 올린다. 기존 트리거·키보드 동작·`role`·`aria-*`·클래스·`data-testid`는 유지한다 | H, J |
| Figma 폰 필터 줄 칩 통일 | 폰 노트 목록 필터 줄의 select 칩 3종은 Figma 값(높이 26·안쪽 여백 4/8·반경 999·`--dims-soft` 배경·`--dims-line` 1px 테두리·11px Medium·줄높이 1.45·`--dims-body` 글자)과 맞았으나 거머리 칩과 필터 아이콘 버튼은 30px 높이·12px SemiBold·`--dims-border` 테두리·`--dims-paper` 배경으로 더 컸다. 두 요소를 같은 칩 규격으로 맞추되 44px 터치 래퍼와 `::after`로 44px 터치 영역을 유지한다(필터 아이콘 버튼 시각 44×26px). Figma 모바일 `Filters` 프레임에는 칩 4개만 있고 필터 아이콘 버튼은 없어(기준 없음) 앱 고유 진입 버튼인 필터 버튼은 같은 칩 규격을 적용한다 | H, J |
| CardView 미디어 경쟁 수정 | `CardView`는 DOMPurify 정제 결과 문자열을 바꾸지 않고, 정제 직후 DOM 삽입 전 단계에서 `img`·`audio`의 `/media/<sha256>` `src`를 data 속성으로 옮긴다. `media_cache` 조회가 끝나 blob URL을 얻으면 `src`로 설정하고, 캐시에 없고 온라인이면 그때 원래 `/media/<sha256>`을 `src`로 되돌려 기존 표시·백그라운드 캐시 동작을 유지하며, 오프라인 미캐시는 "미디어 없음"으로 바꾼다. 업로드 전 로컬 미디어를 원본 URL로 먼저 요청하던 경쟁을 막는다. `{@html}` 단일 지점·Shadow DOM·스크립트 비실행 규칙은 그대로다 | D, J |
| 반응형: 태블릿·가로 폰 | 768~1023px 태블릿은 본문 좌우 여백 24px·홈 요약 2×2·P09 목록 기본 행 재배치·P09 블록 템플릿 1열 스택으로 하고 PC(1024px 이상)·폰(768px 미만) 레이아웃은 유지한다. 폰 판정(`detectDevice()`: coarse pointer && 짧은 변 768px 미만 또는 창 폭 768px 미만)을 본문 모바일 규칙에도 적용해 루트 `html[data-device="phone"]` 기준으로 카드 목록·전체 화면 편집·D06 시트·44px 터치·모바일 레이아웃을 쓰고, 홈 가로 폰은 왼쪽 요약 240px + 오른쪽 덱 표로 배치한다. 태블릿 44px 터치 확대는 보류한다 | H, J |
| Figma 체크·라디오·스위치 통일 | 체크박스·라디오·스위치가 브라우저 기본 UI와 13/16/18/20px 크기로 흩어진 문제를 공용 `Checkbox`·`Radio`·`Switch` 컴포넌트와 `--dims-check-*`·`--dims-switch-*` 토큰으로 통일한다. Figma 기준은 노트 목록 표 16×16·노트 유형 필드 표/임포트 설정 18×18·반경 4·밝게 배경 `paper`(흰색)·테두리 `#d4d4d8`·체크 시 검정 채움+흰 체크, 노트 유형 정렬 기준 라디오 18×18, 설정 고급 Toggle On/Off 40×22이다. 네이티브 체크박스·라디오 입력을 `appearance:none`으로 유지해 키보드·접근성·폼·`bind:checked`/`group`·`indeterminate`·`disabled`·라벨 연결·`name`/`value`를 보존하고, 스위치는 `role="switch"`·`aria-checked`를 준다. P07 분할 버튼은 `Radio variant="overlay"`로 흡수해 투명 라디오 라벨 방식을 유지한다. 기존 `data-testid`·`aria-*`·44px 터치 래퍼·E2E 로케이터는 바꾸지 않으며, 새 컴포넌트 밖의 원시 `type="checkbox"`/`type="radio"`를 막는 가드 테스트를 둔다 | H, J |
| Figma 타이포·제목·입력창 통일 | Figma 스케일(페이지 제목 데스크톱 26px Bold/1.25·설정 28px·폰 22px Bold/1.35, 홈 "내 덱" 22px Bold/1.35, P09 폰 편집 상단 바 제목 16px Bold)에 맞춰 `--dims-text-*`(14·16·20·22·26·28)·`--dims-leading-*`·`--dims-font-weight-*` 타이포 토큰과 `base.css`의 `h1` 기본을 정리한다. 공용 `TextField`는 높이 44·반경 8·`--dims-border-control`·좌우 12px·14px Medium/1.5, 라벨 14px Bold `--dims-ink`, 선택 꼬리·힌트 13px Regular muted로 맞추고, 노트 목록 검색 42px·설정 인라인/컴팩트 38px·노트 편집 필드 상자(반경 12·`--dims-border-control`·헤더 48px)·`textarea`(덱 대화상자·노트 편집) 패딩/줄높이를 일관되게 한다. 폰 가로 `html[data-device="phone"]`에도 폰 규칙을 적용하고 공용 `Select`·노트 목록 행 높이·토스트 닫기 버튼·`data-testid`/`aria-*`·가상 스크롤 경로는 바꾸지 않는다 | H, J |
| 공용 대화상자 셸 Figma 정렬 | Figma 대화상자 프레임(덱 만들기 `50:2859`/`50:2924`·다크 `176:7721`, 덱 삭제 `50:3088`/`50:3153`·다크 `176:8288`, 노트 삭제 `50:3190`/`50:3273`, 새 버전 저장 `164:6743`/`164:7097`, 블록 되돌리기 `153:6812`/`153:7089`, 평가 도움말 `81:4934`·다크 `174:7499`) 기준으로 공용 `ConfirmDialog`와 대화상자 컴포넌트의 셸을 `--dims-dialog-*`·`--dims-shadow-dialog` 토큰으로 통일한다. 폭은 기본 528px·평가 도움말/토큰 발급 520px·업데이트 안내/기기 초기화 경고 480px만 두고 500px 변형은 두지 않는다. 16px 반경·`--dims-line` 1px 테두리·그림자 `0 16px 36px rgba(0,0,0,.16)`·제목은 밝게·다크 모두 확인창 22px Bold와 D07 20px Bold(24px 제목 프레임 없음)·헤더/본문/푸터 패딩과 푸터 1px 구분선·푸터 버튼 40px(폰 44px 유지)·스크림 확인창 24%와 D07 45%·통계 상자 반경 12px·D07 경고/등급 행 Figma 값·폰 바텀시트의 전폭/상단 16px 반경 유지. 문구·구조·동작·`role`·`aria-*`·포커스·Escape·기존 클래스·`data-testid`는 바꾸지 않는다 | H, J |
| Figma 탭·배지·토스트·탐색 메뉴 정렬 | 설정·노트 목록·노트 유형 편집·HTML/CSS 코드·노트 편집의 탭 구현을 공용 `Tabs` 하나로 통일하고 기존 `role="tablist"`/`tab`·`aria-selected`·`aria-pressed`/`aria-current`·roving `tabindex`·키보드 화살표/Home/End·`data-testid`를 유지한다. 밑줄 탭 15px Medium(활성 700)·`--dims-line` 1px 구분선·활성 `--dims-ink` 밑줄(3px, 설정 2px)·높이 46/39/36px·폰 40/44px, 분할 탭 34px·항목 26px·반경 8/6의 Figma 값을 `--dims-tabs-*` 토큰으로 둔다. 숫자·중립 칩은 `Badge`(22px·반경 4·12px 600, 작은 18px 원형), 상태 칩은 `StatusPill`(24px·999px·5톤: neutral·active·learning·review·danger)로 모으고 노트 카드 상태 배지·토큰·감사·보관·자동 매핑·온라인 전용 칩을 통일한다. `Toast`는 오른쪽 아래 24/20px 짧은 알약(안쪽 12/16·반경 8·13px·그림자 토큰, 닫기 버튼 유지, 폰은 탭 위 76px)으로 맞춘다. 사이드바·아래쪽 탭 구분선을 `--dims-line`으로 바로잡고 사이드바 메뉴 항목 42px·반경 8·14px, 아래쪽 탭 노트 배지 18px 원형·활성 색을 맞춘다. 알림 배너(G14)는 범위를 나눠 후속으로 둔다 | H, J |
| 공용 Button 규격 Figma 정렬 | Figma 공용 Button(`46:1663`~`46:1695`)·설정 로그아웃(`66:4525`)·학습 정답 보기(`21:135`) 기준으로 `Button`을 높이 40·반경 8·14px Medium(500)/1.5·자간 -0.07px, Primary(`--dims-ink`/`--dims-on-primary`)·Secondary(`--dims-paper`+`--dims-border` `#d4d4d8`)·Danger(`--dims-danger`)·Reject(`--dims-paper`+`--dims-border`+`--dims-danger` 글자)로 맞추고, 로그아웃·기기 폐기용 soft-danger(`--dims-surface-alert` 배경·`--dims-border-danger` `#f2c6cc` 테두리·`--dims-danger` 글자, 안쪽 16/8px)를 새 variant로 분리해 `GeneralSettingsSection`·`DevicesSection`에서 쓴다(다크는 기존 토큰의 어둡게 값). 새 토큰은 `tokens.css`의 `--dims-button-*` 구역에 둔다. 폰의 개별 예외(노트 편집 헤더 저장 34·노트 유형 저장 36·유형 목록 복제 32px·`NoteTypeEditor` 저장 버튼 2px 테두리)를 없애고 H 2절 44px 규칙에 따라 공용 버튼은 폰에서 최소 높이 44px로 맞춘다. 정답 보기 버튼은 높이 48px·14px Bold로 맞추며 평가 4버튼은 `study-session.ts` 경로의 동작·키보드·타이밍을 바꾸지 않고 라벨 타이포그래피만 맞춘다. 기존 `data-testid`·`aria-*`는 바꾸지 않는다 | H, J |
| 카드·표 반경·본문 폭 토큰 정리 | Figma 카드·표 컨테이너 반경 12px용 `--dims-radius-card`를 `tokens.css`의 카드·표 구역에 추가해 홈 요약 카드, 덱/노트/P09 표 컨테이너, 노트 유형 목록 카드·필드 표·첫 템플릿 카드, 설정 섹션 카드, 노트 미리보기/템플릿 편집 카드, 임포트 카드, 폰 노트 카드에 적용하고 8px 버튼·입력·메뉴와 16px 로그인·오류·대화상자·미리보기 외곽 패널은 유지한다. 데스크톱 본문 콘텐츠 폭을 `--dims-page-w`(936px)·`--dims-page-pad-x`(60px)로 통일해 홈·노트 목록/편집·노트 유형·임포트·설정 래퍼가 같은 폭을 쓰고(태블릿 24px·폰 16px 규칙 유지), P03 808px·상세/D06 패널·로그인/오류 카드·대화상자는 문서에 예외로 적는다. 덱 표·노트 표·P09 필드 표는 헤더/행 높이·셀 패딩 8/12px·헤더 13px SemiBold/1.45/`--dims-canvas` 배경·`--dims-line` 구분선을 `--dims-table-*`로 공유하고 P09 헤더를 Figma 값 44px로 맞춘다. 노트 표 행 높이는 Figma 68px와 달리 84px를 유지(가상 스크롤 `virtual.ts` 불변), `data-testid`·`aria-*`·5만 장 성능 경로 불변 | H, J |
| 디자인 최종 수정 B(상세·임포트·설정·유형·폰) | P04 데스크톱 상세 패널 제목·P09 편집 헤더 유형 이름 제목·P06 결과 제목을 22px Bold/1.35로, P05 필드 라벨을 14px Bold/1.5·미리보기 패널 제목을 15px Bold/1.45로, P07 섹션 제목을 16px Bold·행 라벨을 14px로, P09 사용자 유형 카드를 최소 높이 104px·이름 16px Bold로 맞춘다. P06은 단계 띠 70px·드롭존 284px·요약 띠 92px(단계 라벨 14px)로 맞추고, P07 기기 요약과 함께 Figma `#f9f9fa`(다크 `#18181b`) tint 표면용 `--dims-surface-tint` 토큰을 추가한다(기존 `--dims-tint` 유지). P09 필드 표의 `템플릿 참조` 정보는 이름 셀 인라인으로 옮겨 행 높이 56px를 지키고, 공용 `Select`에 `size="filter"` 42px 변형을 추가해 P09 템플릿 선택에 쓴다. 폰에서는 홈 주요 버튼·D06 시트 `취소` 버튼을 44px 터치 규격으로 유지하고 덱 표 행 높이 50px를 실제로 맞춘다. `AppNav`·사이드바·폰 하단 탭·전역 배경 토큰은 건드리지 않는다. G14 알림 배너 규격은 Figma 한도 오류로 직접 대조하지 못해 보류한다 | H, J |
| 디자인 최종 수정 A | 셸·홈·로그인·학습·노트 목록의 Figma 대조 결과를 반영한다. 배경 면 역할을 반전한다(`body`·본문 화면·폰 공통 헤더·폰 아래쪽 탭 `--dims-paper`, 데스크톱 사이드바·P01 로그인 셸·P03 학습 셸 `--dims-canvas`, P03 학습 상단 헤더 `--dims-paper`). 사이드바는 `--dims-canvas` 배경, 오른쪽·하단 구분선 `--dims-line`, 하단 구분선 180px·화면 아래 91px 위, 좌우 여백 14px, `+ 노트 추가` 196×40·반경 8·14px Bold·가운데 정렬, 메뉴 항목 196×42·반경 8·간격 6·15px(비활성 Medium 500 `--dims-body`, 활성 Bold 700 `--dims-active`/`--dims-ink`), 노트 배지 24×22·반경 8·`--dims-soft`/`--dims-body`·12px Bold로 맞추고, 상태 라벨 13px Medium·보조 12px Regular로 둔다. 홈 요약 카드는 `--dims-radius-summary` 16px·제목 26 Bold/1.25·날짜 14 Regular·지표 라벨 14 Medium·숫자 28 Bold/1.2·단위 15 Medium·세로 구분선 1×62(위 33)·`--dims-border-control`로 맞추고, 빈 상태 카드는 936×301 기준(상하 64px 안쪽 여백(테두리 포함 65px)·제목 18 Bold·설명 14 Regular·40px 버튼 두 개 간격 10px, `덱 만들기` 102px·`CSV 임포트` 105px)으로 한다. 로그인 카드는 400×379·데스크톱 패딩 40/36/36·브랜드 간격 12·부제 14 Regular, 학습은 헤더 `--dims-paper`·학습 영역 상단 y=154·카드 영역 최소 480px·완료 제목 26px Bold/1.35로 한다. 표 헤더 글자 굵기는 13px Medium(500)으로 통일한다. 노트 목록은 데스크톱 탭 46px·15px(공용 `Tabs`), 헤더 `노트 추가`는 공용 `Button` Primary 토큰의 링크·40px·14px Medium·최소 폭 116px, 필터 선택 3개 `Select size="filter"` 42px·필터 버튼 폭 127px·14px Medium으로 맞춘다. 대화상자 제목·P05·P06·P07·P09 항목과 노트 행 84px·태블릿 44px 터치·토스트 닫기 버튼은 이번 범위에서 제외한다 | A, H, J |
| 디자인 최종 수정 E(다크 Warning 배너 확정값) | 알림 배너 다크 Warning 배경·테두리는 Figma에 정의가 없어 앱에서 정한 값으로 확정한다. 밝은 테마와 같은 관계로 content-warning `#f0a14a`를 본문 `#141416` 위에 각각 12%·30% 섞어 배경 `#2e271c`(`--dims-banner-warning-bg`)·테두리 `#564026`(`--dims-banner-warning-border`)으로 두고, 글자 `#f0a14a`와 배경 `#2e271c`의 대비 6.96:1을 `tokens.test.ts` WCAG AA(4.5:1) 단언에 포함한다. 다른 톤·밝은 값·기존 토큰은 바꾸지 않는다 | H, J |
| 디자인 최종 수정 D(배지 의미·하단 탭 미세 차이) | 사이드바·폰 아래쪽 탭 노트 배지를 전체 노트 수에서 **AI 검토 대기 건수**(삭제되지 않은 `draft` + `pending_delete`)로 바꾼다. 노트 목록 AI 검토 탭 배지와 같은 계산(함수·쿼리)을 재사용하고 로컬 사본의 한 번의 인덱스 count 쿼리·`note` bus 갱신을 유지한다(5만 장 경로 `virtual.ts` 불변). 0이면 숨기고 99 초과는 `99+`, 접근 가능한 이름은 "검토 대기 N건"이며 접힌 사이드바에서도 유지한다. 폰 아래쪽 탭은 활성 라벨 11px Bold 700·아이콘 21px·배지 17×17px·반경 8px(두 자리 수는 폭만 확장, 높이 17px), 사이드바 배지는 24×22px·반경 8px 유지 | A, H, J |
| MCP 프로토콜 점검 스크립트 | 사용자 승인으로 `scripts/mcp-check.ts`를 추가한다. 자체 임시 서버(임시 `DATA_DIR`·포트 4220)에서 `/mcp` 인증 경계(401)·범위(403)·도구 11종·`draft`/`pending_delete` 흐름·감사 기록·서버 로그의 비노출을 JSON-RPC로 직접 확인한다. 기존 단위·E2E 테스트와 MCP Inspector 수동 확인을 대체하지 않으며 CI에 연결하지 않는다. `package.json` 스크립트는 추가하지 않는다(`scripts/perf`와 같이 `npx tsx`로 실행). | `docs/E` 6절, `docs/A` 8절, `docs/I` 테스트 표 |
| 디자인 최종 수정 H(P04 AI 검토 Figma·노트 목록 덱 정렬·폰 유형 빈 상태) | P04 AI 검토 탭을 Figma `32:785`·`32:1215`·`32:954`·`66:4234`·`85:5234` 구조로 맞춘다. 데스크톱은 P04 검색·필터 한 줄(placeholder `제안 내용 검색`, `tab: 'review'` 필터) 아래 936px 2열(344px 컴팩트 카드 목록 + 24px 간격 + 568px 미리보기 패널)로, 목록은 전체 선택 체크박스·`추가 N · 삭제 M`·단일 카드(최소 높이 104px·제목 16px Bold·부제 14px·`{덱} · {유형}` 12px·우측 상태 `StatusPill`·선택 시 `--dims-active` 배경)와 하단 안내줄을 둔다. 미리보기 패널은 `--dims-paper` 반경 12px·안쪽 여백 24px·1px `--dims-line`(삭제 제안은 `--dims-border-danger` 경고 카드), 헤더 18px Bold+삭제 제안 `복구 불가 주의` 칩, `--dims-tint` 반경 12px 카드 안에 `앞면`·`뒷면` `CardView`(기존 정제 경로, 새 `{@html}` 금지)와 태그·구분선·안내·40px 버튼을 둔다. 다중 선택 바는 하단 중앙 고정(아래 24px·최소 높이 56px·반경 12px·`--dims-ink`·`일괄 거부` soft-danger·`일괄 승인` transparent)으로 옮긴다. 폰은 검색·필터·체크박스·일괄 바 없이 요약 알약(높이 24px·반경 999px)과 카드(두 상태 배지·덱/유형·`--dims-soft` 미리보기 상자·`앞·뒤 렌더링 미리보기 ›` 버튼·하단 2열 44px 버튼)를 쓴다. 승인·거부·확정·취소·일괄·전체 선택·키보드 동작과 오프라인 처리·삭제 확인 대화상자·`CardView` 보안 경로는 유지한다. 노트 목록 표의 덱 셀은 `td`의 `-webkit-box`를 없애고 안쪽 `.deck-label`만 2줄 `line-clamp`해 다른 열과 세로 가운데 정렬하며 `virtual.ts`는 바꾸지 않는다. 폰 노트 유형 목록 빈 상태의 `새 유형 만들기` 링크는 `white-space: nowrap`으로 한 줄 유지하고 폰 문구를 `새 유형`으로 줄인다 | H, J |
| 디자인 최종 수정 F(학습 카드·상태 표시) | 블록 방식(`blocks`) 카드는 기본 유형·사용자 정의 블록 템플릿 모두 정답 공개 후 앞면 아래 구분선 뒤 뒷면 계층을 보여 주고 HTML/CSS 템플릿은 뒷면만 유지한다. 빈칸 채우기 문장은 최대 480px·28px Bold/1.55로 줄바꿈하고 `[···]` 빈칸 상자는 180×63px·`--dims-active`·반경 12px로, 정답 공개 시 같은 상자에 답을 채운 뒤 구분선 아래 메모 제목·설명 계층을 보여 준다. 입력형의 `내 답` 상자는 시각 라벨을 없애고 `--dims-canvas` 배경·`--dims-line` 테두리·높이 64px로 맞추며 `role="group" aria-label="내 답"`은 유지한다. 로컬 쓰기 직후 온라인·오프라인 모두 엔진이 아웃박스·미디어 건수를 다시 읽어 `C1` 미전송 건수를 즉시 갱신한다. 로그인 마크는 공용 `BrandMark`를 재사용하고 `BrandMark`를 카드 겹침 체크 모양으로 맞춘다. 폰 공통 `MobileHeader`·C8 오프라인 숨김은 Figma와 다른 의도된 차이로, C7·C1 `401` 메타 문구는 후속 과제로 `docs/H`에 기록한다 | A, H, J |
| 디자인 최종 수정 G(P07·P09) | Figma P07·P09 최종 대조 결과를 반영한다. P07: MCP 연결 안내를 한 줄 명령 바(주소·헤더는 접기 보존)로, 토큰 표를 5열로 줄이되 생성 시각·상태는 이름 셀 툴팁·상태 칩에 보존, 활동 기록은 배지 행 목록으로 바꾸되 필터·'더 보기' 유지, 임포트 카드는 컴팩트 행, 백업 카드는 `자동 백업 및 저장소 용량`+4칸 통계 띠+상단 [전체 JSON 내보내기]+상세 접기(시도·실패·정리·백업 용량 보존)+코드형 `서버 복구 절차 안내`(G 3절 스크립트 절차 요약)로 정리, 고급 학습 설정은 2열 컴팩트 박스(약 288px)로 압축, D09 앱 설치 카드는 짧게 압축하고 기기 작업에 [앱 설치 안내](#install-guide) 링크 추가, 폰 설정 탭은 Figma 짧은 라벨(`Tabs` `phoneLabel`)로 잘림 해소. P09: HTML/CSS 데스크톱을 192/420/284·높이 573 3열로 맞추고 코드 편집기 카드에 탭·[시작 코드로 되돌리기]·줄 번호·진단을 통합(17줄 전체 표시), 미리보기는 활성 탭 기준 단일 `CardView`(앞면/뒷면·면 토글·초록 안내 제거, 첫 활성 노트 값 우선·없으면 기본 예시), 모바일 코드는 `wrap=off` 가로 스크롤+페이드·`⋯` 코드 메뉴(되돌리기·문법 도움말)·유지한 진단 패널·가로 스크롤 필드 목록·단일 미리보기로 정리하고 전폭 되돌리기 버튼을 제거. 블록 미리보기 기본 예시(`<필드명> 예시`)와 블록 전환 확인창 제목 "블록 방식으로 전환할까요?"는 문서 규정을 유지하고 Figma와의 의도된 차이로 기록한다 | H, J |
| 디자인 최종 수정 I(P05·P06 밀도) | 사용자 결정에 따라 P05 필드 입력창과 P06 열 매핑·미리보기 표 밀도를 Figma에 맞춘다. P05 데스크톱 기본형 필드 상자는 Figma `24:107`·`24:280` 기준 약 408px(툴바 48px+앞면·뒷면 3행·메모 2행, `textarea` 위아래 8px 패딩, `rows`·`resize: vertical` 유지), 사용자 정의 "라벨 | 값" 행은 높이 50px·좌우 18px·라벨 열 107px로 9필드+툴바 약 503px·태그까지 900px 안에 들어오게 한다(P04 상세 패널도 같은 편집기). P05 제목 색은 `--dims-ink`로 맞춘다. 폰 P05·D06 시트는 데스크톱 압축 행·상자 테두리를 쓰지 않고 라벨(12px Bold/1.45) 아래 전폭 입력 상자(반경 12px·`--dims-border-control`·10px 12px 패딩) 세로 스택으로 그리며 데스크톱 모양은 유지한다. P05 미리보기 헤더는 사용자 정의 유형에 템플릿이 2개 이상이면 이전/다음 대신 템플릿 방향 `Select size="compact"`(144px)를 쓰고 기본 유형·템플릿 1개는 기존 이전/다음을 유지한다. P06 열 매핑 표는 헤더 40px·행 44px, select 최대 256px·`자동 매핑` 배지 같은 줄, 파일 열 이름·예시 한 줄로 맞춘다. 사용자 정의 유형 미리보기 표는 6열(파일 행·앞쪽 필드 3개·생성 카드·상태)·헤더 44px·행 68px(3행 936×248px)로 줄이고 나머지 필드와 태그는 "더 보기" 상세 행에 보존한다. 임포트 계약·매핑·검증 규칙은 바꾸지 않는다 | H, J |
| 보안 의존성 업그레이드(devDependency) | 개발 의존성 `drizzle-kit` 0.31.11의 `@esbuild-kit/esm-loader` → `@esbuild-kit/core-utils` → `esbuild` 0.18.20 체인(GHSA-67mh-4wv8-2f99, moderate 4건)을 `package.json` `overrides`로 `@esbuild-kit/core-utils`의 `esbuild`를 0.25.12에 고정해 해소한다. `drizzle-kit` 최신 배포 태그(`latest`)가 이미 0.31.11이라 호환 업그레이드로는 체인이 사라지지 않았고, `npm audit fix --force`가 제시하는 `drizzle-kit` 0.18.1 다운그레이드는 쓰지 않는다. 마이그레이션 생성 결과(`drizzle/` 산출물)는 바뀌지 않으며 운영 의존성(`npm audit --omit=dev`)은 0건을 유지한다 | A, G |
| 보안 수정 라운드 SA | 보안 점검 후속 수정: 사용자 CSS의 닫히지 않은 따옴표·괄호·주석·중괄호 규칙·선언은 `sanitize_css_syntax` 경고와 함께 제거하고 `HOST_CONTAINMENT_CSS`는 사용자 CSS와 별도 스타일시트/스타일 요소로 적용한다. `ADMIN_PASSWORD_HASH`는 `$argon2id$` 형식이 아니면 비밀번호를 검증하지 않고 `500 internal` `Login is unavailable`로 거부한다(해시 본문 비노출). 로그인 성공과 MCP 토큰 발급 성공 응답에 `Cache-Control: no-store`를 붙이고, 미디어 다운로드 응답에 `Content-Disposition: inline; filename="<sha256>"`을 붙인다. | D, E, G, I, J |
| 보안 수정 SB(입력 한도·로그·딥링크) | 임포트 10MB·미디어 20MB 초과 요청은 연결을 끊지 않고 `413 payload_too_large` JSON으로 응답한다(Content-Length 사전 거절, 스트림 초과 시 남은 본문 폐기·드레인). adapter-node `BODY_SIZE_LIMIT`(25MB) 초과 `status === 413` 오류와 JSON 라우트 `request.json()`의 413을 `payload_too_large`로 매핑한다. 요청 완료 로그는 `{ t, level, method, path, status, duration_ms }`(stdout, `/healthz` 제외), 처리되지 않은 예외는 `{ t, level: 'error', name, stack }`(메시지 원문 제외)로 남기며 쿼리·헤더·본문·쿠키·토큰·카드 내용·파일명을 기록하지 않는다. P04는 `/notes?tab=review`로 진입하면 AI 검토 탭을 초기 선택하고 알 수 없는 값은 전체 노트로 폴백한다 | D, E, G, H, I |
| 보안 점검 1회차 기록 | `docs/G` 6절 점검표에서 정적 검토·임시 서버 동적 검증으로 확인한 5개 항목만 체크하고, 운영 값이라 확인할 수 없는 항목(`ORIGIN`, 관리자 해시 설정, 미사용 토큰 폐기, 백업 복사, 컨테이너 실행, 월 1회 감사 주기)은 체크하지 않은 채 점검 기록 절에 사유를 남긴다. 규칙 변경은 없다. | 확인하지 않은 것을 통과로 표기하지 않는다(`AGENTS.md` 기본 원칙). |
| 복원 검증 임시 사본 | 복원 스크립트의 백업 검증은 WAL 모드 백업을 원래 경로에서 열면 `backups/`에 `-shm`·`-wal` 보조 파일이 남으므로, 백업 파일을 임시 디렉터리에 복사한 사본을 `readonly`로 열어 검사하고 임시 디렉터리를 지운다. 백업 원본 바이트는 바꾸지 않는다. 복원 성공·검증 실패 모두 `backups/`에 보조 파일을 남기지 않는다 | G, I |
| 보안 3회차(보강) | `/media/<sha256>`의 `If-None-Match` `304`가 `X-Content-Type-Options: nosniff`·`Referrer-Policy: same-origin`을 유지하고 CSP를 붙이지 않음을 임시 서버와 자동 테스트로 확인했고, Firefox·WebKit에서 `css-containment.spec.ts`가 통과함을 기본 `test:e2e` 시간을 늘리지 않는 별도 `npm run test:e2e:browsers`(`playwright.browsers.config.ts`)로 분리해 재현 가능하게 했다. 규칙 변경은 없다. | G, A |
| 디자인 점검 C1 401 메타 문구 정렬 | C1 `401` 세션 만료 상태의 메타를 Figma `72:4994`에 맞춰 "눌러서 로그인 · 미전송 N건"으로 정렬한다(제목 "다시 로그인 필요"와 `401` 의미·동작은 불변, 클릭 시 `/login?next=현재 주소` 이동 유지). 오프라인 사이드바 메타 "시각 · 미전송 N건", C7 공용 상세 안내문·모바일 칩 "(C7)" 미반영은 Figma와 다른 의도된 차이로 `docs/H` 63~66절에 기록한다. | H, J |
| 정상 종료와 락 해제 | adapter-node의 `sveltekit:shutdown`을 받아 새 백그라운드 작업 예약을 멈추고, 진행 중 작업을 최대 10초 기다린 뒤(초과 시 포기) SQLite를 WAL 체크포인트 후 닫고 자기 pid가 만든 `app.lock`만 지워 종료 코드 0으로 끝낸다. 신호가 겹쳐도 정리는 한 번만 한다. `docker-compose.yml`의 `app`은 `stop_grace_period: 20s`와 `SHUTDOWN_TIMEOUT: 5`로 맞춰 최악의 종료(5초+10초)가 유예 안에 끝나게 한다 | G, I |
| 반응형 P05·P09 필드 메뉴 | 태블릿 폭(768~1023px)에서 P05 노트 추가·편집 전체 화면(`NoteEditor`, `panel` 제외)은 폼과 미리보기를 2열 대신 1열(폼 위, 미리보기 아래)로 쌓고 `덱 \| 노트 유형`은 한 줄을 유지하되 글자가 쪼개지지 않게 한다. PC(1024px 이상) 2열과 폰(768px 미만, 가로로 돌린 폰) 레이아웃은 유지한다. P09 필드 표 `⋯` 메뉴는 Safari 재오픈 렌더링 문제를 피하도록 `<details>` 대신 버튼+`aria-expanded`+조건부 메뉴(`GroupMenu`와 같은 방식, 한 번에 하나만 열림)로 바꾼다 | H |
| 팝업 메뉴 공용화 | Safari에서 `<details>` 팝업 메뉴를 닫았다 다시 열면 표 카드 안쪽이 가려지는 증상에 대응해 팝업 메뉴(⋯)용 공용 `PopupMenu`(버튼 `aria-expanded` + `{#if}` 조건부 메뉴 + `svelte:window` 바깥 클릭 + 키보드, 비활성 항목 제외, 항목 `close()`)를 두고, 1차로 기존 `GroupMenu`·`NoteTypeFieldTable`의 복제 로직을 공용으로 대체하고 `DeckTable`·`NoteTypeList`의 팝업 메뉴를 `PopupMenu`로 이전했다. 나머지 `<details>` 팝업 메뉴(노트 표·노트 목록·학습 헤더·카드 템플릿 블록 메뉴·템플릿 툴바·코드 메뉴)는 같은 방식으로 이전할 대상이며 새 팝업 메뉴는 `PopupMenu`로 만든다 | J |
| 팝업 메뉴 공용화 2차 | 남은 `<details>` 팝업 메뉴 6곳(노트 표 `row-menu`·노트 목록 `more-menu`·학습 헤더 `more`·카드 템플릿 `block-menu`·템플릿 툴바 `template-menu`·코드 메뉴 `code-menu`)을 `PopupMenu`로 이전해 `<details>` 팝업 메뉴 10곳(1차 4곳·2차 6곳)이 `PopupMenu`를 쓰고 `<details>`는 접기·펼치기에만 남긴다. `BulkActionBar`의 더보기 메뉴는 자체 상태(`aria-haspopup="true"`, `MenuPanel`+`MenuItem`) 구현으로 이번 범위 밖이며 이후 이전 대상이다. `PopupMenu`는 `menuitemradio`·`menuitemcheckbox`를 이동 대상에 넣고, `open` 바인딩 양방향 열기/닫기, `onopen`(렌더 후 trigger·menu 전달, 위치 클래스 반영 뒤 첫 항목 포커스)·`onclose`(외부 `open=false`·언마운트 포함 모든 닫힘 경로에서 1회), 입력 요소가 포커스일 때 방향키·Home/End 비가로채기, 트리거 포커스 중 Esc 닫기를 지원한다. 바깥 클릭은 클릭 요소가 즉시 제거돼도 닫힌다. 화면 동작·접근 가능한 이름·클래스·크기는 유지한다 | J |
| 설정 노트 유형 탭 통합 | 노트 유형 목록은 설정 `노트 유형` 탭(`/settings?tab=types`)으로 합치고 `/note-types`는 유니버설 `load`의 `redirect(307, '/settings?tab=types')`로 리다이렉트한다. 편집 화면(`/note-types/[id]`·`/note-types/new`)은 전체 화면을 유지하되 뒤로·취소·이탈 확인 대상과 찾을 수 없음의 "노트 유형 목록으로" 링크는 `/settings?tab=types`로 바꾸고, 새 유형 저장 후에는 기존대로 `/note-types/[id]` 편집 화면으로 이동한다(기존 유형의 새 버전 저장은 같은 편집 화면 유지). 설정 탭은 `settingsState` 로딩/오류와 무관하게 `NoteTypeList`를 직접 그리고, 폰 목록의 자체 상단 바·`← 설정`·자체 `h1`을 폐지해 설정 화면의 공통 헤더·아래쪽 탭을 쓰며 편집 하위 화면에서만 숨긴다. 이유: 진입점이 설정 탭과 `/note-types` 두 곳이라 중복이고 설정 탭은 링크만 있던 상태 | H, J |
