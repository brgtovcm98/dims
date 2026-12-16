# B. 데이터 모델

서버(SQLite)와 클라이언트(IndexedDB)가 같은 논리 모델을 쓴다. 오프라인과 멀티 디바이스를 처음부터 전제로 하므로, 아래 공통 규칙은 나중에 바꾸기 가장 비싼 결정이다.

## 1. 공통 규칙

| 규칙 | 내용 | 이유 |
|---|---|---|
| ID | 모든 행의 기본 키는 기기에서 만드는 UUIDv7 문자열. 같은 밀리초 안에서도 값이 증가하는 단조 생성기를 서버와 기기 모두에서 쓴다(임포트처럼 한꺼번에 만든 노트의 순서가 신규 카드 순서가 되므로, C 문서 4절). 예외: 기본 유형과 버전은 예약 문자열, 카드 ID는 계산값(`card` 표 참고), `media`는 `sha256`, `note_tag`는 `(note_id, tag)` 복합 키 | 오프라인에서 만든 행도 서버에서 충돌 없이 합쳐진다. 시간순 정렬이 가능하다 |
| 동기화 열 | 편집 가능한 테이블에 `created_at`, `updated_at`, `deleted_at`, `device_id`, `server_seq` | F 문서의 push/pull과 삭제 전파 |
| 시각 | 모든 시각은 UTC 밀리초 정수 | 시간대 변환은 표시 단계에서만 |
| 삭제 | `deleted_at`을 채우는 소프트 삭제(톰스톤). 30일 뒤 서버 정리 작업이 `note_tag`·`card`·`note`·`deck`의 톰스톤 행만 영구 삭제하고, 지운 행의 가장 큰 `server_seq`를 `server_sync_state.purged_through_seq`에 기록. `media` 파일·행과 `review_log`·`review_undo`·`audit_log`·`session`·`api_token`·`device`는 지우지 않음 | 다른 기기로 삭제가 전파된다. 영구 삭제 뒤의 오래된 기기는 F 문서 4절 풀 규칙으로 전체를 다시 받음 |
| 추가 전용 | `review_log`, `review_undo`, `audit_log`는 수정·삭제하지 않는다 | 스케줄 재계산과 통계, 감사의 원본 |
| JSON 열 | 유형 정의, 노트 필드 값, FSRS 가중치, 작업별 옵션·결과는 JSON | 나머지는 정규 열 |

`server_seq`는 서버가 쓰기마다 부여하는 전역 증가 번호다. 동기화 커서로 쓰고, 기기 시계와 무관하게 서버 기준 순서를 정한다. 마지막으로 부여한 번호는 `server_sync_state.last_seq`에 두고, 쓰기 트랜잭션 안에서 행마다 1씩 올려 커밋과 함께 확정한다. 클라이언트에서는 비어 있다가 동기화 후 채워진다.

## 2. 엔터티 관계

```
note_type 1─N note_type_version 1─N note
deck (group_name, name) 1─N note (deck_id, notetype, version_id)
                             ├─ 1─N card (deck_id 캐시) 1─N review_log 1─0..1 review_undo
                             ├─ 1─N note_tag (tag 문자열 키)
                             └─ (필드 Markdown 안의 sha256 참조) ─ media
```

## 3. 테이블

### settings (단일 행)
전역 앱 설정과 학습 설정을 함께 보관한다. 별도 `preset` 표는 두지 않는다.

| 열 | 타입 | 설명 |
|---|---|---|
| id, 동기화 열 | text | id는 고정값 `singleton` |
| timezone | text | 기본 `Asia/Tokyo` |
| day_start_hour | integer | 하루 시작 시각, 기본 `4` |
| theme | text | 화면 테마: `system`(기본), `light`, `dark` |
| mcp_notes_as_draft | integer(bool) | MCP로 만든 노트를 `draft`로 둘지, 기본 `1` |
| desired_retention | real | FSRS 내부 목표 기억률, 기본 `0.90` (UI는 복습 빈도 3단계 매핑: 가끔 `0.85` · 보통 `0.90` · 자주 `0.94`) |
| learning_steps | text | 학습 단계, 기본 `1m 10m` |
| relearning_steps | text | 재학습 단계, 기본 `10m` |
| maximum_interval | integer | 최대 간격(일), 기본 `36500` |
| enable_fuzz | integer(bool) | 간격 흩뜨리기, 기본 `1` |
| new_per_day | integer | 일일 신규 한도, 기본 `20` |
| reviews_per_day | integer | 일일 복습 한도, 기본 `200` |
| bury_siblings | integer(bool) | 형제 카드 자동 매장, 기본 `1` |
| leech_threshold | integer | 거머리 임계값(lapses), 기본 `8` |
| leech_action | text | `tag_and_suspend`(기본) 또는 `tag_only` |
| model | text | `FSRS-7` |
| weights | json | FSRS 가중치 배열. 비어 있으면 모델 기본값 |
| weights_version | integer | 가중치가 바뀔 때 증가, 기본 `1` |

### deck
`그룹 + 덱` 2단계 구조를 사용한다. `parent_id` 기반 무제한 트리는 두지 않는다.

| 열 | 타입 | 설명 |
|---|---|---|
| id, 동기화 열 | | |
| group_name | text null | 그룹(폴더) 이름. NULL이면 최상위에 표시. 앞뒤 공백 제거 후 빈 문자열이면 NULL로 정규화 |
| name | text | 표시 이름 |
| description | text | 선택 설명 |

같은 그룹 안에서는 대소문자 무시 이름 중복을 금지한다. 유니크 인덱스는 `(COALESCE(group_name, ''), lower(name)) WHERE deleted_at IS NULL`인 부분 식 인덱스로 만든다. SQLite는 유니크 인덱스에서 NULL끼리 서로 다른 값으로 보므로 `COALESCE(group_name, '')`를 쓴다. 다른 기기와 이름이 겹치면 동기화 시 들어온 쪽 이름 뒤에 ` (2)`를 붙인다(F 문서 5절).

### note_type · note_type_version
- `note_type(id, name, current_version_id, archived_at, 동기화 열)`은 목록과 신규 작성 시 사용하는 유형이다. 기본 유형은 설치 시 제공하며 수정하거나 삭제할 수 없다. 기본 ID는 `basic`, `reversed`, `cloze`, `type`으로 유지한다. 사용자 정의 유형은 UUIDv7이다. 삭제는 신규 선택 목록에서 제외하는 보관 처리다. 참조 노트가 있으면 삭제 버튼을 막는다. 늦게 도착한 오프라인 노트는 보관된 정의로 읽고 편집할 수 있다.
- `note_type_version(id, type_id, parent_id, definition, created_at, device_id, server_seq)`은 변경 불가다. 기본 버전 ID는 `<기본 ID>@1`, 새 버전은 UUIDv7이다. 정의에는 D 1절의 필드·정렬 기준·템플릿(방식, 블록 또는 HTML 코드)·유형 CSS가 모두 들어간다. 복합 외래 키로 유형과 버전의 소속을 검증한다. 현재 버전 포인터는 정의와 같은 트랜잭션에서 설정한다.
- 기본값 설치는 같은 ID에 대해 한 번만 한다. 기존 노트는 유형 문자열과 필드 키를 그대로 쓰고 `version_id`만 채운다. 기존 카드·로그의 키나 스케줄은 변경하지 않는다.

### note
| 열 | 타입 | 설명 |
|---|---|---|
| id, 동기화 열 | | |
| deck_id | text | 소속 덱 ID. 한 노트의 모든 카드는 이 덱에 속한다 |
| notetype | text | `note_type.id` 참조 |
| version_id | text | 이 노트가 사용하는 불변 정의 ID |
| fields | json | 해당 버전의 필드 ID → 문자열 값. 이름과 위치는 키로 쓰지 않는다(D 1절) |
| sort_text | text | 사용자 정의는 정렬 필드의 평문. 기본 유형의 정렬·중복 검사 기준 텍스트 (`basic`/`reversed`/`type`은 `front`, `cloze`는 `text`에서 마크다운·클로즈 구문 제거) |
| checksum | integer | `sort_text` 정규화 해시, 임포트 중복 검사용 |
| status | text | `active`, `draft`(MCP 추가 검토 대기), `pending_delete`(MCP 삭제 확인 대기) |
| source | text | `ui`, `import`, `mcp` |
| source_ref | text null | 임포트 작업 id, MCP 호출 id 등 |

- `status != 'active'`인 노트의 카드는 학습 큐에서 제외한다(C 문서 4절).
- 동기화 `upsert note`는 `status`·`source`를 위 허용 값으로만 받고 다른 값은 `invalid_input`으로 거부한다.
- MCP가 `delete_notes`를 호출하면 노트를 즉시 지우지 않고 `status = 'pending_delete'`로 바꾼다. 사람이 웹 UI에서 최종 확인해야 `deleted_at`이 기록된다(E 문서 3절).

### note_tag
별도 `tag` 표 없이 정규화된 태그 문자열 자체를 키로 사용한다. 두 기기가 오프라인에서 같은 태그를 붙여도 이름 충돌이 생기지 않는다.

| 열 | 타입 | 설명 |
|---|---|---|
| note_id | text | |
| tag | text | 소문자 정규화 문자열. `영어::구동사`처럼 `::`로 계층 표현 가능 |
| 동기화 열 | | 복합 기본 키 `(note_id, tag)`. 삭제도 소프트 삭제 |

- 동기화 `note_tag` upsert·delete는 정규화 결과가 빈 문자열인 태그를 `invalid_input`으로 거부한다.

### card
| 열 | 타입 | 설명 |
|---|---|---|
| id, 동기화 열 | | 기본 유형 id = `UUIDv5(앱 고정 네임스페이스, "<note_id>:<card_ord>")`. 기기와 서버가 따로 만들어도 같은 ID가 나온다 |
| note_id | text | |
| template_id | text null | 기본은 null. 사용자 정의는 불변 템플릿 ID. 같은 노트 안에서 ID별 한 장 |
| card_ord | integer | 사용자 정의에서는 표시 순번이며 키가 아니다. `basic`/`type`: `0`, `reversed`: `0`(앞→뒤)·`1`(뒤→앞), `cloze`: 클로즈 번호(`1, 2, ...`) |
| deck_id | text | 소속 덱 ID (`note.deck_id`와 항상 동기화되는 조회·인덱스용 캐시) |
| state | integer | 0 New, 1 Learning, 2 Review, 3 Relearning (ts-fsrs `State`) |
| due_at | integer | 다음 복습 시각 |
| stability, stability_fast, difficulty | real | FSRS-7 기억 상태. 신규는 null |
| step | integer | 학습 단계 위치 |
| reps, lapses | integer | |
| last_review_at | integer null | |
| suspended | integer(bool) | |
| buried_until | integer null | 이 시각(다음 하루 시작) 전까지 큐에서 제외 |
| model_version | text | 상태를 만든 모델 (`FSRS-7`) |

카드의 스케줄 열은 **`review_log`에서 다시 계산할 수 있는 캐시**다. 충돌 시 서버는 로그를 재생해 덮어쓴다(F 문서 5절).

인덱스: `(deck_id, suspended, state, due_at)`, `(note_id)`, `(server_seq)`.

### review_log (추가 전용)
| 열 | 타입 | 설명 |
|---|---|---|
| id | text | UUIDv7 |
| card_id | text | |
| kind | text | `review`, `reset`(기억 초기화) |
| rating | integer | 1 Again, 2 Hard, 3 Good, 4 Easy (`reset`은 0) |
| review_time | integer | 기기에서 평가한 시각 |
| state_before, due_before, last_review_before | | 되돌리기와 재생 검증용 스냅샷 |
| stability_before, stability_fast_before, difficulty_before | real | |
| step_before, reps_before, lapses_before | integer | 학습 단계·반복·실패 수 복원용 스냅샷 |
| duration_ms | integer | 답하는 데 걸린 시간, 상한 60초 |
| device_id, device_seq | | `(device_id, device_seq)` 유니크. 중복 업로드 방지 |
| server_seq, server_received_at | | 서버가 채움 |
| model_version, weights_version | | 재생 시 같은 설정인지 확인 |
| buried_card_ids | json | 이 평가로 매장한 형제 카드 id 배열. 되돌리기 시 매장 해제용 |

되돌리기는 이 표를 수정하지 않고 `review_undo`에 행을 추가한다.

### review_undo (추가 전용)
| 열 | 설명 |
|---|---|
| id, review_id, created_at, device_id, device_seq, server_seq | 되돌린 복습. 재생 시 해당 복습을 건너뛴다 |

### media
| 열 | 타입 | 설명 |
|---|---|---|
| sha256 | text | 기본 키(유니크). 같은 파일은 한 번만 저장 |
| original_filename | text | 업로드 시 원래 파일명(참고용, 유니크 아님) |
| mime, size | | MIME 타입과 바이트 크기 |
| 동기화 열 | | `created_at`, `updated_at`, `deleted_at`, `device_id`, `server_seq` |

- 파일은 `data/media/<sha256 앞 2자>/<sha256>`에 저장한다.
- 노트 필드 Markdown은 파일 이름이 아니라 **`sha256`**으로 참조한다: `![설명](/media/<sha256>)`, `[sound:<sha256>]` (D 문서 4절).
- 파일명 유니크 제약을 없애 `sha256`과 `filename`의 이중 유니크 충돌을 원천 차단한다.

### import_job
| 열 | 설명 |
|---|---|
| id, created_at, filename, options(json), status(`previewed`, `done`), summary(json: 추가 노트·생성 카드·건너뜀·오류 수), error_rows(json) | 임포트 단위 기록 |

### schema_rejection (서버 전용)
기기별 `(device_id, device_seq)`에 버전 충돌 사유와 서버 버전을 기록한다. 다음 푸시의 확인 번호(`ack_seq`)까지 정리한다. 재전송 시에는 원래 거부 결과를 돌려준다.

### device
| 열 | 설명 |
|---|---|
| id, name, user_agent, last_sync_at, last_server_seq, last_applied_seq, clock_offset_ms, revoked_at | 기기 목록과 동기화 상태. 폐기된 기기의 동기화는 거부. `last_applied_seq`는 이 기기에서 받아 처리를 끝낸(적용·거부 포함) 가장 큰 `device_seq`. 이 값 이하의 op는 다시 와도 건너뛴다 (F 문서 4절 푸시) |

### server_sync_state (서버 전용, 단일 행)
| 열 | 설명 |
|---|---|
| id(`singleton`), last_seq, purged_through_seq, epoch | `last_seq`: 마지막으로 부여한 `server_seq`(1절). `purged_through_seq`: 정리 작업이 영구 삭제한 행 가운데 가장 큰 `server_seq`(지운 행이 없으면 이전 값 유지, 같은 트랜잭션에서 갱신). 이보다 작은 `since`로 온 풀은 삭제를 놓치므로 410으로 거부하되, `since=0`에서 시작한 전체 풀의 후속 페이지가 현재 `purged_through_seq`를 `full_purge_seq`로 보내면 허용한다(F 문서 4절). `epoch`: 무작위 값. 백업 복원 명령이 새 값으로 바꾼다. 풀 응답에 넣어 기기가 복원을 알아차리게 한다 (F 문서 4절 풀). 이 표의 행 자체는 풀로 보내지 않는다 |

### note_fts (서버 전용, 파생 표)
| 열 | 설명 |
|---|---|
| note_id (UNINDEXED), body | SQLite FTS5 가상 표(`tokenize='trigram'`). `body`는 마크다운·클로즈 구문을 제거한 노트 필드 텍스트. MCP `search_notes`용(E 문서 2절) |

- 노트를 쓰는 같은 트랜잭션에서 서비스 계층이 갱신한다. 원천 데이터(`note.fields`)에서 언제든 다시 만들 수 있는 파생 값이므로 동기화·풀·전체 내보내기 대상이 아니며 `server_seq`가 없다.
- 노트가 영구 삭제될 때 함께 지운다.

### api_token
| 열 | 설명 |
|---|---|
| id, name, token_hash(sha-256), scopes(json), created_at, expires_at, last_used_at, revoked_at | 평문 토큰은 저장하지 않는다(E 문서 4절) |

### session
| 열 | 설명 |
|---|---|
| id, token_hash(sha-256), device_id, created_at, expires_at, last_seen_at | 웹 로그인 세션(E 문서 4절) |

### audit_log (추가 전용)
| 열 | 설명 |
|---|---|
| id, created_at, actor(`ui`, `mcp`, `sync`), token_id, action, target_ids(json), summary | MCP의 쓰기·삭제 제안, 동기화 이름 충돌 처리, 파괴·보안 작업(삭제 확정, 토큰 발급·폐기, 기기 폐기)만 기록한다 |

## 4. 카드 생성 규칙
- `basic`: `front`가 비어 있지 않으면 카드 1장(`card_ord = 0`).
- `reversed`: `front`와 `back`이 모두 비어 있지 않으면 카드 2장(`card_ord = 0, 1`). 한쪽만 비어 있지 않으면 그 방향 1장만 생성.
- `cloze`: `text`에 있는 `{{c숫자::...}}` 번호마다 카드 1장(`card_ord = 숫자`).
- `type`: `front`와 `answer`가 비어 있지 않으면 카드 1장(`card_ord = 0`).
- 사용자 정의는 D 1절의 유효한 템플릿마다 `UUIDv5(동일 네임스페이스, "<note_id>:template:<template_id>")`로 한 장을 만든다. 표시 순서나 버전 ID는 제외한다. `(note_id, template_id)`는 사용자 정의에만 유일하다. 순서까지 묶는 전역 유일 제약은 두지 않는다.
- 기본 유형 카드 ID는 `UUIDv5(앱 고정 네임스페이스, "<note_id>:<card_ord>")`로 계산한다. 기기가 오프라인에서 만든 카드와 서버가 만든 카드가 항상 같은 ID가 된다.
- 노트 수정 시 새로 필요한 카드는 만들고, 더 이상 생성되지 않는 카드(예: `cloze`에서 `c2` 삭제)는 소프트 삭제한다. 나중에 같은 번호를 다시 추가하면 같은 ID 행의 `deleted_at`을 비워 되살려 기존 학습 상태와 복습 기록을 이어 간다(30일 뒤 영구 삭제된 뒤라면 새로 생성).
- 어떤 카드가 있어야 하는지는 기기와 서버가 동일한 유형 버전과 생성 규칙(`core/cardgen`)으로 계산하며, **서버가 최종 확정**한다(F 문서 5절).
- 기본 유형의 저장·편집 화면 필수 판정도 이 방향별 규칙을 따른다(예: `basic`은 `front`만 있으면 저장·1장 생성, `back`·`memo`는 선택). 기본 유형 정의의 `required` 표기는 사용자 정의에만 적용되는 게이트 기준이므로 기본 유형의 저장을 막지 않는다. 사용자 정의는 정의의 `required`가 저장 게이트다(D 1절).
- 노트 `status`가 `draft` 또는 `pending_delete`이면 카드는 유지하되 학습 큐에서 제외한다.

### 삭제 연쇄
- 노트 삭제: 그 노트의 카드와 `note_tag`를 함께 소프트 삭제한다.
- 덱 삭제: 그 덱에 속한 노트(`note.deck_id`), 카드, `note_tag`를 함께 소프트 삭제한다.
- 연쇄는 기기와 서버가 같은 규칙(`core`)으로 각자 적용한다. 기기는 덱·노트 삭제 op만 보내고, 연쇄로 지운 카드는 op로 보내지 않는다(F 문서 3절).

## 5. 마이그레이션
- 서버: Drizzle Kit으로 SQL 마이그레이션 파일을 만들고, 앱 시작 시 백업 후 자동 적용한다.
- 클라이언트: Dexie 스키마 버전으로 관리한다. 동기화 프로토콜 버전이 서버와 맞지 않으면 서버가 `426`을 돌려주고 클라이언트는 앱 업데이트를 안내한다(F 문서 4절).
- 열 추가는 자유롭게, 열 의미 변경·삭제는 두 단계(새 열 추가 → 이전 열 제거)로 한다.

## 6. 클라이언트 전용 표 (IndexedDB)
서버에는 없고 기기 안에만 있는 표다. 나머지 동기화 대상 표(`settings`, `deck`, `note_type`, `note_type_version`, `note`, `card`, `note_tag`, `review_log`, `review_undo`, `media`)는 위 서버 표와 같은 구조의 사본이다(F 문서 2절).

| 표 | 열 | 설명 |
|---|---|---|
| schema_inbox | server_seq, entity, payload | 정의가 도착하기 전까지 보류한 풀 데이터 |
| schema_conflict | device_seq, note_id, version_id, payload, reason | 버전 충돌 원문 및 복구에 필요한 정의. 재적용 또는 명시적 폐기까지 유지 |
| outbox | device_seq, kind, entity, entity_id, payload, client_time | 미전송 변경 (F 문서 3절) |
| media_cache | sha256, mime, size, blob, uploaded(bool), upload_error, last_used_at | 받아 둔 미디어와 이 기기에서 첨부한 미디어. `uploaded=false`는 상한 정리 대상에서 제외 |
| sync_state | device_id, next_device_seq, ack_seq, last_server_seq, server_epoch, last_backup_at, clock_offset_ms, protocol | 동기화 커서. `device_id`는 로그인 응답으로 받은 이 기기의 ID, `next_device_seq`는 다음 아웃박스 op에 줄 번호(아웃박스 행 추가와 같은 트랜잭션에서 증가), `server_epoch`는 마지막으로 받은 서버 `epoch`, `last_backup_at`은 C8 백업 경고 표시용 |

오프라인 첨부 제한: 파일당 20MB(서버와 같음), 미업로드 파일 합계 200MB. 넘으면 첨부를 막고 이유를 표시한다.
