# C. 학습 규칙

카드가 언제, 어떤 순서로 나오는지 정의한다. 기본값은 FSRS 권장값과 검증된 간격 반복 원칙을 따른다.

## 1. 카드 상태

| 상태 | 의미 | 다음 상태 |
|---|---|---|
| New | 아직 학습하지 않음 | 첫 평가 후 Learning (Easy면 Review) |
| Learning | 학습 단계 진행 중 | 단계 완료 시 Review |
| Review | 졸업한 카드 | Again이면 Relearning, 그 외 Review |
| Relearning | 잊은 카드의 재학습 | 단계 완료 시 Review |

상태 값과 전이는 `ts-fsrs`가 계산한다. 앱은 결과를 저장하고 큐를 만든다.

## 2. 스케줄러

### 라이브러리
- `ts-fsrs` 6의 선언형 API를 쓴다: `defineScheduler({ model: FSRS7Model, chrono: dateChrono })`에 미들웨어를 `.use(...)`로 붙이고 `.create({ config })`로 전역 스케줄러 인스턴스를 만든다 ([ts-fsrs 빠른 시작](https://open-spaced-repetition.github.io/ts-fsrs/ja-JP/guide/quick-start.md)).
- 레거시 API(`fsrs()`, `createEmptyCard`, `generatorParameters`)는 쓰지 않는다 ([ts-fsrs 이전 가이드](https://open-spaced-repetition.github.io/ts-fsrs/ja-JP/guide/migration.md)).
- FSRS-7은 `fractionalDays: true`를 쓰고, 카드에 `stabilityFast`가 추가된다.
- `review()`는 입력 카드를 바꾸지 않고 새 카드와 로그를 돌려준다. 이 결과를 그대로 `card`와 `review_log`에 저장한다.
- 스케줄러 정의는 앱 전역에서 한 번 만들고, `settings`의 학습 설정이 바뀔 때만 인스턴스를 다시 만든다.

### 전역 학습 설정 기본값 (`settings`)

| 설정 | 기본값 | 근거 |
|---|---|---|
| desired_retention | 0.90 (보통) | FSRS 내부 값. UI에서는 복습 빈도 3단계(가끔 0.85 · 보통 0.90 · 자주 0.94)로 선택 |
| learning_steps | `1m 10m` | FSRS에서는 하루 안에 끝나는 짧은 단계 권장. 비어 있으면 저장할 수 없다 |
| relearning_steps | `10m` | 비어 있으면 저장할 수 없다 |
| maximum_interval | 36500일 | 1 이상 안전 정수(`Number.MAX_SAFE_INTEGER` 이하) |
| enable_fuzz | true | 같은 날 몰림 방지 |
| new_per_day | 20 | 일일 신규 카드 상한. 0 이상 안전 정수. `reviews_per_day`도 같다 |
| reviews_per_day | 200 | 일일 복습 카드 상한 |
| bury_siblings | true | 형제 카드 자동 매장 (단일 on/off) |
| leech_threshold | 8 | 1 이상 안전 정수. 실패 누적 임계값 ([Anki 거머리](https://docs.ankiweb.net/leeches.html)) |
| leech_action | `tag_and_suspend` | 노트에 `leech` 태그 + 카드 보류 (`tag_only` 선택 가능) |

- `timezone`은 IANA 시간대 이름이며 `Intl.DateTimeFormat`이 인식해야 한다(C 3절).
- `desired_retention`은 0보다 크고 1보다 작은 값이다.
- `learning_steps`·`relearning_steps`는 공백으로 구분한 `m`·`h`·`d` 단위 단계 목록(`parseSteps` 형식)이고 하나 이상이어야 한다. 비어 있거나 해석할 수 없는 단계는 저장할 수 없다.
- `leech_action`은 `tag_and_suspend` 또는 `tag_only`, `model`은 `FSRS-7`만 쓴다. `weights`는 비어 있거나 FSRS-7 가중치 34개의 유한한 숫자 배열이고, `weights_version`은 1 이상의 안전한 정수다.
- 동기화 `upsert settings`로 받은 값도 이 규칙을 서버 zod 스키마에서 검증하고 위반한 op는 `invalid_input`으로 거부한다.

설정 화면은 복습 빈도(가끔·보통·자주)를 학습 설정의 가장 위에 두고, 학습 단계에 1일 이상을 넣으면 경고한다.

### 평가 버튼
Again(1), Hard(2), Good(3), Easy(4). 화면에 각 버튼의 다음 간격을 표시한다. 도움말에 "기억하지 못했으면 Hard가 아니라 Again"을 명시한다. Hard를 실패로 쓰면 간격이 비정상적으로 길어진다 ([Anki 덱 옵션](https://docs.ankiweb.net/deck-options.html)).

## 3. 하루 경계
- "오늘"은 `settings.timezone`에서 `settings.day_start_hour`(기본 4시)부터 다음 날 같은 시각까지다.
- 하루 한도, 매장 해제, 통계의 날짜 집계는 모두 이 경계를 쓴다.
- 시간대나 `day_start_hour`를 바꾸면 **즉시 적용**한다(지연 적용 대기 열은 두지 않는다).
- 학습 단계가 하루 경계를 넘으면 일 단위로 바뀐다. 예: 경계까지 5시간 남았는데 단계가 6시간이면 다음 날로 넘어간다.

## 4. 큐 구성

### 학습 단위
- **개별 덱**(`/study/[deckId]`) 또는 **그룹 전체**(`/study/group?name=...`)를 학습 대상으로 선택할 수 있다.
- 그룹 전체 학습은 `deck.group_name = group`인 모든 활성 덱의 카드를 모아 하나의 큐로 구성한다.

### 수집 순서
당일 학습 카드 → 일 단위 학습 카드 → 복습 카드 → 신규 카드 순으로 모은다.

| 그룹 | 조건 | 정렬 |
|---|---|---|
| 당일 학습 | state ∈ {Learning, Relearning}, due_at ≤ now, 단계가 하루 미만 | due_at 오름차순. 다른 카드가 없으면 최대 20분 앞당겨 표시 |
| 일 단위 학습 | 하루 이상 단계, due_at < 오늘 끝 | 복습 카드와 섞음 |
| 복습 | state = Review, due_at < 오늘 끝 | 기한 순, 같은 날은 무작위 |
| 신규 | state = New | 노트 ID 오름차순(UUIDv7이라 만든 순서), 같은 노트 안에서는 현재 노트 버전의 `card_ord` 순. 사용자 정의 카드도 각각 독립된 FSRS 상태를 갖는다 |

공통 제외 조건: `suspended = 1`, `buried_until > now`, 노트 `status != 'active'`(`draft`, `pending_delete`), 소프트 삭제(`deleted_at IS NOT NULL`).

### 학습 중 노트 편집
- 학습 중 `E`·[편집] 버튼으로 여는 D06 편집 패널/시트가 열려 있는 동안에는 평가·되돌리기·매장·보류와 관련 단축키를 실행하지 않는다. 세션 상태(현재 카드 ID, 큐, 되돌리기 스택, 정답 공개 상태, 입력값, 타이머)는 바꾸지 않는다.
- 저장·취소로 패널을 닫으면 현재 카드만 다시 렌더링한다. 정답 공개 상태와 경과 시간은 유지하고, 편집으로 현재 카드가 사라졌으면 다음 카드로 넘어간다. 저장 규칙(필수 필드·0장 금지 등)은 P05와 같다.

### 평가 후 갱신
- 학습 세션은 시작할 때 대상의 활성 카드·노트, 설정, 오늘의 유효 복습 로그와 되돌리기를 메모리에 읽어 둔다.
- 평가 직후에는 방금 평가한 카드의 새 스케줄 상태(거머리 보류 포함), 형제 매장 결과, 방금 추가된 오늘 복습 로그만 그 메모리 스냅샷에 반영하고 `core/queue`로 큐를 다시 계산해 다음 카드를 고른다. 다음 카드도 메모리의 카드·노트로 그리고 다음 간격(`previewIntervals`)만 다시 계산한다. 이 결과는 같은 시각에 IndexedDB에서 전체를 다시 읽어 계산한 큐·남은 수·한도·다음 카드와 같아야 한다.
- 하루 경계가 넘어간 경우와 되돌리기·수동 매장·보류·편집처럼 현재 카드나 스냅샷을 다시 만들어야 하는 동작은 스냅샷을 버리고 IndexedDB에서 전체를 다시 읽는다.
- 다른 탭의 쓰기나 동기화 적용은 남은 큐를 IndexedDB에서 다시 계산하되 보고 있는 카드의 표시·공개 상태·입력값은 유지한다(F 4절). 같은 탭의 평가가 만든 알림은 위 증분 갱신이 이미 반영했으므로 다시 읽지 않는다.
- 완료 상태의 오늘 통계와 다음 대기 카드는 세션 스냅샷(누적된 오늘 로그·되돌리기·카드)에서 계산한다.

### 하루 한도
- 한도는 전역 설정(`new_per_day`, `reviews_per_day`)을 기준으로 **오늘의 전체 평가**에 적용한다. 학습 대상(개별 덱 또는 그룹) 선택은 큐의 수집 범위만 정하고, 한도 차감은 대상과 무관하게 오늘의 모든 유효한 복습 로그(되돌리지 않은 것, 8절)를 센다.
- 신규 한도: 오늘 처음 학습한 신규 카드 수(오늘 날짜의 첫 `review_log` 기준)를 뺀 값.
- 복습 한도: 일 단위 학습 카드와 복습 카드를 합산한다. 신규 카드도 복습 한도에 포함되어, 복습 한도에 도달하면 신규를 보여 주지 않는다.
- 밀린 복습(오늘 끝 이전이 `due_at`인 활성 복습 카드 수, 하루 복습 한도로 자르기 전)이 신규 한도의 10배를 넘으면 홈 화면에 "신규 카드를 잠시 멈추세요" 안내를 표시한다.

### 신규와 복습 섞기
신규 카드는 복습 사이에 고르게 섞는다. 다른 방식은 설정으로 두지 않는다.

## 5. 매장(Bury)
- `bury_siblings`가 켜져 있으면, 카드를 평가할 때 같은 노트의 다른 카드(다른 사용자 정의 템플릿 포함, 형제)를 `buried_until = 다음 하루 시작`으로 설정한다. (`reversed`의 반대 방향 카드, `cloze`의 다른 번호 카드가 같은 날 연달아 나오는 것을 방지)
- 수동 매장: 학습 중 단축키로 현재 카드 또는 같은 노트의 모든 카드를 다음 하루 시작까지 매장한다.

## 6. 보류(Suspend)와 기억 초기화(Reset)
- **보류**: 보류된 카드는 모든 큐에서 빠진다. 스케줄 상태는 유지되며, 해제하면 원래 `due_at`으로 돌아간다.
- **기억 초기화**: 노트 목록 일괄 작업에서 카드를 `New` 상태로 되돌린다. `review_log`에 `kind = 'reset'` 행을 추가하고 카드의 `state`, `due_at`, `last_review_at`, `stability`, `stability_fast`, `difficulty`, `step`, `reps`, `lapses`와 매장(`buried_until`)을 초기화한다. 보류(`suspended`)는 유지한다. 과거 복습 로그는 그대로 남는다.

## 7. 거머리(Leech)
- `Review` 상태에서 `Again`을 누르면 `lapses`가 증가한다. `lapses`가 `leech_threshold`(기본 8)에 도달하면 거머리로 판정한다.
- 이후 임계값의 절반 간격(8이면 12, 16 …)마다 다시 알린다.
- **처리 주체**: 평가를 수행하는 **클라이언트(`client` + `core`)**가 거머리 도달 여부를 판정한다. `review` op를 기록하는 같은 로컬 트랜잭션에서 `note_tag`에 `leech` 태그 추가 op를 넣고, `leech_action = 'tag_and_suspend'`이면 카드 `suspended = 1` upsert op를 함께 아웃박스에 적재한다. 화면에는 토스트로 "거머리 카드로 보류되었습니다 · 편집"을 알린다.
- 노트 목록 화면의 `거머리` 필터에서 편집, 보류 해제, 삭제를 처리한다.

## 8. 되돌리기(Undo)
- 학습 중 직전 평가를 되돌릴 수 있다(연속 되돌리기 최대 10회, 같은 세션 안).
- 되돌린 복습은 하루 한도(4절)와 통계에서 제외한다.
- 되돌리기 상한: 클라이언트는 같은 세션에서 연속 10회까지이며(J 문서 8절), 서버는 세션 식별이 없으므로 같은 카드의 `review_undo` 누적 10회를 상한으로 대체한다.
- 기억 초기화(6절) 이후에는 그보다 이른 복습을 되돌릴 수 없다(`already_reset` 사유로 거부). reset은 의도적인 초기화이므로 옛 복습의 스냅샷 복원으로 되돌리지 않는다.
- 삭제된 카드의 undo·reset은 로그만 남기고 카드를 바꾸지 않는다(삭제 후 들어온 복습과 같은 원칙, F 문서 5절).
- 되돌리기는 `review_undo` 행을 추가하고, 카드를 로그의 `*_before` 스냅샷(`state_before`, `due_before`, `last_review_before`, `stability_before`, `stability_fast_before`, `difficulty_before`, `step_before`, `reps_before`, `lapses_before`)으로 복원한다. 로그의 `buried_card_ids`에 있는 형제의 매장도 해제한다.
- `review_log` 원 행은 지우지 않는다. 재생 시 되돌린 복습을 건너뛴다.
- 위 스냅샷 복원은 기기 안에서 하는 처리다. 서버는 `undo` op를 받으면 `review_undo`를 추가한 뒤, 되돌린 복습이 서버 기준으로 그 카드의 마지막 복습(되돌리지 않은 것 중)이면 `*_before`로 복원하고, 아니면 9절 재생으로 다시 계산한다. 그사이 다른 기기가 같은 카드를 복습했으면 스냅샷 복원이 그 복습 결과를 지우기 때문이다 (F 문서 5절 복습 처리). 형제 매장 해제도 서버에서 같은 방식으로 한다.
- 거머리 발동 시 별도 op로 기록된 `leech` 태그·보류는 자동 취소하지 않으며, 필요 시 토스트의 "편집" 또는 노트 목록에서 해제한다.

## 9. 기억 상태 재계산(재생)
- 카드의 스케줄 열은 `review_log`에서 다시 만들 수 있어야 한다.
- 재생 대상: 해당 카드의 생성 시점 또는 마지막 `reset` 이후의 로그 중, `review_undo`에 없는 것. `review_time` 순서.
- 같은 모델과 가중치 버전으로 재생한다. 가중치가 바뀌었으면 기존 `due_at`은 유지하고 기억 상태만 갱신한다.
- 전역 설정(학습 단계 등)은 버전을 두지 않으므로 재생은 현재 `settings` 값으로 한다. 설정이 바뀐 뒤 재생하면 저장된 상태와 조금 다를 수 있고, 이 차이는 허용한다.
- 쓰이는 곳: 동기화로 과거 시각의 복습이 늦게 도착했을 때(F 문서 5절), 데이터 검증 작업.

## 10. 통계 (요약)
별도 상세 통계 페이지는 두지 않고, 홈 화면(`/`)과 MCP `get_stats`에서 핵심 지표만 제공한다.
- 오늘 요약: 학습 수, 소요 시간, 신규·복습·재학습 수.
- 덱/그룹별: 신규·학습 중·복습 예정 수.
- 실제 기억률: 지난 30일 `Review` 상태 평가 중 `Again`이 아닌 비율. 홈 화면에는 목표치를 노출하지 않고 실제 기억률만 표시한다.
- MCP `get_stats`의 오늘 요약과 지난 30일 기억률은 하루 경계로 `[오늘 시작, 다음 날 시작)` 범위만 집계한다. 미래 날짜의 `review_time` 로그는 넣지 않는다.
- 히트맵, 30일 예측 막대그래프, 시뮬레이터, 파라미터 최적화(`@open-spaced-repetition/binding`)는 후순위.

## 11. 테스트 케이스 (M1 완료 기준)
1. 신규 카드 Good → Learning, 10분 뒤 due. 다시 Good → Review.
2. Review 카드 Again → Relearning, `lapses + 1`.
3. `lapses` 8 도달 → `leech` 태그와 보류 op 생성. 12에서 재알림.
4. 신규 한도 20: 21번째 신규는 큐에 없음. 하루 경계 후 다시 20.
5. 복습 한도 도달 시 신규 미표시.
6. 형제 매장: `bury_siblings = true`일 때 카드 A 평가 후 같은 노트 카드 B가 다음 날 4시까지 제외.
7. 되돌리기: Learning·Review 카드 평가 → 되돌리기 → 카드 상태(`state`, `step`, `reps`, `lapses` 포함), 형제 매장, 오늘 카운트가 평가 전과 같음.
8. 하루 경계: 03:59와 04:01 평가가 서로 다른 날로 집계.
9. 재생: 설정을 바꾸지 않은 상태에서 로그를 순서대로 재생한 결과가 저장된 카드 상태와 같음. `reset` 이후 로그만 재생됨.
10. `draft` 및 `pending_delete` 노트의 카드는 큐에 없음.
11. 그룹 전체 학습: 같은 `group_name`에 속한 여러 덱의 카드가 하나의 큐로 수집됨.
