# J. 프론트엔드 구현 상세

A~H 문서가 정한 규칙을 브라우저(PWA)에서 **어떻게** 구현할지 정리한다. 규칙 자체는 A~H가 기준이고, 이 문서와 어긋나면 A~H가 우선한다. 화면 목록과 화면별 동작은 H 문서, 서버와 공용 `core`는 I 문서가 다룬다.

- 범위: `src/lib/client`(IndexedDB 사본, 아웃박스, 동기화 클라이언트, 미디어 캐시), `src/lib/ui`(컴포넌트, 상태, 스타일), `src/routes`의 페이지, `src/service-worker`.
- 파일·함수 이름은 구현 기준안이다. 라이브러리 API(Svelte 5, SvelteKit 3, Dexie)는 공식 문서로 M0에서 확인한 뒤 확정한다.
- 화면 디자인 기준은 Figma 파일 [dims](https://www.figma.com/design/bUNVFiowyMK9UDT9e7cQrS/dims)이고, 토큰 대응은 10절에 있다.
- 13절에 이 문서를 쓰면서 찾아 결정한 항목과 반영한 문서를 모았다.

## 1. 모듈 배치

```
src/
  lib/
    client/
      db/            dexie.ts(스키마·버전), tables.ts(행 타입은 shared/types 재사용)
      repo/          core/repo.ts 인터페이스의 IndexedDB 구현
      write/         local-write.ts(데이터+아웃박스 한 트랜잭션), actions/*.ts(쓰기 동작별)
      sync/          engine.ts(실행 순서·잠금), push.ts, pull.ts, media-upload.ts, triggers.ts
      media/         attach.ts(첨부·sha256), cache.ts(media_cache·상한 정리), resolve.ts(blob URL)
      session.ts     로그인 상태, device_id, 로그아웃
      bus.ts         BroadcastChannel('local-db') 송수신
    ui/
      components/    CardView, RatingBar, NoteEditor, TagInput, Select, DeckPicker, ConfirmDialog, Toast, StatusBar, …
      state/         *.svelte.ts (Svelte 5 룬 기반 상태)
      styles/        tokens.css, base.css, card-base.css
      device.ts      기기 종류 판정(탐색 메뉴 형태)
      shortcuts.ts   학습 화면 단축키
      paths.ts       resolve()에 넣을 쿼리·해시 접미사를 만드는 hrefSuffix 헬퍼
  routes/            H 8절 경로 구조
  service-worker/    index.ts, tsconfig.json (M6)
```

- 화면 컴포넌트는 `client/repo`와 `client/write/actions`만 부른다. Dexie 표를 화면에서 직접 열지 않는다. 그래야 쓰기가 항상 아웃박스를 거친다(A 3절 규칙 5).
- 계산(큐, 카드 생성, 렌더링 문자열, 검색 정규화)은 `core`를 그대로 import해서 쓴다. 브라우저용으로 다시 구현하지 않는다(F 2절).
- 별칭은 `#lib/…`이고 가져올 때 확장자를 붙인다(A 2절).

## 2. 경로와 레이아웃

H 8절 경로 구조를 그대로 쓴다. 각 레이아웃이 하는 일:

| 파일 | 하는 일 |
|---|---|
| `+layout.svelte` | 테마 적용(10절), 공통 요소 C1~C6·C8 배치, 동기화 엔진 시작(브라우저에서만), `bus` 구독 |
| `(local)/+layout.ts` | `ssr = false`. `load`에서 IndexedDB의 `sync_state`를 읽어 로컬 사본이 없으면 `/login?next=…`로 이동. 초기 전체 풀 중이면 진행 상태 화면을 보여 줌 |
| `(online)/+layout.server.ts` | 서버에서 로그인 검사(I 2절) |
| `(online)/+layout.svelte` | `navigator.onLine`이 거짓이면 본문 대신 `C7` |
| `+error.svelte` | P08. 오프라인이고 캐시에 없는 주소면 `C7` 안내 |

- 학습 화면(`/study/*`)과 폰의 `P09` 편집 하위 화면(`/note-types/[id]`·`/note-types/new`)은 레이아웃에서 탐색 메뉴(`C6`)를 숨긴다. 폰의 `P09` 목록은 설정 `노트 유형` 탭(`/settings?tab=types`)으로 합쳐져 설정 화면과 같은 공통 모바일 헤더·아래쪽 탭을 쓰고, 편집 하위 화면만 공통 헤더와 아래쪽 탭을 숨긴다. `page.url.pathname`의 경로 문자열(`/study`·`/note-types/` 접두사 등)로 판단한다(H 2절, H 8절). `/settings`·`/import`와 같이 `/note-types/…`에서도 사이드바·아래쪽 탭의 "설정"을 활성으로 강조한다.
- 공통 셸: 데스크톱은 `AppNav`(사이드바), 폰은 `AppNav`(하단 탭 4개)와 `MobileHeader`(상단 Dims + 상태 칩)를 `+layout.svelte`에서 배치한다. 사이드바 접기 상태는 `localStorage` 키 `dims.sidebar`에만 저장하고(`dims.sidebar`는 서버에 동기화하지 않는다), 접기 버튼은 `aria-expanded`·`aria-label`을 갖는다. 접었을 때 폭은 64px이고 아이콘만 보이며 AI 검토 대기 배지의 접근 가능한 이름은 유지한다.
- AI 검토 대기 배지는 `note` 표에서 `status`가 `draft`/`pending_delete`이고 `deleted_at`이 없는 행을 한 번의 Dexie 인덱스 count 쿼리로 세어 `bus`의 `note` 테이블 메시지에 갱신한다. 노트 목록 AI 검토 탭 배지와 같은 계산 모듈(`ui/notes/review-count.ts`의 상태 목록·판정·count 쿼리)을 재사용한다. 0이면 숨김, 99 초과는 `99+`, 링크의 접근 가능한 이름은 "검토 대기 N건"이다. 파생 값이므로 별도 저장하지 않으며 5만 장 경로(`ui/notes/virtual.ts`)는 바꾸지 않는다.
- 사이드바 하단 `StatusBar`(variant `sidebar`)는 상태 첫 줄 + `오후 2:32 · 미전송 0건` 둘째 줄을 표시하고 클릭 시 수동 동기화한다. 로그인 만료(`401`, `auth_required`) 상태에서는 첫 줄 "다시 로그인 필요"를 유지하고 둘째 줄 메타(접힌 아이콘 전용 상태의 접근성 이름·툴팁 포함)를 "눌러서 로그인 · 미전송 N건"으로 표시하며 클릭 시 `/login?next=현재 주소`로 이동한다. 오프라인 등 그 밖의 상태는 `시각 · 미전송 N건`을 유지한다. 로컬 쓰기(덱·노트·학습 등)가 커밋되면 온라인 여부와 관계없이 엔진이 아웃박스·미업로드 미디어 건수를 다시 읽어 `C1`에 즉시 반영한다(오프라인에서는 이 갱신만 하고 동기화는 예약하지 않는다). 모바일 헤더의 `StatusBar`(variant `header`)는 상태 칩만 표시한다. 정상 상태 문구는 "동기화 완료"를 쓴다. P07 일반 설정에 테마 선택이 있으므로 사이드바 테마 행은 두지 않는다. `/import`에서는 "설정"을 활성으로 강조한다.
- `(local)` 페이지는 데이터를 `load`가 아니라 컴포넌트 안의 상태 객체(4절)로 읽는다. `load`는 IndexedDB 열기와 로그인 판단만 한다. 다른 탭의 변경을 받아 다시 읽어야 하는데 `load`를 다시 돌리면 화면 전체가 다시 그려지기 때문이다.
- 내부 링크와 `goto`는 `$app/paths`의 `resolve()`를 거친 경로만 쓰고, 쿼리·해시는 `ui/paths.ts`의 `hrefSuffix({ query, hash })`로 만들어 `resolve(\`/route${hrefSuffix(...)}\`)` 안에 넣는다. 문자열을 직접 이어 붙이지 않는다.

## 3. IndexedDB 사본 (Dexie)

### 표와 인덱스
B 6절 클라이언트 표와 동기화 대상 표를 Dexie 스키마로 선언한다. 키 문법은 Dexie 문서로 M0에서 확인한다.

| 표 | 기본 키 | 인덱스 | 쓰는 곳 |
|---|---|---|---|
| `settings` | `id` | | 스케줄러·하루 경계 |
| `deck` | `id` | `group_name`, `server_seq`, `deleted_at` | 홈, `DeckPicker`(`Select` 변형), 활성 행 수 |
| `note_type` | `id` | | 유형 목록 |
| `note_type_version` | `id` | `type_id` | 렌더링, 카드 생성 |
| `note` | `id` | `deck_id`, `status`, `[notetype+checksum]`, `updated_at`, `deleted_at` | 목록, 중복 경고, 활성 행 수 |
| `card` | `id` | `note_id`, `[deck_id+suspended+state+due_at]`, `buried_until`, `deleted_at` | 큐, 남은 수, 활성 행 수 |
| `note_tag` | `[note_id+tag]` | `tag`, `note_id`, `deleted_at` | 태그 필터, 자동 완성, 활성 행 수 |
| `review_log` | `id` | `card_id`, `review_time`, `[card_id+review_time]` | 되돌리기, 오늘 수, 기억률 |
| `review_undo` | `id` | `review_id` | 되돌리기 판정 |
| `media` | `sha256` | | 업로드 상태 표시 |
| `outbox` | `device_seq` | `entity_id` | 동기화, 풀 뒤 재적용 |
| `media_cache` | `sha256` | `uploaded`, `last_used_at` | 미디어 표시·업로드 |
| `schema_inbox` | `server_seq` | `entity` | 정의 도착 전 보류 |
| `schema_conflict` | `device_seq` | `note_id` | 버전 충돌 복구함 |
| `sync_state` | 고정 키 `singleton` | | 커서, `device_id`, 시계 오차 |

- `sync_state`는 B 6절 열을 그대로 둔 단일 행이다.
- 검색 색인 표는 두지 않는다. 노트 목록 검색은 `note`를 훑으면서 `core/text.plainText` 결과와 비교한다(E 2절). 5만 장 합성 데이터 측정에서 병목은 IndexedDB 전체 읽기와 45k행 DOM 생성이었고 순수 모델 계산(`buildNoteListItems` 약 390ms)·검색 필터(`filterNoteItems` 약 6ms)는 작았다. 따라서 `note.plain_text` 캐시 열(스키마 변경)은 도입하지 않고 목록 가상 스크롤을 우선한다(P04 구현 메모, A 9절).
- Dexie 스키마 버전은 정수로 올리고, 열 의미가 바뀌는 업그레이드는 B 5절 두 단계 원칙을 따른다.
- `deleted_at` 인덱스는 IndexedDB가 `null`을 인덱스 키로 색인하지 않는 규칙을 이용한다. 활성 행 수 확인(`countActiveRows`)은 표 전체 `count()`에서 `deleted_at` 인덱스로 센 삭제 행 수를 빼서 행을 읽지 않고 센다(F 4절 "건수 확인"). 이 인덱스를 추가하며 Dexie 스키마 버전을 2로 올렸다(기존 사본은 열 데이터 마이그레이션 없이 인덱스만 추가된다).

### 저장소 구현 (`client/repo`)
`core/repo.ts` 인터페이스를 Dexie로 구현한다. 읽기는 모두 `deleted_at`이 빈 행만 돌려주는 것이 기본이고, 동기화 코드만 삭제 행을 함께 다루는 내부 함수를 쓴다.
- 큐 입력(`buildQueuesForTargets`)과 홈 덱·그룹 요약(`summarizeQueuesForTargets`)은 같은 인덱스 읽기 코드를 쓴다. 요청된 덱·그룹 대상에 필요한 활성 덱만 고른 뒤, `[deck_id+suspended+state+due_at]` 인덱스로 상태별 범위(New·Learning·Relearning 전체, Review는 오늘 끝 이전)를 덱별로 병렬로 읽어 삭제·보류·아직 매장된 카드를 거른다. 활성 노트 ID 집합은 `note.status`·`note.deleted_at` 인덱스 키로 만들고, 후보 카드는 ID 오름차순으로 고정해 전체 스캔과 같은 결정적 입력을 만든다(노트 행을 읽지 않는다). `summarizeQueuesForTargets`는 이 큐 결과의 counts·한도·`dueReviews`와 카드 수를 돌려주며 전체 `buildQueuesForTargets`와 동치여야 한다.
- 오늘 큐 미디어 `sha256` 수집(`collectTodayQueueMediaShas`)은 같은 큐 입력으로 오늘 큐 카드 ID를 모은 뒤 그 카드들이 참조하는 노트만 `bulkGet`으로 읽어 필드의 `/media/<sha256>`·`[sound:<sha256>]`을 큐 카드 순서대로 모은다. 미리 받기에서는 중단 신호(`AbortSignal`)와 제어 양보(`yieldTo`)를 받아 덱·노트·카드·스캔을 청크로 나눠 실행한다.
- 학습 세션 스냅샷은 같은 후보 카드 인덱스 읽기로 대상 덱의 카드와 그 카드가 참조하는 활성 노트 행만 한 번 읽어(노트 필드가 필요한 렌더·미리 받기만 노트 행을 읽는다), 설정, 오늘 로그·되돌리기와 함께 메모리에 둔다. 평가 결과로 카드 상태·매장·오늘 로그만 바꿔 `core/queue`를 다시 실행하고 전체 큐 다시 읽기 결과와의 동치 테스트를 둔다.

## 4. 화면 상태와 다시 읽기

- 상태는 Svelte 5 룬으로 만든다. 화면 데이터마다 `*.svelte.ts` 파일에 클래스 하나를 둔다(예: `HomeState`, `StudySession`, `NoteListState`). 클래스는 `$state` 필드와 `reload()`를 갖는다.
- 다시 읽는 계기는 두 가지다.
  1. 이 탭의 로컬 쓰기 또는 동기화 적용이 끝남 → `bus.emit({ tables })`.
  2. 다른 탭에서 `BroadcastChannel('local-db')` 메시지가 옴(F 2절).
  상태 클래스는 자기가 읽는 표가 `tables`에 있을 때만 `reload()`한다. 짧은 시간에 여러 번 오면 다음 애니메이션 프레임에 한 번으로 합친다. `bus.subscribe` 리스너는 메시지와 함께 `{ self }`를 받아 이 탭의 동기 emit과 다른 탭 메시지를 구분한다.
- Dexie의 자체 변경 관찰 기능은 쓰지 않는다. F 2절이 `BroadcastChannel`을 기준으로 정했고, 두 방식을 섞으면 다시 읽기가 두 번 일어난다.
- 불러오는 중 표시: 0.3초가 지나도 첫 결과가 없을 때만 뼈대를 보여 준다(H 2절). 상태 클래스에 `loadedAt`을 두고 컴포넌트가 타이머로 판단한다. 0.3초 전에는 "불러오는 중…" 텍스트나 뼈대를 먼저 띄우지 않는다.

## 5. 로컬 쓰기 경로

### `localWrite`
모든 쓰기는 `client/write/local-write.ts`의 함수 하나를 거친다.

```ts
await localWrite(['note', 'card', 'note_tag'], async (w) => {
  // w.put(table, row), w.softDelete(table, id), w.outbox(kind, entity, entityId, payload)
});
```

- 하나의 Dexie 읽기·쓰기 트랜잭션에서 데이터 변경과 `outbox` 행 추가를 함께 한다(F 3절). `device_seq`는 같은 트랜잭션에서 `sync_state.next_device_seq`를 읽고 올려 받는다.
- 트랜잭션이 끝나면 `bus.emit`과 동기화 예약(6절 "시점")을 한다.
- 시각(`updated_at`, `client_time`)은 `Date.now()`를 호출부에서 한 번 읽어 `w`에 넘긴다. `core` 함수에는 그 값을 인자로 넘긴다.

### 동작별 구현 (`client/write/actions`)

| 동작 | 로컬 변경 | 아웃박스 |
|---|---|---|
| 평가 | `core/scheduler.review` 결과로 카드 갱신, `review_log` 추가, 형제 매장(`bury_siblings`), 거머리 판정 → `leech` 태그·보류 | `review` 1건 + (거머리면) `note_tag` upsert, `card` upsert(`suspended`) |
| 되돌리기 | `review_undo` 추가, `*_before`로 카드 복원, `buried_card_ids` 매장 해제 | `undo` 1건 |
| 카드·노트 매장, 보류·해제 | `card.buried_until` 또는 `suspended` | `card` upsert(해당 열만) |
| 기억 초기화 | `review_log(kind='reset')`, 카드 초기화 | `reset` 카드마다 |
| 노트 추가·수정 | `note` 행, `core/cardgen`으로 카드 생성·되살림·소프트 삭제, 태그 | `note` upsert, `note_tag` upsert·delete. 카드 생성은 op로 보내지 않음(F 3절) |
| 노트 삭제 | `core/cascade`로 카드·태그 소프트 삭제 | `note` delete 1건 |
| AI 검토 승인·거부·확정·취소 | `note.status` 변경 또는 삭제 | `note` upsert 또는 delete |
| 덱 만들기·수정·삭제, 그룹 이름 변경 | `deck` 행(그룹 변경은 소속 덱마다) | `deck` upsert·delete |
| 덱 이동(일괄) | `note.deck_id`와 그 노트의 `card.deck_id` | `note` upsert |
| 노트 유형 저장 | 새 `note_type_version`(UUIDv7) + `note_type.current_version_id` | `note_type` upsert(payload에 버전 전체, F 5절) |
| 새 버전 적용(D11) | `core/notetype.planVersionApply` 결과로 노트 필드·`version_id`, 카드 | `note` upsert(원래 버전 ID 포함, F 5절) |
| 설정 변경 | `settings` 행 | `settings` upsert |

- 노트 저장 전에 `core/notetype` 검증과 `cardgen` 결과 0장 검사를 한다. 실패하면 쓰기를 시작하지 않는다(D 1절).
- 덱 이름 중복은 같은 그룹 안에서 로컬 사본으로 먼저 막는다(D01). 다른 기기와의 충돌은 서버가 ` (2)`로 해결하고 풀로 돌아온다.

## 6. 동기화 클라이언트

### 실행 순서 (`sync/engine.ts`)
`requestSync(reason)`이 불리면:

1. `navigator.locks.request('sync', …)` 안에서 실행한다. 잠금을 기다리는 요청이 이미 있으면 새 요청은 그 요청에 합친다(F 2절).
2. 미디어 업로드 → 푸시 → 풀 순서(F 4절).
3. 끝나면 `bus.emit`, 상태(`C1`) 갱신, 미전송이 남았으면 30초 재시도 예약.

동기화가 끝나면 오늘 큐 미디어를 미리 받는다(F 2절). 유휴 시점(`requestIdleCallback`, 대체 타이머)에 백그라운드로 예약하고, 새 동기화·이 기기 초기화·기기 변경(D12)이 시작되면 예약·진행 중인 작업을 취소한다. 기기·하루 경계·10분 구간·`last_server_seq`·`next_device_seq`·`ack_seq` 조합이 지난 성공한 미리 받기와 같으면 `localStorage` `dims.prefetch-signature` 서명으로 건너뛴다. 실패한 파일이 있으면 서명을 기록하지 않고 다음 성공 동기화에서 다시 시도한다.

엔진 상태는 `idle | syncing | offline | auth_required | device_revoked | device_changed | upgrade_required | error`이고 `StatusBar`(C1)가 이 값을 그린다. `SyncStatus.pullProgress`는 진행 중인 풀에서 지금까지 받은 원시 행 수 `{ notes, media }`(없으면 `null`)이며, 풀 루프를 시작할 때 0으로 두고 페이지마다 `rows.note`·`rows.media` 수를 더하며 실행이 끝나면 `null`로 지운다. 서버가 전체 건수를 주지 않으므로 P01 초기 동기화 화면은 이 값만 건수로 보여 주고 비율은 표시하지 않는다.

### 시점 (`sync/triggers.ts`)
F 4절 "시점"을 그대로 건다: 로컬 쓰기 후 1초 디바운스(온라인일 때만), 앱 시작, `online` 이벤트, `visibilitychange`로 보이게 될 때, 학습 화면 진입, 미전송이 있으면 30초마다, 수동 버튼. 앱 시작과 수동 버튼만 풀에 `counts=1`을 붙인다. 로컬 쓰기 후에는 디바운스와 별도로 엔진의 아웃박스·미디어 건수 재읽기(`refreshPending()`)를 온라인·오프라인 모두 호출해 `SyncStatus.pending`·`mediaPending`을 즉시 갱신한다.

### 미디어 업로드 (`sync/media-upload.ts`)
`media_cache`에서 `uploaded = false`인 파일을 하나씩 `POST /api/v1/media`로 올린다. 성공하면 `uploaded = true`, 실패하면 `upload_error`를 남기고 다음 파일로 간다. 실패가 있어도 푸시는 계속한다(F 4절).

### 푸시 (`sync/push.ts`)
1. 아웃박스를 `device_seq` 순으로 최대 500건 읽어 `{ protocol, device_id, ack_seq, ops }`를 보낸다.
2. 결과별 처리:
   - `applied`, `duplicate`, `conflict_resolved`: 아웃박스에서 지운다. `conflict_resolved`의 `renamed_to`는 로컬 덱 이름에 반영하고 토스트(C5).
   - `rejected` 버전 충돌: 원문을 `schema_conflict`로 옮긴 뒤 아웃박스에서 지운다(F 4절).
   - 그 밖의 `rejected`: 아웃박스에서 지우고 토스트와 설정 기기 섹션 오류 목록에 남긴다.
   - 노트 upsert의 `card_ids`: 로컬 카드 목록과 맞춘다(F 5절 3단계).
3. `ack_seq`를 결과 보관까지 끝낸 마지막 연속 번호로 올린다. 아웃박스가 500건보다 많으면 반복한다.
4. `server_time`으로 시계 오차를 계산해 `sync_state.clock_offset_ms`에 저장. 5분 넘으면 `C3`.
5. 응답을 잃으면 같은 op를 그대로 다시 보낸다. 새 `device_seq`를 만들지 않는다(AGENTS.md).

### 풀 (`sync/pull.ts`)
1. `since = sync_state.last_server_seq`로 요청하고, 저장된 `epoch = sync_state.server_epoch`가 있을 때만 `epoch` 쿼리를 함께 보낸다(첫 풀은 생략). `since=0`으로 시작한 전체 풀(첫 로그인·`410` 복구·이 기기 초기화)은 첫 페이지 응답의 `purged_through_seq`를 기억했다가 `since > 0`인 후속 페이지에 `full_purge_seq`로 보내고, 증분 풀에는 보내지 않는다(F 4절).
2. 응답 한 페이지를 Dexie 트랜잭션 하나로 적용한다(F 4절):
   - 행 적용 순서: `note_type_version` → `note_type` → `deck` → `note` → `card` → `note_tag` → `review_log`·`review_undo` → `settings`·`media`.
   - 페이지의 행은 표별로 모아 `bulkPut` 한 번으로 쓴다. 같은 표 안의 행 순서는 서버 응답 순서를 유지한다(F 4절).
   - 참조하는 정의가 아직 없는 행은 `schema_inbox`에 넣고, 정의가 도착한 페이지에서 꺼내 적용한다(F 5절).
   - 로컬 임시 `review_log`·`review_undo`(`server_seq = 0`)가 있을 때만 중복을 병합하고, 없으면 인덱스 개수 확인으로 건너뛴다(F 4절).
   - 아웃박스에 남은 op가 있는 행은 덮어쓴 뒤 그 op들을 `device_seq` 순으로 로컬에서 다시 적용한다.
   - `last_server_seq`, `server_epoch`, `last_backup_at` 저장.
3. `has_more`면 반복한다. 페이지를 받을 때마다 `SyncStatus.pullProgress`에 받은 `note`·`media` 행 수를 누적한다. 마지막 페이지에 `counts`가 있고 아웃박스가 비어 있으면 로컬 활성 행 수와 비교해 다르면 설정 기기 섹션에 경고를 남긴다. 로컬 활성 행 수는 `deleted_at` 인덱스로 삭제 행만 세어 전체 `count()`에서 빼고 행을 읽지 않는다(F 4절).
4. 학습 화면이 열려 있으면 풀이 끝난 뒤 남은 큐를 다시 계산한다(보고 있는 카드 유지, F 4절).
5. 풀이가 성공하면 동기화 결과를 바로 반환하고, 오늘 큐의 카드가 참조하는 미디어 미리 받기를 유휴 시점(`requestIdleCallback`, 대체 타이머)에 백그라운드로 예약한다(F 2절).

### 미디어 미리 받기 (`sync/engine.ts`, `media/cache.ts`)
- 성공한 동기화(풀·초기화 포함) 뒤 `prefetchMedia`와 `collectTodayQueueMediaShas`를 백그라운드로 실행한다. 동기화 결과·로그인 화면 이동은 미리 받기를 기다리지 않고, 수집·다운로드는 청크 사이에 제어를 양보해 홈 렌더·첫 입력을 막지 않는다.
- 새 동기화, 이 기기 초기화, 기기 변경(D12)이 시작되면 예약된 작업을 취소하고 진행 중인 수집·다운로드를 중단한다. 캐시에 이미 있는 파일은 건너뛰므로 다음 성공 동기화에서 캐시에 없는 파일만 다시 받는다. 받은 파일이 있을 때만 `media_cache` 표 변경을 버스로 알린다.
- 미디어 업로드 규칙(`uploaded = false`인 첨부를 1개씩 업로드)과 충돌하지 않도록 미리 받기는 `uploaded = 1` 캐시 행만 쓰고, 이미 있는 `media_cache` 행은 덮어쓰지 않는다(F 2·4절).
- 미리 받기 서명은 기기·하루 경계·10분 구간·`last_server_seq`·`next_device_seq`·`ack_seq` 조합으로 만든다. 지난 성공한 미리 받기와 같으면 수집·다운로드를 시작하지 않는다. 실패한 파일이 있으면 서명을 기록하지 않아 다음 성공 동기화에서 다시 시도하고, 중단된 작업도 서명을 기록하지 않는다(F 2절).

### 상태 코드 처리 (`sync/engine.ts`)

| 응답 | 처리 |
|---|---|
| `401` | 엔진 상태 `auth_required`, `C1`에 "다시 로그인 필요"와 메타 "눌러서 로그인 · 미전송 N건". 화면 이동 없음. 로컬 쓰기는 계속 아웃박스에 쌓음(F 6절) |
| `403` (기기 폐기) | 엔진 상태 `device_revoked`, `C1`에 "이 기기는 폐기됨 · 다시 로그인". 화면 이동 없음. 동기화 재시도를 멈춤(F 6절) |
| `410` | 미전송 푸시 → `schema_conflict`·`schema_inbox`는 보존 → 동기화 사본 표 비움 → `since=0` 전체 풀(`full_purge_seq` 이어받기, F 6절). 자동 복구는 한 번의 동기화 실행당 최대 한 번이고 재시도 중 또 `410`이면 오류로 멈춘다. "이 기기 초기화"는 로컬을 비우기 전 전체 페이지를 메모리로 받는 동안 `410`이면 사본을 유지한 채 한 번 다시 받는다 |
| `426` | 아웃박스 보존, 엔진 상태 `upgrade_required`, `C4` 전체 화면 |
| 네트워크 오류 | `offline`. `online` 이벤트나 30초 재시도에서 다시 |

로그인 뒤 기기 확인(`client/session.ts`): 로그인 요청에 저장된 `sync_state.device_id`를 함께 보내고, 응답의 `device_id`와 비교한다.
- 같거나 저장된 값이 없었으면(첫 로그인) 새 `device_id`를 저장하고 동기화를 이어 간다.
- 다르면 새 `device_id`를 저장하고 엔진 상태를 `device_changed`로 둔다. 아웃박스가 비어 있으면 바로 `idle`로 돌아간다. 남아 있으면 동기화를 멈추고 `D12`에 건수(변경·미업로드 미디어)를 보여 준다. 시작 상태가 `401`이었어도(세션 만료와 폐기가 겹침) 같게 처리한다(F 6절).
  - "새 기기로 보내기": 한 Dexie 트랜잭션에서 아웃박스 행을 `device_seq` 순서 그대로 `next_device_seq = 1`부터 새로 번호 매기고 `ack_seq = 0`으로 되돌린 뒤 동기화를 시작한다. 미업로드 미디어는 `sha256`이 같으므로 그대로 둔다.
  - "버리기": 아웃박스를 비우고 미업로드 미디어(`uploaded = false`)를 `media_cache`에서 지운 뒤, 동기화 사본 표를 비우고 `since=0` 전체 풀로 서버 상태에 맞춘다. 버린 변경이 로컬 사본에 남지 않게 하기 위해서다. `schema_conflict`·`schema_inbox`는 보존한다.
  - D12는 전역 `DeviceChangeDialog` 한 곳에서 그린다. 런타임 시작(`ui/runtime.ts`) 시 저장된 기기 변경 표시(`localStorage` `dims-device-change`)와 아웃박스·미업로드 미디어 대기를 확인해, 남아 있으면 트리거를 시작하지 않고 엔진을 `device_changed`로 멈춘 채 D12를 다시 연다. 새로고침·같은 세션으로 `/` 직접 진입·P01 새로고침에서도 선택 전에는 미디어 업로드·푸시·풀이 나가지 않는다. 선택을 마치면 엔진을 `idle`로 되돌리고 시작 동기화를 이어 간다.

## 7. 카드 렌더링 (`CardView`)

D 4절 처리 순서 중 3~5단계를 맡는다.

1. `core/render.renderFaces`로 앞면·뒷면 HTML 문자열을 받는다.
2. DOMPurify로 정제한다. 설정은 모드별 두 개(`blocks`, `html`)를 모듈 수준에서 한 번 만든다. 허용 태그·속성은 D 4절 3단계 목록 그대로이고, `/media/<sha256>`이 아닌 `src`는 훅(`uponSanitizeAttribute`류, M1에서 DOMPurify 3 문서로 확인)으로 지운다. 정제 결과 문자열은 이 단계에서 바꾸지 않는다.
   - 정제 직후 DOM에 넣기 전 단계에서 `<img>`·`<audio>`의 `/media/<sha256>` `src`만 정확히 골라 data 속성(예: `data-media-src`)으로 옮기고 `src`를 제거한다. 초기 HTML/Shadow DOM 삽입 시점에 원본 `/media/...` `src`가 없으므로 아직 업로드되지 않은 로컬 첨부를 먼저 요청하지 않는다(D 4절 4단계).
3. 미디어 주소 해석: 2단계에서 data 속성으로 옮긴 `img`, `audio`의 `/media/<sha256>`을 찾아 `media/resolve.ts`로 바꾼다.
   - `media_cache`에 있으면 `URL.createObjectURL(blob)`을 `src`로 설정하고 data 속성을 지운다. 만든 URL은 컴포넌트가 목록으로 들고 있다가 카드가 바뀌거나 언마운트될 때 `revokeObjectURL`.
   - 없고 온라인이면 해석이 끝난 뒤에만 원래 `/media/<sha256>` 주소를 `src`로 되돌려 쓰고, 뒤에서 `fetch`로 받아 `media_cache`에 넣는다.
   - 없고 오프라인이면 "미디어 없음" 자리 표시 요소로 바꾼다.
   - 표시한 파일은 `last_used_at`을 갱신한다(캐시 정리 기준).
4. 블록 방식: 카드 영역 요소에 그대로 넣는다. 앱 기본 카드 스타일(`card-base.css`)이 적용된다. 기본 방식 전용 표제·본문·보조 규칙은 `.card-host[data-card-mode="blocks"]`·`data-card-face` 호스트 속성으로 한정해 HTML 방식의 사용자 템플릿에 영향을 주지 않는다(D 4절).
5. HTML 방식: 호스트 요소에 `attachShadow({ mode: 'open' })`, 뿌리 `<div class="card front|back">`에 넣고, `core/render/css.sanitizeCss` 결과(사용자 CSS, 불균형 문법은 제거됨)와 기본 카드 스타일을 한 `CSSStyleSheet`로, `HOST_CONTAINMENT_CSS`(`:host { contain: layout paint !important; overflow: hidden !important }`)를 별도 `CSSStyleSheet`로 만들어 `shadow.adoptedStyleSheets = [userSheet, containmentSheet]`로 붙인다. `replaceSync`를 못 쓰는 환경은 같은 내용을 별도 `<style>` 요소 두 개로 넣는다(containment를 사용자 CSS 문자열에 이어 붙이지 않는다). 같은 유형 버전의 시트는 캐시해 카드마다 다시 해석하지 않고 containment 시트는 한 번만 만든다.
6. 다크 모드는 앱 테마 변수(`--dims-*`)가 상속으로 Shadow DOM 안에 이어지는 것으로만 맞춘다(D 4절). 사용자 CSS의 `:host`·`:host(...)`·`:host-context` 선택자는 정제 단계에서 제거되므로 `data-theme`를 호스트에 달아 `:host([data-theme="dark"])`로 맞추는 방식은 쓰지 않는다.
7. 입력형(`type`) 카드는 앞면 아래 입력창을 `CardView` 밖의 Svelte 컴포넌트로 그리고, 정답 보기 시 `core/render/typediff` 결과를 뒷면 위에 그린다.

`{@html}`은 2단계 정제 결과를 넣는 이 컴포넌트 한 곳에서만 쓴다. 다른 컴포넌트에서 `{@html}`을 쓰지 않는다(AGENTS.md).

## 8. 화면별 구현 메모

### 오류·공통 상태 (P08, C3·C4·C7·C9)
- `+error.svelte`와 `OnlineRequired.svelte`는 같은 카드 스타일(폭 480px, `--dims-line` 테두리, `--dims-radius-lg`, 왼쪽 정렬)과 `StatusPill` 칩을 쓴다. 404는 neutral 칩과 요청 경로, 500은 danger 칩·도움말 한 줄, C7은 warning 칩·하단 도움말을 둔다. C7 모바일은 상단 오프라인 띠(`app.status.pending`, `formatSyncAge(lastSyncedAt, now)`)와 전폭 세로 버튼을 쓴다.
- `AlertBanner`에 `inline`·`icon` 옵션을 추가해 상단 한 줄 배너에 재사용한다. 기본 스택형 모양은 다른 화면에서 그대로 쓴다. 두 모양 모두 H 2절 알림 배너의 3톤·규격 토큰(`--dims-banner-*`)을 쓰고 `color-mix` 테두리를 두지 않는다(현재 톤 이름은 `warning`·`alert`→Warning, `neutral`·`success`→Neutral, `action`→Action으로 매핑). C3는 경고 톤·시계 아이콘·`동기화 상태` 링크(`/settings?tab=devices`), C9는 중립 톤·알림 아이콘·`학습 설정` 링크(`/settings?tab=general`)다. C9는 홈 경로에서만 `homeState.limitWarning`을 읽어 C3와 같은 `.global-banner` 묶음에 8px 간격으로 쌓는다.
- `UpgradeRequiredModal`은 화면 위 24% 스크림(`--dims-dialog-scrim`)과 480px 공용 대화상자 셸(`--dims-dialog-width-narrow`·16px 반경·`--dims-line` 1px 테두리·`--dims-shadow-dialog`·22px Bold 제목) 모달로 칩·제목·안내문·보존 데이터 요약·전폭 버튼을 그린다. 요약 문자열은 `ui/states.ts`의 `preservedDataSummary(pendingChanges, pendingMedia)`가 만들고 값은 `app.status.pending`·`mediaPending`(로컬 아웃박스·`media_cache`에서 센 실제 수)이다. 버튼은 새로고침만 하고 로컬 데이터를 지우지 않는다(F 4절).

### 로그인 (P01) — `routes/login/+page.svelte`
- 브랜드는 데스크톱(카드 안 세로 가운데 정렬: 36px 마크·"Dims"·"개인 학습 공간에 로그인하세요")과 모바일(카드 밖 위: 로고+제목 한 줄·"오프라인 우선 간격 반복 학습")을 CSS로 전환한다. 마크는 사이드바·폰 공통 헤더와 같은 공용 `BrandMark` 컴포넌트를 재사용한다(모바일 34px). `BrandMark`는 Figma의 카드가 뒤에서 겹친 체크 마크로, 앞 카드는 `--dims-ink` 배경·흰 체크(`Icon check`)이고 뒤 카드가 왼쪽 위로 살짝 돌아가며 겹친 모양을 CSS로 그린다. 새 `{@html}`·인라인 SVG를 추가하지 않는다.
- 카드는 그림자 없이 `--dims-line` 테두리와 `--dims-radius-lg`를 쓰고 폭은 `--dims-auth-card-w`(400px), 데스크톱 안쪽 여백은 위 40px·좌우 36px·아래 36px(테두리 포함 400×379·내용 폭 326), 배경 `--dims-paper`다. 데스크톱 브랜드 세로 간격은 12px, 브랜드 부제는 14px Regular/1.5다. 로그인 버튼 높이는 `--dims-field-h`(44px), 셸 배경은 `--dims-canvas` 단색이다.
- 비밀번호 보기 토글은 `TextField`의 `action` 슬롯에 버튼을 두고 입력값은 그대로 둔 채 `type`만 `password`/`text`로 바꾼다. `aria-pressed`·`aria-label`을 붙이고 잠김(`lockState.inputDisabled`)이면 비활성화한다. 데스크톱은 눈 아이콘, 모바일은 "보기"/"숨기기" 텍스트를 보여 준다.
- 힌트는 폼 안에서 순서를 바꿔 데스크톱에서는 입력 아래, 모바일에서는 버튼 아래에 둔다. 문구는 바꾸지 않는다.
- 초기 동기화 진행 상태는 `app.status.pullProgress`의 받은 노트·미디어 수를 `ui/login-sync.ts`의 `initialSyncCountLabel()`로 표시한다. 전체 건수를 모르므로 진행 막대는 `role="progressbar"`에 `aria-valuenow`를 두지 않은 불확정 애니메이션이고 퍼센트를 표시하지 않는다. `prefers-reduced-motion`에서는 애니메이션을 끈다.
- 가로 모바일(`max-height: 500px and orientation: landscape`)은 카드를 행 배치로 유지하되 새 카드 모양·토글을 그대로 쓴다.

### 학습 (P03) — `StudySession`
- 화면은 `StudyScreen`이 상태·단축키·완료 타이머·편집/도움말 대화상자와 단계 전환을 소유하고, 상단 바는 `StudyHeader`, 남은 카드 줄과 카드 영역은 `StudyCard`, 정답 보기·평가 조작은 `StudyControls` 컴포넌트로 나눈다. 완료 문구·빈칸 표시·입력형 정답 판정·간격 라벨 같은 순수 계산은 `study-view.ts`에 둔다.
- 진입 시 `requestSync('study')`를 기다리지 않고 로컬 큐로 시작한다.
- 큐 계산: 대상 덱(또는 그룹의 덱 목록)의 카드를 `[deck_id+suspended+state+due_at]` 인덱스로 거른 뒤 `core/queue.build`에 넣는다. 홈처럼 여러 덱·그룹을 한 번에 계산해도 대상 덱마다 같은 인덱스 범위로 후보 카드와 활성 노트 ID 집합만 읽고 표 전체 스캔은 하지 않는다(I 3절, J 3절). 입력은 카드 ID 오름차순으로 고정한다. 오늘 로그 요약은 `review_log`의 `review_time ≥ dayStart`로 센다.
- 상태: `current`, `revealed`, `typedAnswer`, `undoStack`(최대 10, 같은 세션), `remaining`. 회전이나 화면 크기 변경에도 이 객체를 그대로 두므로 카드·공개 여부·입력값이 유지된다(H P03).
- 평가 후 바로 다음 카드로 넘어간다. 토스트를 띄우지 않는다(거머리 제외). 평가 로컬 쓰기가 끝나면 `reviewCardLocally`가 돌려준 갱신 카드·매장 카드·로그로 세션 스냅샷을 증분 갱신하고 `core/queue`로 다음 카드를 고른다. 다음 카드의 앞·뒷면은 스냅샷의 카드·노트(덱·유형 정의·태그 캐시 포함)로 그리고 `previewIntervals`만 새로 계산한다. `bus` 구독은 같은 탭 평가 알림(`meta.self && origin === 'local'`)을 무시하고, 동기화 적용·다른 탭 메시지는 스냅샷을 다시 읽어 남은 수를 갱신하되 현재 카드 표시는 유지한다. 되돌리기·매장·보류·편집 저장·하루 경계 통과·완료 대기 타이머는 `reload()`로 전체를 다시 읽는다(C 4절).
- 평가 버튼의 다음 간격은 카드가 바뀔 때 `previewIntervals`로 한 번 계산한다.
- 오입력 방지: 정답 공개 직후 300ms 동안 평가 버튼과 카드 영역 탭 입력을 무시한다(H P03). 시간 값은 실제 기기에서 조정한다.
- 단축키(`ui/shortcuts.ts`): G 1절 표. `keydown`을 학습 화면에서만 등록한다. 입력형 입력창에 포커스가 있으면 `Enter` 외 단축키를 모두 무시한다. 도움말이나 D06 편집 패널이 열려 있으면 단축키를 끄고(`dialogOpen`), 열려 있는 동안 `reveal`·`rate`도 실행하지 않는다. 한글 입력기 조합 중(`event.isComposing`)인 키는 무시한다.
- 편집(D06): [편집]·✎ 버튼과 `E` 단축키가 `/notes/[id]` 이동 대신 `NoteEditor` `mode="study"`를 연다. 데스크톱은 오른쪽 오버레이 패널(약 440px)과 어두운 덮개, 폰은 전체 화면 시트이며 `sheet` prop은 `detectDevice() === 'phone'`(가로 폰 포함, resize 때 갱신)으로 판단한다. 폰 시트 헤더의 `취소` 버튼은 44×44px 히트 영역을 두고, 편집/미리보기 분할 탭은 공용 `Tabs`(높이 34px·항목 26px)를 쓴다. 패널은 `role="dialog"`·`aria-modal`에 포커스 가두기와 이전 포커스 복귀를 두고, Esc는 변경이 있으면 이탈 확인을 거친다. 편집 폼은 기존 `NoteEditor`의 필드·태그·미디어 첨부·검증·저장 경로를 재사용하고, 유형/덱은 정보 행으로 고정 표시한다. 저장 후 패널을 닫으면 `studyState.refreshCurrent()`가 같은 카드를 다시 읽어 렌더링하되 `revealed`·`revealedAt`·입력값을 보존하고, 카드가 없어졌으면 `reload()`로 다음 카드로 간다.
- 완료 상태: 남은 학습 단계 카드의 가장 이른 `due_at`으로 "N분 뒤 카드 M장"을 보여 주고, 그 시각에 큐를 다시 계산하는 타이머를 건다. 완료 카드의 3칸 통계(학습한 카드·학습 시간·다시)는 홈 오늘 요약과 같은 `client/repo` 요약 함수(`review_log`에서 오늘 구간·되돌린 복습 제외)로 계산하고, 한도 칩 값은 `settings.newPerDay`·`reviewsPerDay`를 그대로 표시한다.
- 화면 구성: 상단 바는 데스크톱 브레드크럼(그룹 > 덱)·동기화 상태·[편집]·⋯ 메뉴, 모바일은 뒤로·덱명·✎·⋯다. 상단 바(`StudyHeader`)는 데스크톱 높이 80px·`--dims-paper` 배경이고, 셸(`StudyScreen`)은 `--dims-canvas` 배경이다. 데스크톱 학습 영역은 헤더 아래 74px(상단 y=154px)에서 시작하며 카드 영역 최소 높이는 480px다. 카드 위에는 신규·학습 중·복습 색 점 카운트를 둔 남은 카드 줄을 같은 폭으로 두고, 카드 컬럼은 최대 808px 가운데 정렬이다. 입력형 입력창은 카드 안에 두고 정답 후 `--dims-canvas` 배경·`--dims-line` 테두리·높이 64px의 `내 답` 상자(diff)와 구분선·`정답`·해설을 보여 준다(상자 안에는 라벨을 그리지 않고 `role="group" aria-label="내 답"`만 둔다). 빈칸 채우기는 카드 안에 "빈칸 채우기" 칩과 최대 폭 480px·28px Bold/1.55 문장, 180×63px·`--dims-active`·반경 12px의 `[···]` 빈칸 상자를 그리고, 정답 공개 후 같은 상자에 정답을 채운 뒤 구분선 아래 메모 제목(15px Bold)·설명(16px Regular muted)을 보여 준다. `StudyCardView`는 빈칸 `backHtml`을 문장과 메모로 나누는 `core/render`의 `renderClozeBackParts`를 쓴다. 완료 화면 제목(`StudyCompletion`)은 26px Bold/1.35다.
- 카드 뒷면: 블록 방식(`blocks`) 카드(기본 유형 `basic`·`reversed`·`type`과 사용자 정의 블록 템플릿)는 정답 공개 후 앞면을 위에 유지한 채 구분선 아래 뒷면 계층을 보여 준다. `type`·`cloze`는 전용 칩·상자 레이아웃을 우선하고, HTML/CSS 사용자 템플릿(`html`)은 뒷면만 렌더한다. D07은 `ConfirmDialog`의 `variant="help"`(520px `--dims-dialog-width-help`, 28px 패딩·16px 간격, 20px Bold 제목, 푸터 구분선 없음, 45% 스크림)로 칩·제목·경고 상자·등급 4행·[확인] 하나를 그린다.

### 홈 (P02)
- 그룹·덱별 신규·학습 중·복습 예정 수는 `core/queue.counts`로 계산한다(전역 한도 반영, H P02). 덱마다 큐 전체를 만들지 않고 수만 센다.
- 오늘 요약과 30일 실제 기억률은 `review_log`에서 계산한다(C 10절). 기억률은 홈을 열 때 한 번, 평가가 있으면 다시. 요약 카드의 날짜는 `homeState`가 `settings.timezone`과 하루 시작 경계로 만든 표시 문자열이다(별도 계산·저장 없음). 덱·그룹 요약에 필요한 오늘 로그(`review_time ≥ dayStart`)만 먼저 읽어 카드 인덱스 기반 요약(`core/queue` 결과의 counts·`dueReviews`·한도·빈 큐 여부)과 함께 첫 화면을 그리고, 약 0.25초 뒤 지난 30일 로그 읽기를 시작해 기억률 칸만 갱신한다. 앞선 데이터가 이미 있는 홈에 다시 들어오면 이전 데이터를 먼저 보여 주고 무거운 다시 읽기는 0.1초 뒤 시작해, 곧바로 다른 화면으로 이동하면 시작 전에 취소한다. 화면을 떠날 때(`stop()`) 대기 중인 읽기·타이머를 취소하고 이전 세대의 결과를 버린다. `reload()`는 두 단계가 끝나면 완료된다(화면은 첫 단계에서 이미 그린다).
- 홈 본문은 페이지 제목 대신 `--dims-tint` 요약 카드 1개(제목·날짜·3지표)와 "내 덱" 줄(제목+덱 만들기 버튼), `DeckTable` 하나로 구성한다. 표 열은 덱 이름·신규·학습 중·복습(색 점)이고 그룹 행과 덱 행을 같은 표에 둔다. 그룹 행은 `--dims-tint` 배경이며 접기 상태는 `DeckTable`의 로컬 상태(기본 펼침)다. 폰에서는 그룹 학습 버튼을 숨기고 그룹 메뉴 안에 둔다. 폰의 `덱 만들기`·`CSV 임포트` 버튼은 공용 버튼의 44px 터치 높이를 그대로 쓰고 화면 규칙으로 40px로 덮지 않는다. 폰 덱 표는 헤더 36px·행 50px를 유지하도록 행 셀의 위아래 패딩을 0으로 두고 링크 최소 높이 40px를 행 안에 둔다.
- 홈 본문은 페이지 제목 대신 `--dims-tint` 요약 카드 1개(반경 `--dims-radius-summary` 16px, 제목 26px Bold/1.25·날짜 14px Regular/1.5·지표 라벨 14px Medium·숫자 28px Bold/1.2·단위 15px Medium, 지표 사이 1×62px 세로 구분선은 위 33px·`--dims-border-control`)와 "내 덱" 줄(제목+덱 만들기 버튼), `DeckTable` 하나로 구성한다. 표 열은 덱 이름·신규·학습 중·복습(색 점)이고 그룹 행과 덱 행을 같은 표에 둔다. 그룹 행은 `--dims-tint` 배경이며 접기 상태는 `DeckTable`의 로컬 상태(기본 펼침)다. 폰에서는 그룹 학습 버튼을 숨기고 그룹 메뉴 안에 둔다.
- `GroupMenu`는 그룹 ⋯ 메뉴를 공용 `PopupMenu`으로 감싸 버튼(`aria-haspopup="menu"`, `aria-expanded`)과 `role="menu"` 목록을 그린다. 위아래 방향키·Home/End로 항목을 이동하고 Esc로 닫은 뒤 버튼으로 포커스를 돌린다. 항목은 그룹 학습(링크)과 그룹 이름 변경(D01)이다. 덱 ⋯ 메뉴도 공용 `PopupMenu`에 아이콘과 문구("덱 수정"·"덱 삭제")를 둔다.
- 빈 상태는 `EmptyState`에 폴더 아이콘 배지를 붙여 "아직 만든 덱이 없습니다" 문구와 "덱 만들기"·"CSV 임포트" 버튼을 유지한다. 홈 빈 상태 카드는 936×301px 기준으로 위아래 64px 안쪽 여백(테두리 포함 65px)·아이콘 배지 48px(아래 16px)·제목 18px Bold/1.35·설명 14px Regular/1.5·버튼 줄 위 16px·버튼 간격 10px·높이 40px이며 `덱 만들기`는 앞에 `plus` 아이콘이 있는 주요 버튼(Figma `112:5692`의 `+` 글자는 접근 가능한 이름을 "덱 만들기"로 유지하려고 아이콘으로 구현하므로 102px보다 몇 px 넓다), `CSV 임포트`는 보조 버튼(105px)이다.
- D01/D02는 공용 `ConfirmDialog` 기본 셸(528px·16px 반경·`--dims-line` 1px 테두리·`--dims-shadow-dialog`, 닫기 X 옵션·확인 버튼 아이콘 옵션)을 쓴다. `DeckDialog`의 설명은 여러 줄 입력이고, `DeckDeleteDialog`는 경로(그룹 / 덱)·통계 상자(삭제할 노트 개·삭제할 카드 장, 반경 12px `--dims-dialog-section-radius`·기준 높이 80px)·위험색 경고문을 보여 준다. 통계 값은 확인창을 열 때 로컬 사본의 활성 노트와 삭제되지 않은 카드에서 센 값이다.
- C9 조건(밀린 복습 > 신규 한도 × 10)은 하루 복습 한도로 자르기 전 오늘 끝 이전이 `due_at`인 활성 복습 카드 수로 계산한다.

### 노트 목록 (P04)
- 필터는 인덱스가 있는 조건(`deck_id`, `status`, `tag`)으로 먼저 줄이고, 나머지(텍스트, 카드 상태, 보류, 거머리)는 메모리에서 거른다.
- 필터 바는 검색·덱·노트 유형·태그·[필터]의 한 줄이고, 나머지 조건과 초기화는 [필터] 팝오버 안에 둔다. 데스크톱 검색 입력·선택 3개(`NoteFilterSelect` 42px)·[필터] 버튼은 모두 높이 42px(`--dims-field-filter-h`)이고 선택 3개 폭은 155/132/110px, [필터] 버튼은 폭 127px·14px Medium/1.5다. 노트 목록 헤더의 `노트 추가` 링크는 공용 `Button` Primary와 같은 토큰·14px Medium/1.5·자간 -0.07px·높이 40px·최소 폭 116px이다. 폰은 `detectDevice() === 'phone'`(가로 폰 포함, 창 폭 768px 미만 포함)으로 카드 목록과 칩형 필터 줄을 그린다. 검색 입력의 접근성 이름 "검색", 거머리 체크박스 "거머리만", `n / m개` 표시는 유지한다.
- 검색 줄과 상세 패널의 값 선택은 단일 선택 콤보박스(`aria-expanded`·`aria-controls`·`aria-activedescendant`)와 `MenuPanel` 위의 선택 목록(`listbox`·`option`)으로 통일한다. 방향키·Home/End·문자 검색으로 옵션을 탐색하고 Enter·Space·Tab으로 선택하며 Esc로 취소한다. 열린 목록이 있으면 Esc가 목록만 먼저 닫고, 다음 Esc는 포커스 위치와 무관하게 패널을 닫으며 열기 버튼으로 포커스를 돌린다. 현재 값이 옵션에 없으면 첫 옵션을 선택된 것으로 표시하지 않으며, 덱·노트 유형·태그 옵션에서 사라진 필터 값은 `all`로 정규화해 표시 값과 실제 목록 필터를 맞춘다. 바깥 클릭은 목록과 상세 필터를 닫으면서 클릭 대상의 동작을 실행한다.
- 폰 필터 줄(`NoteFilters`)은 선택 콤보박스 칩 3종(덱·노트 유형·태그)과 거머리 칩·필터 아이콘 버튼이 모두 같은 칩 규격을 쓴다: 높이 26px, `padding: 4px 8px`, `border-radius: 999px`, 배경 `--dims-soft`, 1px 테두리 `--dims-line`, 글자 11px Medium(500)·줄높이 1.45, 색 `--dims-body`(Figma `Filters` 프레임의 `Pill` 4개 값). 필터 아이콘 버튼은 Figma 모바일 노트 목록 프레임에 없는 앱 고유 버튼(기준 없음)이라 같은 칩 규격에 아이콘 16px로 맞춘다. 거머리·필터 버튼은 44px 터치 래퍼 안에 두고 `::after`로 `max(100%, 44px)` 히트 영역을 확보해 시각 크기와 별개로 H 2절 44px 규칙을 지킨다. 필터 아이콘 버튼은 시각 `44×26px`(아이콘 16px, 최소 폭 `--dims-field-h` 44px)이고 44px 래퍼 덕분에 가로 스크롤 경계에서도 히트 영역이 잘리지 않는다. 활성 상태는 기존 토큰(`--dims-ink` 테두리·`--dims-active` 배경)을 유지한다.
- 목록은 고정 높이 스크롤 컨테이너(`overflow-y: auto`)에서 가상 스크롤로 그린다. 보이는 구간에 위아래 6행 오버스캔을 더한 행만 DOM에 두고, 앞뒤 여백은 총 높이를 맞추는 스페이서(표는 `aria-hidden` 여백 행, 폰 카드 목록은 스페이서 항목)로 채운다. 가상 구간 계산은 `virtual.ts`의 순수 함수(총 행 수·`scrollTop`·뷰포트 높이·행 높이·오버스캔 → 시작/끝 인덱스와 앞뒤 여백)로 두고 단위 테스트한다.
- 행 높이는 표 84px, 폰 카드는 카드 122px+간격 10px(슬롯 132px)로 고정한다. 표의 제목·부제·태그와 폰 카드의 제목·부제는 줄 수를 제한(`line-clamp`)하고 칩·상태·다음 복습 줄을 포함해 고정 높이 안에 맞춘다. 열 폭이 잘리지 않도록 표는 고정 레이아웃(`table-layout: fixed`)과 열별 최소 폭을 쓰고, 좁은 폭에서는 표 래퍼만 가로 스크롤한다. 헤더(`thead`)는 스크롤 컨테이너 상단에 고정한다.
- 전체 선택 체크박스(표 헤더, 폰 카드 목록 상단)는 렌더된 행이나 오버스캔 구간이 아니라 현재 필터(`visible`)에 맞는 모든 노트를 선택한다. 일부만 선택되면 `indeterminate`로 표시하고, 다시 누르면 필터에 맞는 노트 선택을 해제한다. 개별 행 체크는 그대로 두며, 일괄 작업 바의 선택 수는 렌더 여부와 무관하게 선택된 전체 노트 수를 센다.
- 표는 `role="table"`·`aria-rowcount`(헤더 포함)·행별 `aria-rowindex`(헤더 1, 첫 노트 2부터 순서대로)·`aria-selected`를 유지한다. 행은 roving tabindex로 포커스를 받고 위/아래·Home/End/PageUp/PageDown으로 이동한다. 이동한 행이 뷰포트 밖이면 스크롤 컨테이너를 조정해 보이게 하고, 수동 스크롤로 포커스 행이 보이는 구간을 벗어나도 그 행은 별도 구간으로 DOM에 유지해 포커스를 잃지 않는다.
- 검색·필터·정렬이 바뀌면 목록 스크롤을 맨 위로 되돌린다. 상세 편집 패널을 열고 닫거나 다른 노트를 골라도 목록 스크롤 위치는 유지한다. 카드 목록과 데스크톱 표·상세 패널 전환은 `detectDevice()`의 폰 판정(가로 폰 포함, 창 폭 768px 미만 포함)을 따르고, 폰이 아닌 기기는 768px 이상에서 표·패널을 쓴다. 지연 뼈대(0.3초) 규칙은 그대로 둔다.
- 초기 로딩은 작은 표(`deck`·`note_type`·`note_type_version`·`settings`) 읽기를 먼저 시작하고 노트를 읽어 첫 행을 그린 뒤, 큰 표인 `card`·`note_tag`는 그 다음에 읽어 도착하면 상태 칩·태그·다음 복습을 갱신한다. `loading`은 첫 단계(노트+작은 표)가 끝나면 끄고, 0.3초 지연 뼈대 규칙은 그대로 둔다. Dexie `.filter().toArray()`는 커서를 쓰므로 노트는 `.toArray()`로 읽고 메모리에서 삭제 행을 거른다. `card`·`note_tag`는 첫 화면 뒤 기본 키 범위를 2000행씩 나눠 읽고 청크 사이에 브라우저에 제어를 양보하며, 화면을 떠나면 다음 청크를 멈춘다.
- 목록 원본 배열과 파생 목록은 `$state.raw`로 두어 큰 배열을 깊은 반응형 프록시로 감싸지 않는다. `buildNoteListItems`는 부제와 검색 텍스트(`plainText`·정규화)를 행마다 미리 계산하지 않고 처음 읽을 때 한 번 계산해 캐시한다. 첫 화면은 보이는 행의 부제만 계산하고, 검색 입력 때 처음 검색 텍스트를 계산한다. 행을 가상화해 첫 행 표시 전 DOM 생성이 45k행으로 커지지 않게 한다.
- 데스크톱 `NoteTable`은 전폭 표(체크·노트 제목/부제·유형·덱·태그·상태 점+라벨·다음 복습·⋯ 메뉴)를 그리고 선택 행은 `--dims-active`로 강조한다. 덱 열은 `td` 자체를 `-webkit-box`로 바꾸지 않고 안쪽 `.deck-label`만 2줄 `line-clamp`해 표 셀의 `vertical-align: middle`을 유지한다(라이트·다크 동일, `virtual.ts` 불변). 부제는 정렬 텍스트를 뺀 첫 필드 값을 `core/text.plainText`로 만든다. 폰 `NoteCardList`는 같은 데이터를 카드(제목·부제·상태 배지·덱·다음 복습)로 그리고 체크박스로 선택한다.
- 선택 시 하단 플로팅 `BulkActionBar`를 띄운다(폰은 하단 탭 위). 덱 이동·태그 편집은 `BulkActionDialog`(D08, 공용 `ConfirmDialog` 대화상자)로 한 번에 입력받아 선택 노트마다 기존 `saveNoteLocally`로 아웃박스에 쓴다. 보류 해제·편집은 더보기 메뉴에 둔다.
- PC 오른쪽 패널과 폰 `/notes/[id]`는 같은 `NoteEditor`를 쓴다. 패널 모드는 고정 오른쪽 레이어로 열고 헤더의 편집/미리보기 탭, 전체 화면 링크, 닫기 X, 연결된 카드 상태 칩, 하단 [취소][변경 사항 저장]을 쓰며 내부 저장·삭제 경로는 페이지 모드와 같다. 패널 헤더 제목 `노트 편집`은 22px Bold/1.35다. 패널에 저장하지 않은 변경이 있으면 다른 노트 행을 고르거나 전체 화면 링크로 이동하기 전에 공용 `ConfirmDialog`로 확인한다.
- AI 검토 탭 배지는 삭제되지 않은 `draft`·`pending_delete` 노트 수다(0이면 숨김). 사이드바·아래쪽 탭 배지도 같은 계산(함수·쿼리)을 재사용한다.
- AI 검토 탭(`ReviewPanel`)은 로컬 사본의 `draft`·`pending_delete` 노트를 읽고(오프라인에서도 표시), Figma `32:785`·`32:954`·`66:4234`·`85:5234` 구조로 그린다. 데스크톱은 `NoteList`가 같은 `NoteFilterBar`(검색 placeholder `제안 내용 검색`, `filterNoteItems`의 `tab: 'review'` 필터)를 보여 주고 `ReviewPanel`은 344px 컴팩트 카드 목록과 568px 미리보기 패널을 둔다. 목록은 `draft` 먼저 `pending_delete` 순 단일 카드 목록이며 카드 본체(버튼, 접근 가능한 이름 `"<제목> 앞뒤 미리보기"`, 선택 시 `--dims-active` 강조)와 체크박스(다중 선택)를 분리한다. 데스크톱은 첫 항목을 자동 선택하고, `pending_delete`는 카드 배지에 `복구 불가 주의`를 더하지 않고 미리보기 패널을 `--dims-border-danger` 경고 카드와 헤더의 `복구 불가 주의` 칩으로 표시한다. 미리보기는 항목당 1개 `--dims-tint` 카드 안에 `앞면`·`뒷면` `CardView`(기존 정제 경로, `{#key}`로 HTML/블록 전환 시 Shadow DOM 갱신)를 세로로 두고 태그·구분선·안내·버튼을 둔다. 다중 선택 일괄 바는 탭 아래 고정 바가 아니라 화면 하단 중앙 `position: fixed` 바이며 `일괄 거부`(soft-danger)·`일괄 승인`(on-primary 글자)을 둔다. 폰(`detectDevice() === 'phone'` 또는 767px 이하)은 검색·필터·체크박스·일괄 바 없이 요약 알약과 카드(상태 배지·덱/유형·미리보기 상자·`앞·뒤 렌더링 미리보기 ›` 버튼·하단 2열 버튼)를 그리고, 미리보기 버튼을 누르면 경고 카드가 있는 미리보기 패널을 위에 표시한다. `ReviewItem.subtitle`은 `noteSubtitle(fields, sortText)`로 만든다. 승인·거부·삭제 확정·취소는 온라인 전용 `POST /api/v1/review/notes/:id/...`를 호출하며 오프라인이면 버튼을 비활성화한다. 성공 뒤 즉시 `engine.request('manual')`로 풀을 요청해 로컬 사본을 갱신하고 `app.toast`로 알린다. 삭제 확정은 확인 대화상자를 거치고 일괄 처리도 선택에 `pending_delete`가 있으면 같은 확인을 받는다.

### 노트 편집 (P05, `NoteEditor`)
- 페이지 모드는 헤더(제목·저장되지 않은 변경·[취소][노트 저장/변경 사항 저장])와 2열 본문으로 구성한다. 왼쪽은 덱/노트 유형 선택(`.form-grid`, DOM 순서는 유형→덱, 데스크톱은 덱을 왼쪽·폰은 유형을 왼쪽에 CSS order로 배치), 서식 툴바, 구분선으로 묶은 필드 상자, 태그 입력, 편집 시 노트 삭제·카드 상태 순서다. 오른쪽은 "카드 미리보기"와 "생성될 카드"(편집 시 카드 상태) 패널이다. 패널 모드(`NoteList` 오른쪽 패널)는 같은 컴포넌트를 쓰되 좁은 폭에 맞춰 단일 열로 쌓는다.
- 유형 버전의 `fields[]` 순서대로 입력란을 만든다. 필드 라벨은 기존 `field-<id>` id와 연결을 유지해 접근성 이름을 보존하며 14px Bold/1.5를 쓴다(폰 12px Bold/1.45). 데스크톱 기본 유형의 Markdown 필드는 라벨 아래 여러 줄 `textarea`(앞면·뒷면 3행·메모 2행, 행 안쪽 위 10px·아래 12px, 라벨·값 간격 4px, `textarea` 위아래 8px 패딩·최소 높이 없음, 필드 상자 약 408px)으로, 사용자 정의 유형은 높이 50px·좌우 18px·라벨 열 107px "라벨 | 값" 압축 행(`textarea` 위아래 8px 패딩, 9필드+툴바 약 503px)으로 표시하고 이미지·오디오 필드는 첨부 버튼과 미리보기를 둔다. `rows`·`resize: vertical`으로 입력창 높이 조절 동작은 유지한다. 폰(`@media (max-width: 767px)`·`html[data-device="phone"]`)은 기본·사용자 정의·D06 시트 모두 필드 상자 테두리와 압축 2열 행을 쓰지 않고, 라벨 아래 전폭 입력 상자(1px `--dims-border-control`·반경 12px·안쪽 10px 12px·라벨과 간격 4px, 필드 사이 12px·시트 14px)를 세로로 쌓는다. 데스크톱의 페이지·패널·`study` 모드 압축 행은 그대로 둔다.
- 서식 툴바는 활성 Markdown 필드의 선택 영역에 Markdown 기호를 감싸는 순수 함수(`editor.ts`)만 호출한다. 굵게 `**…**`, 기울임 `*…*`, 코드 `` `…` ``는 `marked`와 D 3절 정제가 허용하는 `<strong>`·`<em>`·`<code>`로 렌더되며 새 HTML 태그를 만들지 않는다. 이미지·오디오 버튼은 기존 첨부 흐름을 그대로 호출하고, `cloze` 유형은 툴바의 "[···] 클로즈" 버튼으로 선택 영역을 `{{cN::…}}`로 감싼다.
- 미리보기는 입력이 멈춘 뒤 150ms 디바운스로 `CardView`를 다시 그린다. 사용자 정의 유형에 템플릿이 2개 이상이고 생성되는 카드가 있으면 미리보기 헤더의 이전/다음 대신 공용 `Select size="compact"`(폭 144px, `aria-label="템플릿 방향"`)로 템플릿 방향을 고르고, 기본 유형·템플릿 1개는 이전/다음 전환과 `1 / N`을 유지한다. 미리보기 패널과 "생성될 카드" 표는 같은 `computeCards`/`renderFaces` 결과를 쓴다. `카드 미리보기`·`생성될 카드`/`카드 상태` 패널 제목은 15px Bold/1.45다.
- 미디어 첨부(`media/attach.ts`): 파일 선택 → 크기 확인(20MB, 미업로드 합계 200MB, B 6절) → `sha256` 계산 → `media_cache`에 Blob 저장(`uploaded = false`) → 커서 위치에 `![](/media/<sha256>)` 또는 `[sound:<sha256>]` 삽입. 이미 `uploaded = true`인 같은 `sha256`은 다시 `uploaded = false`로 되돌리지 않고 재사용하며 200MB 대기 한도에 넣지 않는다. 이미지 EXIF 제거는 하지 않는다(AGENTS.md: 하려면 D 문서 규칙을 먼저 추가).
- 클로즈 삽입: 선택 영역을 `{{cN::…}}`로 감싼다. `N`은 텍스트에 있는 가장 큰 번호 + 1.
- 중복 경고·필수 필드 누락·중첩 클로즈·0장 경고는 `AlertBanner`(경고/오류 톤)로 표시한다. 저장 전 `[notetype+checksum]` 인덱스로 같은 값을 본다. 저장은 막지 않는다.
- 폰에서는 공용 `Tabs`(segmented, 높이 34px·항목 26px·전폭 2열) 편집/미리보기 분할 탭으로 같은 상태를 전환한다(입력 DOM을 유지해 값이 보존된다). 헤더 버튼은 "저장" 하나로 줄인다.
- 추가 화면은 저장 뒤 필드만 비우고 유형·덱·태그를 남긴다(H P05). 저장하지 않은 변경이 있으면 취소·뒤로 가기·다른 화면 링크·새로고침(`beforeNavigate`·`beforeunload`) 전에 공용 `ConfirmDialog`로 확인한다. 패널의 다른 노트 선택·전체 화면 이동 확인도 같은 대화상자를 쓴다(C5 D06·C6 패널의 기존 이탈 확인은 유지).
- 노트 단건 삭제 확인(D04)은 `NoteDeleteDialog`가 공용 `ConfirmDialog`의 기본 셸(528px)·`tone="danger"`·확인 버튼 아이콘 옵션으로 그린다. 제목 "노트를 삭제할까요?", 경로(덱 경로 또는 덱 이름과 노트 제목 `정렬 텍스트 · 부제`), 통계 상자("삭제할 노트 1개"·"삭제할 카드 M장", 반경 12px `--dims-dialog-section-radius`), 위험색 경고문 "이 노트에서 만든 카드도 함께 삭제됩니다. 복구할 수 없습니다.", [취소][휴지통 아이콘 노트 삭제]를 보여 주며 P05 노트 편집과 P04 데스크톱 행 메뉴의 단건 삭제가 같은 컴포넌트를 쓴다. 통계의 카드 수는 확인창을 열 때 로컬 사본의 노트 필드와 해당 버전 정의로 `core/cardgen.computeCards`를 실행해 원천에서 센 값이며 카드 행이나 미리보기 캐시의 개수를 세지 않는다. P04 일괄 삭제·기억 초기화 확인창, 삭제 연쇄와 로컬 사본+아웃박스 쓰기 경로는 바꾸지 않는다.
- D11 대화상자는 유지·생성·제외 3칸 숫자 요약과 변경 요약 한 줄을 먼저 보여 주고, 값 이전·제외될 필드 값 목록은 `<details>`("자세히") 안에 그대로 둔다. 미입력 필수 필드 안내와 [취소][버전 적용]은 접기 밖에 둔다.

### 노트 유형 관리 (P09)
- 편집 중인 정의는 메모리의 초안 객체로 들고 있다가 저장할 때만 새 버전을 쓴다. 저장 전 이탈 시 확인창을 띄운다(폰은 아래쪽 탭이 없으므로 뒤로 버튼과 브라우저 뒤로 가기만 막으면 된다). 편집 화면의 뒤로·취소·이탈 확인창 이동 대상과 찾을 수 없음의 "노트 유형 목록으로" 링크는 `/settings?tab=types`다. 새 유형을 저장하면 기존대로 `/note-types/[id]` 편집 화면으로 이동하고, 기존 유형의 새 버전 저장은 같은 편집 화면에 남는다.
- 목록 라우트(`/note-types`)는 `(local)` 화면이므로 서버 리다이렉트가 아니라 유니버설 `load`의 `throw redirect(307, '/settings?tab=types')`로 리다이렉트한다(`(local)/note-types/+page.ts`, 기존 `(local)/+layout.ts`의 `redirect` 방식). 308 영구 리다이렉트는 쓰지 않는다.
- 목록(`NoteTypeList`): 설정 `노트 유형` 탭의 `SettingsScreen`이 `NoteTypeList`를 직접 그리고, `settingsState` 로딩/오류 상태와 무관하게 로컬 IndexedDB만 읽는다. 목록은 자체 `h1`·폰 자체 상단 바·`← 설정` 링크를 두지 않고, 목록 위 오른쪽 정렬 동작 줄에 [+ 새 유형 만들기] 주요 버튼(폰에서는 `+ 새 유형`)을 둔다. `buildNoteTypeListItems` 결과를 `사용자 정의`(비기본·비보관)와 `기본 제공`(기본)으로 나눈다. 사용자 유형 카드는 데스크톱·태블릿에서 최소 높이 104px·이름 16px Bold이고 폰에서는 압축 행 규칙을 유지한다. 사용자 유형 카드는 [노트 추가](/notes/new)·[유형 편집](/note-types/[id])·⋯ 메뉴(이름 변경 D01성 입력창·복제·삭제)를 두고, 기본 유형 행은 잠금 아이콘·설명·메타·[복제]를 두며 이름 링크로 필드 보기(`/note-types/[id]`)를 유지한다. 사용자 정의 유형이 없을 때의 빈 상태 `.secondary-link`는 `white-space: nowrap`·`flex-shrink: 0`으로 두 줄 줄바꿈을 막고, 데스크톱 문구는 `새 유형 만들기`·폰 문구는 `새 유형`으로 표시한다. 모바일 목록은 설정 화면의 공통 헤더·아래쪽 탭과 설정 제목·탭 줄을 쓰고 압축 행을 쓴다. 유형별 설명 문자열은 정적 표에서 제공한다.
- 필드 탭(`NoteTypeEditor`): 필드/카드 템플릿 탭은 공용 `Tabs`(밑줄, 건수 `Badge`, 기존 `aria-current="page"` 버튼 의미 유지)로 그리고, 헤더는 "← 노트 유형 | 유형 이름 ✎ | [취소][변경 사항 저장]"(데스크톱 유형 이름 제목 22px Bold/1.35)이고, 이름 변경은 제목 옆 ✎ 버튼(`aria-label` 있는 이름 편집)으로 인라인 입력을 연다. 표는 순서 번호·필드 이름(연필 버튼 → 인라인 text input, Enter/포커스 아웃 커밋, Esc 취소)·형식 select(표시명 `텍스트`/`이미지`/`오디오`, 내부 값은 `markdown`/`image`/`audio`)·필수 입력 체크박스·정렬 기준 라디오·⋯ 메뉴(삭제·위로·아래로) 순이며 `템플릿 참조` 보조 정보는 이름 셀 안에 인라인으로 두고 태블릿 폭에서는 형식·체크·메뉴 열 폭을 줄여 데스크톱·태블릿 행 높이 56px를 지킨다. 이동은 기존 `moveField` 동작을 메뉴에서 호출하고, 드래그 핸들·기존 입력 순서 ↑↓ 열은 두지 않는다(G 1절 키보드 접근 유지). `fieldKindLabel`은 `텍스트`를 돌려준다.
- 새 유형(`/note-types/new`): `buildBlankDefinition`의 기본 정의(앞면·뒷면, 기본 템플릿)를 초안으로 두고, 시작 방식 select는 지원되는 "직접 구성" 한 항목만 노출한다. 같은 필드 표/추가 대화상자를 쓰고, "첫 카드 템플릿"은 `core/render.renderFaces`로 만든 예시 앞·뒷면을 `CardView`로 그린다(미리보기 HTML도 `CardView` 정제 경로를 탄다). 저장 버튼 문구는 "유형 만들기"이며 성공 시 편집 화면으로 이동한다.
- 저장 확인창: `core/notetype.diffVersions`와 이 유형을 쓰는 노트 수(`note` 표에서 `notetype`으로 셈)로 H P09의 내용을 채운다. `pendingSave`에 현재 버전 번호·다음 버전 번호·유형 이름을 넣어 "<유형> · vN → vN+1"과 통계 2칸(기존 노트 N개·vN 유지 / 적용 범위 새로 만드는 노트부터)을 먼저 보여 주고, 변경 요약 두 줄 뒤에 나머지 긴 상세(제외될 필드·템플릿, P05 적용 안내)를 `<details>`("자세히") 안에 둔다. 쓰는 노트가 없으면 확인창 없이 저장한다.
- 카드 템플릿 탭(`BlockTemplateEditor`): 상단 툴바에서 템플릿 select(`aria-label="템플릿 선택"`, 공용 `Select` `size="filter"` 42px), [+ 템플릿 추가], 공용 `PopupMenu` ⋯ 메뉴(방향 이름 input·복제·위로/아래로·삭제)와 `role="group"` 블록/HTML/CSS 전환을 둔다. 블록 방식은 3열 그리드(필드 약 33%·앞뒷면 약 25%·미리보기 약 42%, 열 간격 제외)로 왼쪽 필드 목록(필드 아이콘·줄바꿈되는 이름과 [앞면에 추가]·[뒷면에 추가] 버튼, 좁은 행에서는 버튼 묶음을 다음 줄에 표시, 이미 배치된 면은 비활성), 가운데 앞면·뒷면 압축 패널 세로 배치(블록 행은 필드 이름·스타일 라벨과 공용 `PopupMenu` ⋯ 메뉴: 위로/아래로 이동, 반대 면으로 옮기기, 글자 스타일 변경 하위 선택(제목·본문·보조, `menuitemradio`), 블록 제거), 오른쪽 카드 미리보기(선택 템플릿 순번 `1 / N`, 앞/뒤 전환, `CardView`)로 구성한다. 미리보기 예시 값은 `defaultSampleValues`(필드 이름 기반 `<필드명> 예시`, 미디어 빈 값)를 유지하고 특정 노트 값을 주입하지 않는다. 드래그 핸들러와 HTML5 drag 이벤트는 두지 않는다. 이동 후에는 이동한 블록의 메뉴로 포커스를 돌리고 `aria-live`로 순서를 알린다. 기존 `block-templates.ts`의 순수 변이 함수와 검증·저장 규칙은 그대로 쓴다.
- HTML/CSS 편집기(`HtmlCssEditor`): 데스크톱 3열 그리드(필드 192px·코드 편집기 420px·미리보기 284px, 간격 20px, 높이 573px)로 왼쪽 필드·삽입(기존 `insertFieldReference` 커서 규칙, CSS 탭에서는 비활성)·문법 도움말, 가운데 코드 편집기 카드(상단 공용 `Tabs` 코드 변형 36px·`--dims-line` 구분선과 오른쪽 [시작 코드로 되돌리기], 줄 번호·코드 영역은 시작 코드 17줄이 내부 스크롤 없이 전체 표시, 하단 진단 패널), 오른쪽 `CardView` 단일 미리보기(활성 탭이 `앞면 HTML`이면 앞면, `뒷면 HTML`·`CSS`면 뒷면 한 장만 표시하고 면 토글·초록 안내 띠 없이 하단 CSS 안내 문구)로 나눈다. 미리보기 값은 첫 활성 노트에 현재 필드 값이 있으면 그 값으로 채우고 없는 필드는 필드 이름 기반 기본 예시를 쓴다. 진단 요약은 "오류 N · 경고 M"(N=오류 수, M=경고 수)이고 `analyzeTemplateCode`가 돌려준 한국어 메시지를 "앞면 HTML 1행 · 경고" 같은 `N행` 줄 표기와 함께 나열한다. 150ms 디바운스(분석·미리보기·줄 번호)와 `{@html}`을 쓰지 않는 `CardView` 정제 경로는 유지한다. 모바일은 편집/미리보기 분할 탭으로 같은 상태를 전환하고, 코드 편집기 카드의 탭 바 오른쪽 `⋯` 코드 메뉴에 [시작 코드로 되돌리기]·[문법 도움말]을 모아 전폭 되돌리기 버튼을 두지 않는다. 모바일 코드 영역은 `wrap="off"`를 유지하되 오른쪽 페이드로 가로 스크롤 가능성을 표시하고, 진단 패널은 요약·메시지 목록을 유지하며 필드 삽입 팔레트는 편집 화면 아래 가로 스크롤 목록으로 둔다. 하단에 유형 CSS 안내를 표시한다. 모바일 미리보기는 단일 카드와 면 전환 안내를 쓴다.
- 블록 전환 확인창: `ConfirmDialog`의 기본 셸·`chip`·`tone="danger"`로 제목 "블록 방식으로 전환할까요?", 통계 2칸(버릴 HTML 앞면·뒷면 줄 수, 블록으로 옮길 필드·블록 수), 삭제 범위와 CSS 유지 안내, [취소][블록 방식으로 전환]을 그린다. 제목은 Figma의 "블록 방식으로 되돌릴까요?"와 달리 문서 규정인 "전환"을 유지한다(의도된 차이). 새 버전 저장 확인창은 C11a 구현을 재사용한다.

### 설정 (P07)
- 상단 탭 5개를 공용 `Tabs`(밑줄 compact, 높이 39px·밑줄 2px·15px)로 그리고 쿼리(`?tab=general|types|devices|tokens|data`)로 연다. 제목 아래 설명문은 두지 않는다. 모바일은 폰 규칙(최소 높이 44px·12px)으로 한 줄에 들어가게 하고 시각 탭 라벨만 Figma의 짧은 라벨(`일반 · 학습`, `노트 유형`, `동기화`, `MCP`, `데이터`, `Tabs` 항목의 `phoneLabel`과 CSS `data-phone-label`)로 줄이며 접근성 이름과 가로 스크롤은 유지한다. `role="tablist"`·좌우·Home·End 키 이동은 그대로다.
- 화면은 탭 셸과 화면 상태(`SettingsScreen`)가 섹션 컴포넌트를 조립한다. 일반·학습은 `GeneralSettingsSection`, 노트 유형 탭은 `NoteTypeList`를 직접 그리며(`settingsState` 로딩/오류·스켈레톤과 무관), 기기·동기화는 `DevicesSection`, MCP·활동 기록은 `McpTokensSection`, 데이터·백업은 `DataBackupSection`이다. 로그아웃 확인창은 `GeneralSettingsSection`, 초기화·기기 폐기 확인창은 `DevicesSection`이 소유하고, 토큰 발급 대화상자는 `TokenDialog`다. 탭 순회 인덱스·동기화 결과 토스트 문구·미전송 스냅샷 서명 같은 순수 계산은 `model.ts`에 둔다.
- 설정 카드의 섹션 제목은 16px Bold, 행 라벨은 14px이며, 기기 요약(`.device-summary`)은 `--dims-surface-tint` 배경이다.
- 일반·학습은 "라벨 | 컨트롤" 압축 행 두 카드(학습 및 FSRS 스케줄러 / 일반·테마·계정)로 그린다. 복습 빈도와 화면 테마는 공용 `Radio variant="overlay"`를 시각적으로 분할 버튼처럼 감싸 기존 `radio` 역할·라벨·`checked`를 유지한다. 일일 한도는 라벨을 연결한 인라인 숫자 입력, 시간대·하루 시작 시각은 각각 접근성 라벨이 있는 입력·선택을 한 행에 둔다. `고급 학습 설정`은 접기 행 안에 기존 필드를 그대로 두고, 펼친 본문은 2열 컴팩트 박스(각 라벨·보조 설명과 우측 컨트롤, 데스크톱 박스 약 56px·2열 전체 약 288px)로 배치한다. 학습 단계·재학습 단계는 한 박스에 슬래시로 구분한 두 컴팩트 입력, 거머리 임계값·거머리 동작은 한 박스에 나란히 두며, on/off 3항목(간격 흩뜨리기(Fuzz)·형제 카드 자동 매장·MCP로 만든 노트를 초안(draft)으로 두기)은 공용 `Switch`(Toggle On/Off 40×22)로 유지한다. 기존 라디오 카드 설명·힌트는 `title` 툴팁으로 옮겨 문구를 보존하고 오류 문구·저장·검증 동작과 접근성 라벨은 바꾸지 않는다. 폰에서는 1열로 쌓는다.
- 기기·동기화는 요약 4칸(기기 이름, 미전송, 마지막 동기화+시계 오차, 미디어 캐시)과 [지금 동기화][이 기기 초기화][앱 설치 안내](#install-guide)를 보여 주고, 나머지 로컬 정보(기기 ID, 업로드 실패 미디어, 저장소 사용량, 지속 저장, 미디어 캐시 상한 등)는 "상세" 접기 안에 보존한다. `InstallGuideCard`는 제목·안내·지속 저장 행을 압축한 짧은 카드로 줄여 다른 기기 목록 표가 더 위에서 시작하게 하며 `#install-guide`와 지속 저장 동작·문구는 유지한다. 다른 기기 목록은 머리글(기기 이름·마지막 동기화·작업)이 있는 행 목록으로 그리되 `li.device-row` 구조와 폐기 접근성 라벨은 유지한다.
- 기기 초기화 확인은 `resetPendingSnapshot`에 미전송 변경·미디어가 있으면 전용 모달(칩 "주의 · 미전송 데이터 있음", 설명, 경고 상자, [먼저 동기화][취소][그래도 초기화])을, 없으면 기존 `ConfirmDialog` 단순 확인을 쓴다. 전용 모달도 480px `--dims-dialog-width-narrow`·16px 반경·`--dims-line` 1px 테두리·`--dims-shadow-dialog`·24% 스크림·22px Bold 제목의 공용 대화상자 셸 토큰을 쓴다. "먼저 동기화"는 `settingsState.syncNow()` 뒤 `refreshPending()`으로 건수를 갱신하고, "그래도 초기화"는 기존 `confirmReset()` 경로를 그대로 탄다. 확인 직전 재검사에서 건수가 달라지면 스냅샷을 갱신해 경고 변형으로 바뀐다. 오프라인에서는 초기화 버튼을 비활성화한다.
- 온라인 전용 섹션(다른 기기, 토큰·활동 기록, 데이터·백업)은 탭을 열 때 API를 부른다. 오프라인이면 부르지 않고 "인터넷 연결 시 표시"를 보여 준다.
- MCP 토큰·활동 기록(`?tab=tokens`, `McpTokensSection`)은 온라인일 때만 `GET/POST /api/v1/mcp-tokens`, `POST /api/v1/mcp-tokens/:id/revoke`, `GET /api/v1/audit`를 부른다. 오프라인이면 요청하지 않고 "인터넷 연결 시 표시"를 보여 주며, 다시 온라인이 되면 다시 읽는다. API 오류는 상태 코드별 한국어 문구로 바꾸고 `401`은 로그인 화면으로 유도한다.
- 연결 안내는 회색 한 줄 명령 바(왼쪽 "Claude Code MCP 연결 명령" 라벨+Claude Code 명령, 오른쪽 복사 아이콘 버튼)로 표시하고 `window.location.origin` 기준 MCP 주소·헤더 예시는 `details` 접기(또는 툴팁)에 보존한다. 토큰 자리는 `<토큰>`·`<발급한 토큰>` 플레이스홀더이고 실제 토큰을 URL·로그·저장소에 넣지 않는다.
- 토큰 목록은 5열(이름, 권한 범위, 만료일, 마지막 사용, 작업)의 컴팩트 표로 그리고 이름 셀의 `title` 툴팁에 생성 시각을, 이름 옆에 상태 `StatusPill`을 두어 정보를 보존한다. 토큰 발급 결과(D03)의 원문은 대화상자 컴포넌트의 지역 상태에만 두고, 닫을 때 지운다. 저장소나 로그에 남기지 않는다. 대화상자는 이름·범위 입력 단계와 원문 표시 단계로 나뉘고, 다시 열면 항상 입력 단계부터 시작한다. `TokenDialog`는 공용 대화상자 셸 토큰(폭 520px `--dims-dialog-width-help`·16px 반경·`--dims-line` 1px 테두리·`--dims-shadow-dialog`·24% 스크림·22px Bold 제목·푸터 구분선)을 쓴다.
- 활동 기록은 Figma 배지 목록(`ul` 행: 동작 `Badge`, 주체·요약 텍스트, 오른쪽 시각)으로 표시하고 주체·동작 필터는 헤더에 컴팩트하게 보존한다. 필터를 바꾸면 커서를 비우고 첫 페이지를 다시 읽으며, "더 보기"는 이전 `next_cursor`로 다음 페이지를 이어 붙인다.
- 데이터·백업(`?tab=data`, `DataBackupSection`)은 온라인일 때만 `GET /api/v1/ops/status`를 불러온다. CSV/TSV 임포트 카드는 제목·한 줄 설명 오른쪽에 [임포트 시작 →] 링크를 둔 컴팩트 행으로 연다. `자동 백업 및 저장소 용량` 카드는 상단에 36시간 경고 안내와 [전체 JSON 내보내기] 버튼을 두고, 4칸 통계 띠(마지막 백업·백업 크기·SQLite DB·미디어 저장소)를 표시하며 마지막 백업 시도·실패·마지막 정리·실패·백업 디렉터리 용량은 "백업·정리 상세" 접기에 보존해 모든 상태 값을 유지한다. 별도 `서버 복구 절차 안내` 카드는 `G 3절`의 복원 스크립트 절차를 요약한 3단계를 코드 블록으로 보여 준다. 36시간 초과·백업 기록 없음은 경고 배너로 알리고 전체 JSON 내보내기는 `GET /api/v1/export` 다운로드 링크다. 오프라인이면 API를 부르지 않고 "인터넷 연결 시 표시" 안내와 CSV/TSV 임포트 안내를 보여 준다. 모든 표시는 읽기 전용이며 서버 쓰기 API를 두지 않는다.
- 기기·동기화의 앱 설치 안내(D09) 카드는 iPhone/iPad에 "공유 → 홈 화면에 추가" 안내를, 그 밖의 기기에 `beforeinstallprompt`를 붙잡아 둔 설치 버튼(프롬프트를 제공하지 않으면 브라우저 설치 안내)을 표시한다. 이미 홈 화면 앱으로 실행 중이면 실행 중임을 보여 준다. `navigator.storage.persist()`가 지원되면 현재 지속 저장 상태와 요청 버튼·요청 결과를 표시하고, 앱 설치 직후·홈 화면 앱 실행 시작 때 한 번 요청한다. 지원하지 않는 환경에서는 버튼과 결과 표시를 조용히 생략한다.
- 로그아웃: 미전송 변경·미디어가 있으면 D05 → 온라인이면 `POST /api/v1/auth/logout` → IndexedDB 데이터베이스 삭제 → `/login`.

### 임포트 (P06)
- `(online)` 경로이지만 4단계 상태를 한 페이지에서 다루므로 form action 없이 `fetch`로 임포트 API를 부른다(E 2절). `(online)` 레이아웃의 load는 로그인 검사만 한다. 3단계 미리보기는 서버가 준 미리보기 행의 필드 값을 `CardView` 없이 이스케이프된 텍스트 표로 그린다.
- 화면은 단계별 컴포넌트를 조립하는 `ImportScreen`이 소유한다. 파일 선택은 `ImportFileStep`, 설정 단계의 오류·동기화 안내는 `ImportSettingsNotices`, 덱·유형·공통 태그 선택은 `ImportSettingsForm`, 열 매핑은 `ImportMappingSection`, 미리보기는 `ImportPreviewStep`, 결과·오류 CSV는 `ImportResultStep`이 담당한다. 화면 상태와 API 호출 흐름은 `flow.svelte.ts`의 `ImportFlowState`, 순수 계산·표시 문구는 `model.ts`에 둔다. 데스크톱 단계 띠는 높이 70px·14px 라벨·`--dims-surface-tint` 배경, 드롭존은 높이 284px·`--dims-surface-tint` 배경, 미리보기·결과 요약 띠는 높이 92px·`--dims-surface-tint` 배경이고 결과 제목은 22px Bold/1.35다(폰은 단계 띠·드롭존·요약 띠 높이를 고정하지 않는다).
- 열 매핑 표(`ImportMappingSection`)는 데스크톱에서 헤더 40px·행 44px의 컴팩트 행으로 그리고 노트 필드 `Select size="compact"`는 최대 폭 256px로 제한해 `자동 매핑` `Badge`를 같은 줄에 둔다. 파일 열 이름·첫 행 예시는 단어 중간 줄바꿈 없이 한 줄로 처리하고, 좁은 폭·폰 카드 레이아웃은 기존 규칙을 유지한다. 매핑·검증 규칙은 바꾸지 않는다.
- 미리보기 표(`ImportPreviewStep`)는 기본(내장) 유형에서 파일 행·필드·태그·상태 열을 유지한다. 사용자 정의 유형은 6열(파일 행·정의 필드 순서상 앞쪽 필드 3개·생성 카드·상태)로 그리고 헤더 44px·데이터 행 68px(3행 기준 936×248px)로 맞추며 셀은 한 줄 처리한다. 정의의 나머지 필드와 태그는 각 행 상태 셀의 "더 보기" 버튼(`aria-expanded`·`aria-controls`)으로 펼치는 상세 행에 모두 표시하고 기본은 접어 둔다. 필드 값은 계속 이스케이프된 텍스트로만 표시하며 임포트 계약·검증 규칙은 바꾸지 않는다.
- 실행 결과의 노트는 다음 풀로 로컬 사본에 들어온다. 결과 화면의 "노트 목록으로"는 풀을 한 번 요청한 뒤 이동한다. 2단계 대상 버전은 현재 버전만 허용하므로 선택 UI를 두지 않고 노트 유형 옆에 "현재 버전 vN"을 표시하되 요청 본문의 `version_id`는 기존처럼 현재 버전 ID를 보낸다.

## 9. 공통 요소 구현

| 요소 | 구현 |
|---|---|
| C1 `StatusBar` | 동기화 엔진 상태, 아웃박스 건수, `media_cache`의 `uploaded=false` 수, 마지막 동기화 시각. `auth_required`면 제목 "다시 로그인 필요"와 메타 "눌러서 로그인 · 미전송 N건"(그 밖의 상태는 마지막 동기화 시각 또는 "동기화 전" · 미전송 N건). `device_changed`는 경고 톤, `upgrade_required`는 위험 톤으로 표시한다. 클릭하면 `manual` 동기화 요청, `auth_required`·`device_revoked`면 `/login?next=현재 주소`, `device_changed`면 닫힌 D12 재열기, `upgrade_required`면 C4 업데이트 안내 모달 표시. 홈 화면 앱으로 실행 중이 아니면 설정 기기·동기화의 설치 안내(D09)로 가는 `설치 안내` 링크를 함께 표시한다 |
| C2 업데이트 배너 | 서비스 워커 `waiting` 상태 감지(11절, M6). 레이아웃 상단 배너 묶음에 `AlertBanner inline`(중립 톤)으로 문구 "새 버전이 준비되었습니다. 새로고침하여 업데이트하세요."와 버튼 [새로고침]을 표시한다. 아웃박스·미디어 미전송이 있으면 문구 뒤에 " (미전송 N건 · 먼저 동기화 권장)"(미디어가 있으면 `미디어 M개`도 함께)을 붙이고 [먼저 동기화] 버튼(`app.syncNow()`, 배너 유지)을 추가하되 [새로고침]은 막지 않는다. 폰 360px에서 버튼이 줄바꿈되어도 44px 터치 영역을 유지한다 |
| C3 시계 오차 | `sync_state.clock_offset_ms` 절댓값 > 5분. 레이아웃 상단 `AlertBanner inline`(경고 톤, 시계 아이콘)으로 표시하고 우측 `동기화 상태` 링크는 `/settings?tab=devices`로 보낸다 |
| C4 업데이트 필요 | 엔진 `upgrade_required`일 때 레이아웃이 `UpgradeRequiredModal`을 띄운다. 보존 데이터 요약의 미전송 변경·미디어 수는 엔진이 `refreshPending()`에서 읽은 `app.status.pending`·`mediaPending`(아웃박스·`media_cache uploaded=0`의 실제 값)을 쓴다. 버튼은 `window.location.reload()`만 호출하며 로컬 사본·아웃박스를 지우지 않는다(F 4절) |
| C5 `Toast` | 큐 하나, 4초: 현재 표시 1개와 대기열로 처리하고, 같은 문구가 반복되면 중복으로 쌓지 않고 현재 토스트를 갱신한다. 오른쪽 아래(24/20px) 짧은 알약(최대 `calc(100vw - 48px)`), 안쪽 12/16px·반경 8px·`--dims-ink`/`--dims-on-primary`·13px·`--dims-shadow-popover`, 닫기 버튼과 "편집" 동작 버튼 유지. 폰은 오른쪽 16px·아래쪽 탭 위 76px+안전 영역(H 2절) |
| C6 탐색 메뉴 | 10절 기기 판정으로 사이드바 또는 아래쪽 탭. 사이드바는 `--dims-canvas` 배경·오른쪽 `--dims-line` 1px·좌우 여백 14px, `+ 노트 추가` 196×40px·반경 8px·14px Bold, 메뉴 항목 196×42px·반경 8px·간격 6px·15px(비활성 Medium 500·`--dims-body`, 활성 Bold 700·`--dims-active`·`--dims-ink`), 하단 동기화 블록 위 구분선은 `--dims-line` 1px·폭 180px·화면 아래 91px 위, 라벨 13px Medium·보조 12px Regular다. 사이드바 노트 배지는 공용 `Badge`에 24×22px·반경 8px·`--dims-soft`/`--dims-body`·12px Bold를 적용하고, 아래쪽 탭(`--dims-paper` 배경·구분선 `--dims-line`) 배지는 17×17px·반경 8px `--dims-active`/`--dims-ink`·11px 600(두 자리 수는 폭만 확장, 높이 17px)이고, 아래쪽 탭 활성 라벨은 11px Bold 700·아이콘은 21px다. `body`·본문은 `--dims-paper`, 사이드바·로그인/학습 셸은 `--dims-canvas` 배경이다 |
| C7 온라인 필요 | `(online)` 레이아웃과 오류 페이지. `OnlineRequired`가 오류 카드와 같은 칩·제목·안내·버튼·하단 도움말을 그리고, 모바일 폭에서는 `app.status.pending`·`lastSyncedAt`으로 상단 오프라인 띠와 전폭 세로 버튼을 표시한다. `연결 다시 확인`은 `recheckOnline()`으로 온라인이면 새로고침, 아니면 상태만 갱신한다 |
| C8 백업 경고 | `sync_state.last_backup_at`이 `null`이거나 `now - last_backup_at > 36시간`이고 온라인일 때 레이아웃 상단 배너 묶음에 `AlertBanner inline`(경고 톤, 알림 아이콘)으로 표시한다. 제목 "백업을 확인하세요", 문구는 기록 없음 "아직 백업 기록이 없습니다." 또는 오래됨 "마지막 백업이 36시간 넘게 지났습니다.", 우측 링크 `데이터·백업` → `/settings?tab=data`. 36시간 정각은 경고하지 않고 오프라인이면 표시하지 않는다. 판정은 `now`를 인자로 받는 순수 함수로 두고 1분마다 다시 계산한다 |
| C9 신규 멈춤 | 홈 계산 결과(`homeState.limitWarning`). 레이아웃이 홈 경로에서 `AlertBanner inline`(중립 톤, 알림 아이콘)으로 C3 배너와 같은 묶음에 표시하고 우측 `학습 설정` 링크는 `/settings?tab=general`로 보낸다 |

- 대화상자 공통 포커스: `components/ConfirmDialog.svelte`와 D05 경고 모달·`UpgradeRequiredModal`은 같은 공용 포커스 헬퍼를 쓴다. 열 때 초기 포커스, Tab/Shift+Tab 순환 가두기, Esc 처리(닫을 수 있는 창만), 닫거나 언마운트할 때 이전 포커스 복귀를 담당한다. `ConfirmDialog`는 `tone="danger"`일 때 취소 버튼(없으면 닫기 버튼)에 먼저 포커스를 두고, 일반 확인은 기존처럼 주 동작(확인) 버튼에 둔다. `notes/ConfirmDialog.svelte` 중복 구현은 두지 않는다.

## 10. 스타일·테마

### 토큰
Figma 변수 모음 `Dims · UI`(밝게·어둡게 두 모드)를 CSS 변수로 옮긴다. 이름은 `--dims-` 접두사를 붙이되 아래 표의 실제 내보내기 이름을 쓴다(D 4절의 `--dims-*`).

| 실제 CSS 변수 | 쓰임 |
|---|---|
| `--dims-ink`, `--dims-ink-muted`, `--dims-body`, `--dims-learning`, `--dims-review`, `--dims-danger` | 글자·상태 색(`--dims-body`는 본문 글자) |
| `--dims-canvas`, `--dims-paper`, `--dims-soft`, `--dims-tint`, `--dims-surface-tint`, `--dims-active`, `--dims-border`, `--dims-line`, `--dims-border-danger`, `--dims-border-strong`, `--dims-focus` | 배경·테두리·포커스. `--dims-surface-tint`는 Figma `#f9f9fa`(다크 `#18181b`) tint 표면 전용 의미 토큰(P06 단계 띠·드롭존·요약 띠, P07 기기 요약)으로 새로 추가하고 기존 `--dims-tint`는 바꾸지 않는다 |
| `--dims-surface-warning`, `--dims-surface-success`, `--dims-surface-alert`, `--dims-on-primary`, `--dims-on-danger` | 상태 배경·주요 버튼·위험 버튼 글자(`--dims-on-danger`는 Figma `content-inverse` 값) |
| `--dims-scrim`, `--dims-shadow-control`, `--dims-shadow-panel`, `--dims-shadow-dialog` | 모달 스크림·작은 컨트롤 그림자·오른쪽 패널 그림자·대화상자 그림자 `0 16px 36px rgba(0, 0, 0, .16)`(밝게·어둡게 값 모두 `tokens.css`) |
| `--dims-space-1`~`--dims-space-5`(8px 기반 5단) | 간격 |
| `--dims-check-size-sm`·`md`, `--dims-check-radius`, `--dims-check-bg`·`bg-hover`, `--dims-check-border`·`border-hover`, `--dims-check-checked-bg`·`checked-bg-hover`·`checked-border`·`checked-border-hover`, `--dims-check-mark`, `--dims-check-disabled-bg`·`disabled-border`·`disabled-mark` | 체크박스·라디오 크기(16/18)·반경(4)·배경·테두리·채움·표시·비활성. 밝게/어둡게 값을 `tokens.css`에 둔다 | 
| `--dims-switch-w`·`h`, `--dims-switch-knob-size`, `--dims-switch-track`·`track-hover`·`track-on`·`track-on-hover`, `--dims-switch-knob`·`knob-on`, `--dims-switch-disabled-bg`·`disabled-knob` | Toggle On/Off 40×22 스위치 치수·트랙·노브·비활성 |
| `--dims-dialog-width`(528px)·`--dims-dialog-width-help`(520px)·`--dims-dialog-width-narrow`(480px), `--dims-dialog-radius`(16px), `--dims-dialog-padding-x`(32px), `--dims-dialog-header-padding-top`(32px)·`top-close`(24px)·`right`(24px), `--dims-dialog-body-gap`(24px), `--dims-dialog-footer-padding-y`(22px), `--dims-dialog-title-size`(22px)·`size-help`(20px)·`line-height`(1.35), `--dims-dialog-section-radius`(12px), `--dims-dialog-scrim`(검정 24%)·`scrim-help`(검정 45%) | 공용 대화상자 셸 폭·반경·패딩·제목·내용 구역 반경·스크림(H 4절) |
| `--dims-button-h`(40px), `--dims-button-radius`(8px), `--dims-button-pad-x`(16px)·`pad-y`(8px), `--dims-button-font-size`(14px), `--dims-button-font-weight`(500)·`font-weight-bold`(700), `--dims-button-line-height`(1.5), `--dims-button-letter-spacing`(-0.07px), `--dims-button-reveal-h`(48px) | 공용 버튼(`Button`) 규격과 학습 정답 보기 버튼(H 2절, P03) |
| `--dims-radius-card`(12px), `--dims-radius-summary`(16px), `--dims-page-w`(936px), `--dims-page-pad-x`(60px), `--dims-table-header-h`(48px)·`header-h-compact`(44px), `--dims-table-row-h`(64px)·`row-h-compact`(56px)·`row-h-note`(84px), `--dims-table-cell-pad-x`(12px)·`pad-y`(8px), `--dims-table-header-font-size`(13px)·`font-weight`(500)·`line-height`(1.45)·`bg`(`--dims-canvas`)·`color`(`--dims-ink-muted`), `--dims-table-divider-width`(1px)·`divider-color`(`--dims-line`) | 카드·표 컨테이너 반경(홈 요약 카드 16px 예외), 데스크톱 본문 폭·좌우 패딩, 덱·노트·P09 표 공용 규격(H 2절) |
| `--dims-tabs-underline-h`(46px)·`h-compact`(39px)·`h-code`(36px)·`h-phone`(40px), `--dims-tabs-underline-gap`(30px)·`gap-settings`(28px), `--dims-tabs-underline-indicator`(3px)·`indicator-compact`(2px), `--dims-tabs-underline-font-size`(15px)·`font-size-phone`(14px), `--dims-tabs-underline-font-weight`(500)·`font-weight-active`(700), `--dims-tabs-segmented-h`(34px)·`pad`(4px)·`item-h`(26px)·`radius`(8px)·`item-radius`(6px)·`font-size`(12px)·`font-weight`(500)·`font-weight-active`(600), `--dims-tabs-count-h`(22px)·`pad-x`(8px)·`radius`(4px)·`font-size`(12px) | 공용 `Tabs`의 밑줄 탭·분할 탭·탭 건수 배지 규격(H 2절, J 10절) |
| `--dims-badge-h`(22px)·`pad-x`(8px)·`radius`(4px)·`font-size`(12px)·`font-weight`(600), `--dims-badge-sm-size`(18px)·`sm-font-size`(11px), `--dims-status-pill-h`(24px)·`pad-x`(8px)·`radius`(999px)·`font-size`(12px)·`font-weight`(600) | 공용 `Badge`(숫자·중립 칩, 원형 작은 배지)와 `StatusPill`(상태 칩) 규격 |
| `--dims-toast-radius`(8px), `--dims-toast-pad-x`(16px)·`pad-y`(12px), `--dims-toast-font-size`(13px), `--dims-toast-gap`(14px) | 공용 `Toast` 규격(위치·폭은 H 2절, 폰은 아래쪽 탭 위) |
| `--dims-banner-min-h`(38px), `--dims-banner-pad-x`(14px)·`pad-y`(8px), `--dims-banner-radius`(8px), `--dims-banner-font-size`(13px)·`font-weight`(500)·`line-height`(1.45), `--dims-banner-action-font-size`(12px)·`font-weight`(700)·`line-height`(1.45), `--dims-banner-neutral-bg`·`neutral-border`·`neutral-color`, `--dims-banner-warning-bg`·`warning-border`·`warning-color`, `--dims-banner-action-bg`·`action-color` | 공용 `AlertBanner`·C7 모바일 오프라인 띠 규격(H 2절). 밝게/어둡게 값을 `tokens.css`에 두며 톤 매핑은 `warning`·`alert`→Warning, `neutral`·`success`→Neutral, `action`→Action이다. 다크 Warning 배경·테두리는 Figma에 정의가 없어 앱에서 정한 값이며, content-warning `#f0a14a`를 본문 `#141416` 위에 각각 12%·30% 섞은 `#2e271c`·`#564026`이다(글자 `#f0a14a`와 배경 대비 6.96:1) |
| `--dims-text-14`(14px)·`16`(16px)·`20`(20px)·`22`(22px)·`26`(26px)·`28`(28px), `--dims-leading-tight`(1.25)·`snug`(1.35)·`normal`(1.5)·`metric`(1.2), `--dims-font-weight-regular`(400)·`medium`(500)·`semibold`(600)·`bold`(700) | 페이지 제목·섹션 제목·입력 라벨·값·힌트·홈 지표 숫자 스케일과 줄높이·굵기(H 2절) |
| `--dims-border-control`(밝게 `#d4d4d8`·어둡게 `#3f3f46`), `--dims-field-inline-h`(38px), `--dims-field-pad-x`(12px), `--dims-field-box-radius`(12px), `--dims-field-box-header-h`(48px) | 공용 입력·설정 인라인 입력·노트 편집 필드 상자 규격(H 2절) |
| `--dims-radius`, `--dims-radius-sm`, `--dims-radius-lg`, `--dims-field-h`·`filter`·`compact`, `--dims-rating-w`·`h`, `--dims-sidebar-w`, `--dims-auth-card-w`, `--dims-brand-mark`, `--dims-brand-mark-sm`, `--dims-sync-icon`, `--dims-icon`, `--dims-focus-ring`·`offset`, `--dims-select-compact-h`·`standard-h`, `--dims-select-compact-pad-x`·`standard-pad-x`, `--dims-select-radius`, `--dims-select-compact-font-size`·`standard-font-size`, `--dims-select-font-weight`, `--dims-select-line-height`, `--dims-select-chevron-size`, `--dims-menu-panel-radius`, `--dims-menu-panel-padding`, `--dims-menu-panel-gap`, `--dims-menu-panel-border-color`, `--dims-menu-item-h`, `--dims-menu-item-pad-x`, `--dims-menu-item-radius`, `--dims-menu-item-font-size`, `--dims-menu-item-font-weight`·`bold`, `--dims-font`, `--dims-font-mono` | 모양·규격 |

- `styles/tokens.css`에 `:root`(밝게)와 `:root[data-theme="dark"]`(어둡게) 두 벌을 둔다. 값은 Figma에서 내보내 손으로 고치지 않는다. 옮기는 방법은 M3 시작 때 정해 G 1절에 적는다.
- 컴포넌트 CSS는 색·간격 값을 직접 쓰지 않고 이 변수만 쓴다. 정의되지 않은 변수 이름이나 `var(--x, #hex)` 같은 하드코딩 폴백을 쓰지 않는다(폴백이 렌더되면 다크 테마와 Figma 값이 어긋난다). `tokens.css` 밖에서 `#hex`·`rgb()`·`rgba()`·`hsl()` 색 리터럴을 쓰지 않으며 `box-shadow`는 `--dims-shadow-*` 토큰(또는 `none`)만 쓴다. 사용자 HTML/CSS 템플릿의 Shadow DOM 내용과 인라인 SVG는 예외지만 가드 테스트에 명시한 파일만 허용한다.
- 간격·반지름 `px` 직접 값은 `--dims-space-*`·`--dims-radius-*` 스케일에 정확히 맞는 값만 치환한다. 스케일 밖의 미세 보정(1·2px 등), 보더, 컴포넌트 고유 치수, 알약 모양(`999px`)과 화면별 값(4·12px 등)은 컴포넌트에 남기며, 전부 치환하려고 토큰 스케일을 늘리지 않는다.
- 위험 채움 버튼(`--dims-danger` 배경) 위 글자는 `--dims-on-danger`를 쓴다. 밝게·어둡게 모두 WCAG AA(4.5:1) 이상이어야 하며 대비 비율을 `tokens.test.ts`에서 토큰 값으로 계산해 단언한다. 같은 기준으로 주요 버튼·상태 배경 위 글자도 점검한다.
- 값은 Figma **변수**(화면 프레임이 바인딩한 값)를 기준으로 한다. 밝게: `--dims-canvas #f7f7f7`, `--dims-soft #f4f4f5`, `--dims-tint #f9f9fa`, `--dims-surface-tint #f9f9fa`, `--dims-active #eaeaea`, `--dims-line #e4e4e7`, `--dims-body #3f3f46`, `--dims-border-danger #f2c6cc`. 어둡게: `--dims-tint #18181b`, `--dims-surface-tint #18181b`, `--dims-line #27272a`, `--dims-body #d4d4d8`, `--dims-border-danger #5c2a32`, `--dims-on-primary #111113`(나머지 어두운 값은 기존과 같다). Figma 색 견본 페이지와 변수가 다를 때는 변수를 따른다.
- 공용 버튼은 `components/Button.svelte`가 Figma 공용 Button(`46:1663`~`46:1695`) 기준을 구현한다. 기본은 높이 40px(`--dims-button-h`)·반경 8px(`--dims-button-radius`)·안쪽 좌우 16px(`--dims-button-pad-x`)·글자 14px Medium(500)·줄높이 1.5·자간 -0.07px(`--dims-button-letter-spacing`)이며 변형은 Primary(`--dims-ink` 배경·`--dims-on-primary` 글자), Secondary(`--dims-paper` 배경·`--dims-border` `#d4d4d8` 1px 테두리·`--dims-ink` 글자), Danger(`--dims-danger` 배경·`--dims-on-danger` 글자), Reject(`--dims-paper` 배경·`--dims-border` 1px 테두리·`--dims-danger` 글자), soft-danger(`--dims-surface-alert` 배경·`--dims-border-danger` `#f2c6cc` 1px 테두리·`--dims-danger` 글자·안쪽 16px/8px) 다섯 가지다. 로그아웃(`GeneralSettingsSection`)과 기기 폐기(`DevicesSection`)는 soft-danger를 쓰고, 다크 테마는 `--dims-surface-alert`·`--dims-border-danger`·`--dims-danger`의 어둡게 토큰을 쓴다. 폰(폭 767px 이하 또는 `html[data-device="phone"]`)에서는 H 2절 44px 터치 규칙을 위해 `min-height: 44px`로 올리며 저장·복제 버튼의 시각 높이 축소 예외(34/36/32px)와 2px 테두리를 두지 않는다. `NoteEditorHeader`·`NoteEditorFooter`·`NoteEditorLeftFooter`·`NoteTypeEditorHeader`·`NoteTypeEditor`·`NoteTypeList`의 자체 버튼 스타일도 같은 토큰 값을 쓴다.
- 학습 P03의 정답 보기 버튼(`StudyControls` `.reveal-button`)은 Primary와 같은 색에 높이 48px(`--dims-button-reveal-h`)·14px Bold(`--dims-button-font-weight-bold`)/1.5·자간 -0.07px·반경 8px을 쓰고 모든 뷰포트에서 48px 높이를 유지한다. 평가 4버튼(`RatingBar`)은 `study-session.ts` 경로의 동작·키보드·타이밍을 바꾸지 않고 라벨 글자만 공용 버튼 타이포그래피 토큰(14px Medium/1.5·자간 -0.07px)에 맞춘다.
- 간격(8px 기반 5단)·반지름 8·컨트롤 높이는 디자인 시스템 프레임의 규격과 같아 유지한다. Figma 변수의 반지름 12는 카드·표 컨테이너용 `--dims-radius-card`와 대화상자 안쪽 통계 상자·경고 상자·등급 행용 `--dims-dialog-section-radius`로 두고, 반지름 16은 로그인 카드·오류/온라인 필요 카드·대화상자·노트 미리보기/템플릿 미리보기의 바깥 패널(`--dims-radius-lg`)에 남긴다. 간격 6·10·12·20은 화면별 값으로 남긴다.
- 데스크톱 본문 폭 토큰 `--dims-page-w`(936px)·`--dims-page-pad-x`(60px)는 `base.css`의 `.dims-page` 기본 규칙과 `routes/(local)/+page.svelte`(홈), `ui/notes/NoteList.svelte`, `ui/notes/NoteEditor.svelte`, `ui/notetypes/NoteTypeEditor.svelte`, `ui/import/ImportScreen.svelte`, `ui/settings/SettingsScreen.svelte`의 본문 래퍼가 함께 쓴다. 최대 폭은 `calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2)`로 두어 데스크톱 본문 콘텐츠 폭이 936px이 되게 하고, 태블릿 768~1023px에서는 좌우 여백 `--dims-space-3`(24px), 폰 미디어·`html[data-device="phone"]`에서는 좌우 `--dims-space-2`(16px)와 기존 하단 여백 규칙을 유지한다. 로그인·오류 카드, P03 학습 중앙 컬럼(808px), P04 상세 패널(572px), D06 패널, 대화상자에는 이 폭을 적용하지 않는다.
- `--dims-radius-card`(12px)는 `base.css`의 `.dims-card`와 홈 요약/빈 상태 카드, 덱 표(`DeckTable`)·노트 표(`NoteTable`) 컨테이너, 노트 유형 목록의 사용자 정의/기본 유형 카드·유형 아이콘·첫 카드 템플릿, P09 필드 표 컨테이너, 설정 섹션 카드(`GeneralSettingsSection`·`DevicesSection`·`McpTokensSection`·`DataBackupSection`·`InstallGuideCard`)와 기기 요약/기기 표, 노트 미리보기의 앞면·뒷면 카드와 생성될 카드/카드 상태 상자, 노트 유형 템플릿 편집의 필드 목록·앞면/뒷면·코드 편집기·미리보기 예시, 임포트의 단계 띠·드롭존·안내 카드·표/요약/결과 카드, 폰 노트 목록 카드에 쓴다. 버튼·입력·선택·메뉴·블록 행 등 8px 요소와 16px 외곽 패널은 바꾸지 않는다. P03 모바일 학습 카드는 Figma 모바일 반경 12px에 맞춰 폰 규칙에서 `--dims-radius-card`를 쓰고 데스크톱은 16px를 유지한다.
- 표 공용 토큰은 `DeckTable.svelte`·`NoteTable.svelte`·`NoteTypeFieldTable.svelte`가 함께 쓴다. 헤더·행 높이와 셀 패딩·헤더 글자(`--dims-table-header-*`)·구분선(`--dims-table-divider-*`)·헤더 배경(`--dims-table-header-bg` = `--dims-canvas`)을 각 표가 공유하고, 표 컨테이너는 `--dims-radius-card` 12px·1px `--dims-line` 테두리다. 덱 표는 헤더 48px·행 64px, P09 필드 표는 헤더 44px·행 56px(Figma 값), 노트 표는 헤더 48px·행 84px(`--dims-table-row-h-note`)를 쓰고 `NoteTable.svelte`의 `--note-row-height`는 `ui/notes/virtual.ts`의 `NOTE_TABLE_ROW_HEIGHT`(84)를 그대로 참조한다. 노트 표의 `min-width`는 936px로 맞춰 데스크톱 본문 폭에서 표 영역 가로 스크롤 없이 표시되게 하되, 태블릿 이하에서는 기존처럼 표 영역만 가로 스크롤한다. 폰 미디어·`html[data-device="phone"]`의 덱 표 컴팩트 규칙(헤더 36px·행 50px·12px 헤더·4px 셀 패딩)과 P09 폰 표 규칙은 바꾸지 않는다. `data-testid`·`aria-*`·가상 스크롤 계산·5만 장 성능 경로는 바꾸지 않는다.
- 경고 배너 테두리(`#f2d9b1`)는 Figma Alert Banner(`128:5724`) 밝게 값으로 확정되어 `--dims-banner-warning-border`로 추가했다. 다크 Warning 배경·테두리는 Figma에 정의가 없어 앱에서 정한 값으로, 밝은 테마와 같은 관계로 content-warning `#f0a14a`를 본문 `#141416` 위에 각각 12%·30% 섞은 `#2e271c`·`#564026`을 `--dims-banner-warning-bg`·`--dims-banner-warning-border`에 둔다.
- 타이포 스케일은 `base.css`의 `h1` 기본(데스크톱 26px Bold/1.25, 폰 미디어·`html[data-device="phone"]` 22px Bold/1.35)과 페이지 컴포넌트의 명시 규칙을 함께 쓴다. `P07` 설정 제목만 데스크톱 28px Bold/1.25, `P02` 홈 "내 덱"은 데스크톱 22px Bold/1.35(폰 18px 유지), `P09` 폰 편집 자체 상단 바 제목은 16px Bold다. 폰 가로도 `html[data-device="phone"]` 규칙으로 같은 22px/16px를 적용한다. 새 토큰 `--dims-text-14`·`16`·`20`·`22`·`26`·`28`·`--dims-leading-*`·`--dims-font-weight-*`는 `tokens.css` 타이포 구역에만 둔다.
- 공용 `TextField`(`components/TextField.svelte`)는 기본 높이 44px(`--dims-field-h`)·반경 8px·`--dims-border-control` 1px 테두리·좌우 12px(`--dims-field-pad-x`)·14px Medium/1.5를 쓴다. 라벨은 14px Bold `--dims-ink`, 선택 꼬리 `labelSuffix`는 13px Regular `--dims-ink-muted`, 안내(`hint`)·오류(`error`) note는 13px Regular(`error`는 `--dims-danger`)다. 여러 줄 입력(`multiline`)은 좌우 12px·위아래 12px 패딩, 14px Medium/1.5, 반경 8px·`--dims-border-control`을 써 덱 대화상자(D01)의 설명 입력처럼 `textarea`가 있는 곳과 패딩·줄높이를 맞춘다. `size="filter"`·`"compact"` 입력도 같은 테두리·글자 굵기·줄높이에 높이만 `--dims-field-filter-h`·`--dims-field-compact-h`를 쓴다.
- `NoteFilters` 검색 입력은 높이 42px(`--dims-field-filter-h`)·반경 8px·`--dims-border-control`·14px Medium/1.5이고, 폰의 기존 44px 터치 높이(`--dims-field-h`)는 유지한다. `GeneralSettingsSection`의 일일 한도 인라인 입력과 시간대 컴팩트 입력은 높이 38px(`--dims-field-inline-h`)·반경 8px·`--dims-border-control`·좌우 12px·14px Medium/1.5를 쓴다. `NoteEditor`의 `.field-box`는 반경 12px(`--dims-field-box-radius`)·`--dims-border-control` 테두리, 서식 툴바 헤더는 높이 48px(`--dims-field-box-header-h`)이고, 데스크톱 `textarea`는 14px Medium/1.5·위아래 8px 패딩(기본 필드)으로 컴팩트 높이를 지키며 폰은 라벨 아래 전폭 입력 상자(반경 12px·테두리 `--dims-border-control`·안쪽 10px 12px)로 쌓는다. 대화상자 안의 자체 구현 입력(`DeckDialog` 그룹 콤보박스, `BulkActionDialog`, `TokenDialog`, `NoteTypeEditorDialogs`)도 같은 라벨(14px Bold)·입력 글자(14px Medium/1.5)·테두리(`--dims-border-control`) 규격을 맞추고, `--dims-field-*` 입력 토큰은 `tokens.css` 입력 구역에만 둔다. 공용 `Select`는 기존 규격을 유지한다.
- 공용 `Select` 컴포넌트(`components/Select.svelte`)는 네이티브 `<select>`의 `appearance:none`과 형제 `Icon name="chevron"`(16px, `aria-hidden`)을 한 컴포넌트로 묶어 모든 선택 요소를 통일한다. `size="compact"`는 높이 34px·좌우 여백 10px·글자 13px, `size="standard"`는 높이 44px(폰에서도 44px)·좌우 여백 12px·글자 14px, `size="filter"`는 높이 42px(`--dims-field-filter-h`)·좌우 여백 12px·글자 14px이며 폰(폭 767px 이하·`html[data-device="phone"]`)에서는 터치 44px 규칙에 따라 높이 44px(`--dims-field-h`)를 유지한다. 세 변형 모두 Medium(500)·줄높이 145~150%·반경 8px·chevron 16px을 쓴다. 글자색·테두리·배경은 `--dims-ink`·`--dims-border`·`--dims-paper`, chevron은 `--dims-ink-muted`, 비활성은 배경 `--dims-soft`·글자 `--dims-ink-muted`(투명도 낮추지 않음), 포커스 링은 기존 `:focus-visible`(`--dims-focus` 2px, offset 2px)이다. `disabled`·`value` 바인딩·`id`·`name`·`aria-label` 같은 접근성 속성·`oninput`/`onchange`를 통과하고 자식 `<option>`/`<optgroup>`을 받는다. Figma 유형 C의 `DeckPicker`는 공용 `Select`의 변형(그룹별 `optgroup`, 옵션 문구 `그룹 / 덱`)으로 둔다. `group_name`이 없는 덱은 `optgroup` 없이 덱 이름만 옵션 문구로 쓰고 트리거도 같은 문구를 표시한다(H 7절). `DeckDialog`의 그룹 입력은 `<select>`가 아니라 입력 가능한 콤보박스(`input` + `datalist`)이며, 모양(높이 44px·테두리·반경 8px·14px Medium·오른쪽 chevron 16px·토큰)은 `Select` 표준과 같다.
- `NoteFilters` 검색 입력은 높이 42px(`--dims-field-filter-h`)·반경 8px·`--dims-border-control`·14px Medium/1.5이고, 데스크톱의 덱·노트 유형·태그 선택 3개도 `Select size="filter"`(42px)이며 [필터] 버튼은 폭 127px·14px Medium/1.5·높이 42px다. 폰의 기존 칩 규격과 44px 터치 높이(`--dims-field-h`)는 유지한다. `GeneralSettingsSection`의 일일 한도 인라인 입력과 시간대 컴팩트 입력은 높이 38px(`--dims-field-inline-h`)·반경 8px·`--dims-border-control`·좌우 12px·14px Medium/1.5를 쓴다. `NoteEditor`의 `.field-box`는 반경 12px(`--dims-field-box-radius`)·`--dims-border-control` 테두리, 서식 툴바 헤더는 높이 48px(`--dims-field-box-header-h`)이고, 데스크톱 `textarea`는 14px Medium/1.5·위아래 8px 패딩(기본 필드)으로 컴팩트 높이를 지키며 폰은 라벨 아래 전폭 입력 상자(반경 12px·테두리 `--dims-border-control`·안쪽 10px 12px)로 쌓는다. 대화상자 안의 자체 구현 입력(`DeckDialog` 그룹 콤보박스, `BulkActionDialog`, `TokenDialog`, `NoteTypeEditorDialogs`)도 같은 라벨(14px Bold)·입력 글자(14px Medium/1.5)·테두리(`--dims-border-control`) 규격을 맞추고, `--dims-field-*` 입력 토큰은 `tokens.css` 입력 구역에만 둔다. 공용 `Select`는 기존 규격을 유지한다.
- 공용 `Select` 컴포넌트(`components/Select.svelte`)는 네이티브 `<select>`의 `appearance:none`과 형제 `Icon name="chevron"`(16px, `aria-hidden`)을 한 컴포넌트로 묶어 모든 선택 요소를 통일한다. `size="compact"`는 높이 34px·좌우 여백 10px·글자 13px, `size="filter"`는 높이 42px(`--dims-field-filter-h`)·좌우 여백 12px·글자 14px, `size="standard"`는 높이 44px(폰에서도 44px)·좌우 여백 12px·글자 14px이며 세 변형 모두 Medium(500)·줄높이 145~150%·반경 8px·chevron 16px을 쓴다. 글자색·테두리·배경은 `--dims-ink`·`--dims-border`·`--dims-paper`, chevron은 `--dims-ink-muted`, 비활성은 배경 `--dims-soft`·글자 `--dims-ink-muted`(투명도 낮추지 않음), 포커스 링은 기존 `:focus-visible`(`--dims-focus` 2px, offset 2px)이다. `disabled`·`value` 바인딩·`id`·`name`·`aria-label` 같은 접근성 속성·`oninput`/`onchange`를 통과하고 자식 `<option>`/`<optgroup>`을 받는다. Figma 유형 C의 `DeckPicker`는 공용 `Select`의 변형(그룹별 `optgroup`, 옵션 문구 `그룹 / 덱`)으로 둔다. `group_name`이 없는 덱은 `optgroup` 없이 덱 이름만 옵션 문구로 쓰고 트리거도 같은 문구를 표시한다(H 7절). `DeckDialog`의 그룹 입력은 `<select>`가 아니라 입력 가능한 콤보박스(`input` + `datalist`)이며, 모양(높이 44px·테두리·반경 8px·14px Medium·오른쪽 chevron 16px·토큰)은 `Select` 표준과 같다.
- 공용 체크·라디오·스위치 컴포넌트는 `components/Checkbox.svelte`·`Radio.svelte`·`Switch.svelte` 세 개다. 모두 네이티브 `<input type="checkbox">`·`<input type="radio">`를 `appearance:none`으로 두고 커스텀 모양을 그리며, `bind:checked`·`bind:group`·`indeterminate`·`disabled`·`name`/`value`·`aria-*`·`onchange`와 라벨 연결을 그대로 통과한다. `Checkbox`는 `size={16|18}`(기본 18) 변형으로 Figma 노트 목록 표의 16×16과 노트 유형 필드 표·임포트 설정의 18×18을 맞추고, 반경 4px·밝게 배경 `--dims-check-bg`(흰색)·테두리 `--dims-check-border`(`#d4d4d8`)·체크 시 `--dims-check-checked-bg`(밝게 `#141414`·어둡게 `#f4f4f5`) 채움과 `--dims-check-mark`(밝게 흰색·어둡게 `#111113`) 공용 `Icon name="check"`를 쓴다. 일부 선택(`indeterminate`)은 `Icon name="bury"` 가로선으로 표시하고, hover·disabled·`:focus-visible` 포커스 링은 `--dims-check-*`·`--dims-focus` 토큰으로 밝게·어둡게 모두 맞춘다. `Radio`는 같은 색의 원형 18/16 변형이며 `checked`·`group`·`onchange`를 지원하고, P07 분할 버튼(복습 빈도·화면 테마)은 라벨이 모양을 그리는 `variant="overlay"`로 흡수해 투명 라디오 입력의 `radio` 역할·라벨·`checked`·키보드 동작을 유지한다. `Switch`는 Toggle On/Off 40×22px(`--dims-switch-w`·`h`, 노브 16px)로 네이티브 체크박스에 `role="switch"`·`aria-checked={checked ? 'true' : 'false'}`를 주고 `bind:checked`를 지원하며 P07 고급 학습의 on/off 항목에 쓴다. 새 토큰 `--dims-check-*`·`--dims-switch-*`는 `tokens.css`의 밝게·어둡게 두 벌에 둔다. 44px 터치 영역은 호출 지점의 기존 `label` 래퍼·`::after`·분할 버튼 방식을 유지한다. `Checkbox.guard.test.ts`는 `src/lib/ui`·`src/routes`의 `.svelte`에서 `Checkbox.svelte`·`Radio.svelte`·`Switch.svelte` 밖에 원시 `type="checkbox"`·`type="radio"`가 있으면 실패한다(Select와 같은 방식).
- 공용 대화상자 셸은 `components/ConfirmDialog.svelte`가 `--dims-dialog-*`·`--dims-shadow-dialog` 토큰으로 구현한다(기본 셸 폭 528px·16px 반경·`--dims-line` 1px 테두리·22px Bold 제목·헤더/본문/푸터 패딩·푸터 1px 구분선·24% 스크림). `variant="help"`는 D07용 520px 한 장 모달(28px 패딩·16px 간격·20px Bold 제목·푸터 구분선 없음·45% 스크림)이다. `DeckDialog`·`DeckDeleteDialog`·`NoteDeleteDialog`·`DeviceChangeDialog`·`BulkActionDialog`·노트 유형 확인창·`StudyHelpDialog`는 이 컴포넌트를 쓴다. `TokenDialog`·`UpgradeRequiredModal`·`DevicesSection` 전용 초기화 경고 모달은 자체 DOM을 유지하되 같은 셸 토큰(폭 `--dims-dialog-width-help` 520px 또는 `--dims-dialog-width-narrow` 480px, 16px 반경, `--dims-line` 1px 테두리, `--dims-shadow-dialog`, 22px Bold 제목, 24% 스크림)을 쓴다. 폰 바텀시트는 기존 전폭·상단 16px 반경·44px 버튼·안전 영역 규칙을 유지하고 셸 토큰의 반경·테두리·구분선만 적용한다. Figma 대화상자 프레임 밝게·다크 모두 제목은 확인창 22px Bold, D07만 20px Bold이며 500px 폭 변형은 두지 않는다.
- 공용 탭 컴포넌트는 `components/Tabs.svelte` 하나다. `variant="underline"`과 `variant="segmented"`를 지원하고 `items`(`id`·`label`·`count`·`ariaLabel`), 활성 `value`, `onchange`, `ariaLabel`, `class`를 받는다. 설정 탭(`${id}` `settings-tab-*`·`aria-controls="settings-panel"`), HTML/CSS 코드 탭(`html-css-tab-*`·`html-css-panel-*`), 노트 편집 편집/미리보기 탭처럼 `role="tablist"`/`role="tab"`·`aria-selected`·roving `tabindex`를 쓰던 곳은 그대로 유지하고, 노트 목록(`aria-pressed` 버튼)과 노트 유형 편집(`aria-current="page"` 버튼)은 기존 버튼 의미를 유지한다. `Tabs`는 좌우 화살표·Home·End 키로 다음 활성 탭을 고르고, `value`가 바뀐 뒤(비동기 라우팅 포함) 새 활성 탭에 포커스를 옮긴다. 탭의 건수는 `Badge`로 그린다. 임포트 단계는 `ol.steps`·`aria-current="step"` 스테퍼로 남기고 연결선만 `--dims-line`을 쓴다.
- 공용 배지·상태 칩은 `components/Badge.svelte`와 기존 `components/StatusPill.svelte`다. `Badge`는 숫자·중립 칩(높이 22px·좌우 8px·반경 4px·12px 600, 톤 neutral/active/success/warning/danger, `small` 18px·11px, `round` 999px 원형)이고 탭 건수·사이드바/아래쪽 탭 AI 검토 대기 건수·보관됨·자동 매핑·감사 동작·온라인 전용·노트 카드 상태 등에 쓴다. 사이드바 노트 배지는 `AppNav`에서 높이 22px·최소 폭 24px·반경 8px·12px Bold·`--dims-soft`/`--dims-body`로 덮어 쓰고 아래쪽 탭 배지는 17px 높이·최소 폭 17px·반경 8px `--dims-active`/`--dims-ink`·11px 600이다. `StatusPill`은 높이 24px·좌우 8px·반경 999px·12px 600으로 neutral(`--dims-soft`/`--dims-ink-muted`)·active(`--dims-active`/`--dims-ink`)·learning(`--dims-surface-warning`/`--dims-learning`)·review(`--dims-surface-success`/`--dims-review`)·danger(`--dims-surface-alert`/`--dims-danger`) 톤을 쓴다. 기존의 `aria-hidden`·접근 가능한 이름·`data-testid`는 유지한다.
- 공용 `Toast`(`components/Toast.svelte`)는 오른쪽 아래 24px·20px에 내용 폭만큼의 짧은 알약으로 띄운다. 안쪽 12px/16px·반경 8px·`--dims-ink` 배경·`--dims-on-primary` 글자·13px·`--dims-shadow-popover`를 쓰고, 동작 버튼("편집")과 닫기 버튼을 유지한다. 폰(폭 767px 이하·`html[data-device="phone"]`)은 오른쪽 16px·최대 폭 `calc(100vw - 32px)`·아래 `calc(76px + env(safe-area-inset-bottom))`로 아래쪽 탭을 가리지 않는다. `aria-live="polite"`·4초 큐·닫기 동작은 바꾸지 않는다.
- 공용 메뉴 컴포넌트는 패널 `components/MenuPanel.svelte`, 항목 `components/MenuItem.svelte`, 팝업 `components/PopupMenu.svelte` 세 개다. `MenuPanel`은 Figma 메뉴 패널 기준(반경 `--dims-menu-panel-radius` 12px, 안쪽 여백 `--dims-menu-panel-padding` 6px, 항목 간격 `--dims-menu-panel-gap` 2px, 1px 테두리 `--dims-menu-panel-border-color`(밝게 `#d4d4d8`·어둡게 `#3f3f46`; Figma 그룹 작업 메뉴 프레임만 `border="line"`으로 `--dims-line`, 밝게 `#e4e4e7`·어둡게 `#27272a`), 그림자 `--dims-shadow-popover` y8 blur20 10%)을 토큰으로만 쓰고, 위치는 호출자가 지정하는 절대 위치 래퍼 그대로 둔다. `role`은 선택이며 호출자가 넘긴 `role="menu"`·`id`·`aria-label`·`tabindex`·`onkeydown` 같은 접근성·동작 속성을 패널에 그대로 전달한다. `MenuItem`은 `href`가 있으면 링크(`<a>`), 없으면 버튼(`<button type="button">`)으로 렌더하고 항목 기준(높이 `--dims-menu-item-h` 42px, 좌우 여백 `--dims-menu-item-pad-x` 12px, 반경 `--dims-menu-item-radius` 8px, 글자 `--dims-menu-item-font-size` 14px Medium 500)을 쓴다. `bold` 변형은 `--dims-menu-item-font-weight-bold` 700으로 Figma 그룹 작업 메뉴 항목만 Bold인 기준을 따르며 그룹 메뉴 항목에만 쓴다. 폰(폭 767px 이하 또는 루트 `data-device="phone"`)에서는 H 2절 터치 대상 44px 규칙에 맞춰 항목 최소 높이를 44px로 올린다(Button과 같은 방식). hover·포커스는 기존 앱 규칙대로 배경 `--dims-soft`와 `:focus-visible` 2px 포커스 링이고, `danger`는 글자·아이콘 `--dims-danger`, `disabled`는 투명도 낮춤과 `not-allowed` 커서다. `--dims-shadow-popover`는 Figma 메뉴 패널 그림자에 맞춘 y8 blur20 알파 0.10 값으로 밝게·어둡게 같게 둔다. 팝업 메뉴(⋯)는 `PopupMenu`(버튼+`aria-expanded`+`{#if}` 조건부 메뉴)로 만들고 Safari에서 `<details>` 팝업을 닫았다 다시 열면 가려지는 증상을 피한다. `<details>` 팝업 6곳(노트 표 `row-menu`·노트 목록 `more-menu`·학습 헤더 `more`·카드 템플릿 블록 메뉴 `block-menu`·템플릿 툴바 `template-menu`·코드 메뉴 `code-menu`)과 1차 4곳(그룹 메뉴·필드 표·덱 표·노트 유형 목록)을 `PopupMenu`로 이전했고, `<details>`는 접기·펼치기 영역에만 쓴다. `BulkActionBar`의 더보기 메뉴는 자체 상태(`aria-haspopup="true"`, `MenuPanel`+`MenuItem`)로 구현돼 있어 이번 범위 밖이며 이후 `PopupMenu` 이전 대상이다. 새 팝업 메뉴는 `PopupMenu`로 만든다. `PopupMenu`는 트리거 버튼 `aria-haspopup="menu"`·`aria-expanded`·`aria-controls`와 `role="menu"` 패널을 그리고, 트리거 ArrowDown/ArrowUp으로 첫/마지막 항목에 포커스하며 메뉴 안 ArrowUp/Down·Home/End 이동, Esc 닫기와 트리거로 포커스 복귀, Tab 닫기, `svelte:window` 바깥 클릭 닫기를 처리한다. 메뉴가 열린 동안 트리거에 포커스가 남아 있어도 Esc로 닫는다. 이동 대상은 `[role^="menuitem"]`(`menuitem`·`menuitemradio`·`menuitemcheckbox`)이며 비활성 항목(`:disabled`·`aria-disabled="true"`)을 제외한다. 메뉴 안 `input`·`textarea`·`select`에 포커스가 있을 때는 ArrowUp/Down·Home/End를 가로채지 않고 Esc로 닫으며 Tab은 브라우저 기본 이동에 맡긴다. `open` 바인딩으로 부모가 열고 닫을 수 있고(학습 헤더 `moreOpen`), `onopen`·`onclose` 콜백은 호출처가 렌더 후 메뉴 크기를 재어 위로 열지 정하는 데 쓴다(노트 표 행 메뉴). 메뉴가 열리면 렌더 후 `onopen`에 trigger·menu를 넘기고 위치 클래스 갱신을 한 틱 기다린 뒤 첫 항목에 포커스하며, `open`이 열림에서 닫힘으로 바뀔 때(부모의 `open=false` 포함)와 열린 채 파괴될 때 `onclose`를 정확히 한 번 호출한다. 바깥 클릭은 클릭된 요소가 핸들러에서 즉시 DOM에서 제거돼도 닫는다. 메뉴는 열 때만 `{#if}`로 만들고 닫을 때 제거하며, 항목은 `close()`로 닫을 수 있다.

### 테마 전환
- `settings.theme`이 `system`이면 `matchMedia('(prefers-color-scheme: dark)')`를 따르고 바뀌면 즉시 반영한다. `light`·`dark`면 고정한다(B `settings`, G 1절).
- `<html data-theme>`를 `+layout.svelte`에서 정한다. 첫 화면 깜박임을 막으려고 `app.html`의 작은 인라인 스크립트가 마지막 테마를 `localStorage`에서 읽어 먼저 적용한다. CSP `script-src`에는 이 스크립트의 고정 `sha256` 해시를 둔다. SvelteKit `csp` 해시 모드는 앱·하이드레이션 인라인 스크립트의 해시를 페이지마다 추가하고, 테스트가 `app.html` 스크립트와 고정 해시가 일치하는지 확인한다(G 6절, I 2절).

### 글꼴
- Figma 글자 스타일 기준: 한국어 Noto Sans KR, 일본어 카드 Noto Sans JP, 라틴 숫자·영문 Inter, 코드 JetBrains Mono.
- 오프라인과 CSP(`font-src 'self'`, G 6절)를 위해 글꼴 파일은 앱과 함께 배포하고 서비스 워커가 캐시한다. 외부 글꼴 CDN을 쓰지 않는다. 한글·일본어 글꼴은 크므로 `unicode-range`로 나눈 파일을 쓴다.

### 기기 판정과 배치 (`ui/device.ts`)
- H 2절: 폭이 아니라 기기 종류로 탐색 메뉴와 본문 모바일 규칙을 정한다. `detectDevice()`는 `matchMedia('(pointer: coarse)')`이고 화면의 짧은 변(`min(screen.width, screen.height)`)이 768px 미만이거나 창 폭이 768px 미만이면 `phone`, 아니면 `desktop`을 돌려준다. `+layout.svelte`는 이 결과를 `html[data-device="phone"|"desktop"]`에 반영하고 resize 때 갱신한다. 탐색 메뉴는 폰이면 아래쪽 탭, 아니면 창 폭 1024px 이상은 사이드바·그 사이(태블릿)는 접을 수 있는 사이드바다.
- 본문 화면의 폰 규칙은 기존 `@media (max-width: 767px)` 규칙과 같은 내용을 `html[data-device="phone"]` 하위 규칙으로도 적용한다. 세로 폰은 둘 다, 가로 폰(844×390 등)은 `data-device` 규칙으로 모바일 레이아웃·44px 터치·전체 화면 편집·D06 시트를 쓰고, 데스크톱·태블릿에서는 속성이 `desktop`이라 데스크톱 레이아웃이 그대로 유지된다. P09 블록 템플릿 편집 등은 가로 폰에서 폰 규칙(편집/미리보기 분할 탭)을 쓴다.
- 태블릿 중간 레이아웃은 `@media (min-width: 768px) and (max-width: 1023px)`로 둔다: 본문 좌우 패딩 24px, 홈 요약 카드 2×2 그리드, P09 목록 기본 유형 행 재배치, P09 블록 템플릿 `.blocks-layout` 1열 스택. PC(1024px 이상)와 폰(768px 미만) 규칙은 바꾸지 않는다.
- 홈 가로 폰은 Figma 가로 `167:6853` 기준으로 왼쪽 요약 카드 240px와 오른쪽 덱 표를 나란히 둔다. 학습 화면의 가로 배치(카드 오른쪽 2×2 평가 버튼)는 폰이면서 가로일 때(`orientation: landscape` + `max-height: 500px`)만 쓰며 이번 반응형 수정에서 바꾸지 않는다(H P03 시안).
- 안전 영역은 `env(safe-area-inset-*)`로 조작 영역에 여백을 준다. `viewport-fit=cover`를 `app.html`에 둔다.

## 11. 서비스 워커 (M6)

- `src/service-worker/index.ts`는 `$app/manifest`의 빌드 산출물·정적 자산 목록과 `$app/env`의 `version`으로 캐시 이름을 정한다(F 2절, A 2절). 캐시 이름은 `dims-shell-<version>`이고 `src/service-worker/tsconfig.json`은 `$app/tsconfig/service-worker`를 확장한다. SvelteKit이 모듈 워커로 자동 등록한다.
- 설치: `$app/manifest`의 `immutable` 빌드 산출물, `assets` 정적 자산(글꼴·아이콘·웹 매니페스트 포함), `(local)` 껍데기 HTML(`/` 응답)을 미리 캐시한다. 중첩 `(local)` 경로(`/notes/new`, `/study/[deckId]` 등)에서도 같은 껍데기 HTML이 동작하도록 `vite.config.ts`의 `sveltekit({ paths: { relative: false } })`로 빌드 산출물 경로를 루트 기준(`/_app/...`)으로 만든다.
- 요청 처리(GET만 처리하고 그 밖의 메서드는 그대로 둔다):
  - 탐색 요청 중 `(local)` 주소(`/`, `/study/*`, `/notes/*`, `/note-types/*`(편집 전체 화면), `/settings`) → 캐시한 껍데기 HTML(네트워크 우선 없이 캐시 우선). 오프라인에서도 열린다. 목록 `/note-types`는 클라이언트 `load`가 `/settings?tab=types`로 307 리다이렉트하므로 `LOCAL_PREFIXES`의 `/note-types`는 편집 화면 때문에 유지한다.
  - `(online)` 주소(`/import`)·`/login` → 네트워크. 실패하면 같은 캐시 껍데기를 돌려주어 클라이언트가 `C7`을 그린다.
  - `/api/*`, `/mcp` → 서비스 워커가 건드리지 않는다. 동기화 push·pull, 미디어 업로드·인증 요청은 캐시하지 않는다.
  - `/media/<sha256>` → 건드리지 않는다. 미디어 캐시는 IndexedDB `media_cache` 하나로 관리한다(F 2절). 두 곳에 두면 상한 정리가 어긋난다.
  - 그 밖의 정적 자산 요청은 캐시 우선, 없으면 네트워크로 받고 성공한 GET 응답만 같은 캐시에 저장한다.
- 활성화(`activate`): 현재 `dims-shell-<version>`이 아닌 `dims-shell-*` 캐시를 지운다. `clients.claim()`이나 자동 `skipWaiting()`은 하지 않는다.
- 갱신: 새 워커가 `waiting`이면 C2를 띄우고, 사용자가 [새로고침]을 누르면 `{ type: 'SKIP_WAITING' }` 메시지 → 워커가 `skipWaiting()` → `controllerchange`에서 한 번 새로고침([먼저 동기화]는 `app.syncNow()`만 호출하고 배너를 유지). 자동으로 `skipWaiting`하지 않는다(학습 중 새로고침 방지).
- 설치 안내(D09)와 지속 저장 요청(`navigator.storage.persist()`)은 설치 직후와 설정 기기 섹션에서 한다(F 7절).
- 빌드 버전(`$app/env`의 `version`, `dims-shell-<version>`)은 `vite.config.ts`의 `sveltekit({ version: { name } })` 기본값(빌드 시각)을 쓰되, 테스트에서 두 빌드를 구분해야 할 때는 `DIMS_BUILD_VERSION` 환경변수로만 이름을 고정한다(미설정 시 기본 동작 유지).
- 웹 매니페스트는 `static/manifest.webmanifest`, 아이콘은 `static/icons/`의 192·512 PNG와 maskable 192·512 PNG 정적 파일이다(생성 스크립트를 두지 않는다). 이름·짧은 이름은 `Dims`, `display: standalone`, `start_url`·`scope`는 `/`, 배경·테마 색은 토큰 값(밝게 `--dims-canvas`/`--dims-paper` 계열)을 쓴다. `app.html`에서 매니페스트를 연결하고 밝게·어둡게 `theme-color` 메타를 둔다.

## 12. 테스트 배치

| 대상 | 종류 | 근거 |
|---|---|---|
| `client/write`, `client/sync`의 아웃박스·재적용·복구 | 단위(Vitest)와 IndexedDB 대체 구현(A 8절, 구현 선택은 M2) | F 8절 2, 13, 14, 16, 17, 20, 22, 23 |
| `client/sync/contract.test.ts` — 클라이언트가 만드는 각 종류의 op payload가 서버 zod(`shared/schema/sync.ts`)를 통과하는 왕복 계약 | 단위(Vitest) | F 3·4절 payload·응답 표 |
| `CardView` 정제·Shadow DOM·CSS 격리 | 브라우저 테스트(Playwright) | D 6절 HTML/CSS 정제, G 6절 |
| 화면 시나리오 | E2E(Playwright) 세로 폰 360×800·데스크톱 1280×800 | H 9절 1~17 |
| 가로 폰·태블릿 레이아웃 | E2E(Playwright) 가로 폰 844×390·태블릿 폭 768px 최소 시나리오(홈·학습·노트 목록 가로 넘침, 노트 상세 패널 전환) | H 2절, H 9절 |
| 오프라인 | Playwright 네트워크 차단 | H 9절 8, 9 |
| 오늘 큐 미디어 미리 받기 | 단위(Vitest, 대량 데이터 포함) — 전체 스캔 기준과 결과 동치, 중단·재시도 | F 2·8절 |
| 서비스 워커 두 빌드 업데이트(오프라인 셸, A→B 감지·`waiting`·C2, `SKIP_WAITING` 활성화, 캐시 교체, 자동 `skipWaiting` 없음, 로컬 사본·아웃박스 보존) | E2E(Playwright) `npm run test:e2e:sw` — 기본 `test:e2e` 제외 | J 11절, G 4절, H C2 |
| 키보드 학습 | Playwright | H 9절 10 |

실행 명령은 M0에서 `package.json` 스크립트가 생기면 AGENTS.md에 적는다. 화면 변경은 dev 서버를 띄워 360px 폰·768px 태블릿·데스크톱 뷰포트에서 직접 확인하고, `(local)` 화면은 네트워크를 끊은 상태도 확인한다(CLAUDE.md).

## 13. 결정 기록

이 문서를 쓰면서 찾은 미정 항목이다. 결정해 기준 문서에 반영했다(A 문서 9절 2026-12-14 기록). 3, 4는 방법만 정했고 구체 선택은 표의 시점에 확정한다.

| # | 항목 | 결정 | 반영 문서 |
|---|---|---|---|
| 1 | `sync_state`의 `device_id`, `next_device_seq` | 두 열 추가 | B 6절 |
| 2 | 기기 ID가 바뀐 로그인(기기 폐기 등) 뒤의 미전송 아웃박스 | 로그인 응답의 `device_id`가 저장값과 다르면 자동으로 보내지 않고 `D12`에서 "새 기기로 보내기" 또는 "버리기". 폐기된 기기의 세션은 `403` | E 4절, F 6절, H 4절 |
| 3 | Figma 변수 → `tokens.css` | `tokens.css` 하나에서만 정의하고 손으로 고치지 않음. 옮기는 방법은 M3 시작 때 G 1절에 적음 | G 1절 |
| 4 | 클라이언트 동기화 단위 테스트 환경 | Vitest + IndexedDB 대체 구현. 구현 선택은 M2 시작 때 | A 8절 |
| 5 | CSP `style-src`·`font-src` | `style-src 'self' 'unsafe-inline'`(`app.html`·`BrandMark`·`HtmlCssEditor`의 `style` 속성과 Shadow DOM 정제 CSS `<style>` 대체 경로 때문, `script-src`는 엄격 유지), `font-src 'self'` | G 6절, I 2절 |
| 6 | 정답 공개 직후 입력 무시 시간 | 300ms로 시작, 실제 기기 시험 후 확정 | H P03 |
