# G. UI·배포·운영

화면 조작 원칙, 홈서버 배포, 백업과 업데이트를 정의한다. 화면 목록과 화면별 상세(주소, 대화상자, 공통 요소, 단계)는 H 문서가 기준이다.

## 1. 화면 조작

### 학습 화면 조작
| 키 | 동작 |
|---|---|
| Space / Enter | 정답 보기, 정답 화면에서는 Good |
| 1 2 3 4 | Again Hard Good Easy |
| Ctrl/Cmd+Z | 되돌리기 |
| E | 편집 |
| - / = | 카드 매장 / 노트 매장 |
| @ | 보류 |

- 입력형(`type`) 카드에서는 입력창에 포커스가 있을 때 모든 문자·숫자·공백 단축키(`Space`, `1`~`4`, `E`, `-`, `=`, `@`)를 끄고, `Enter`만 "정답 보기"로 동작한다.
- 모바일에서는 카드 영역을 탭하면 정답을 공개한다. 스와이프 평가는 사용하지 않는다. 세로 기본 배치와 가로 오른손 배치 시안은 H 문서 P03에서 비교한다.
- 다크 모드는 시스템 설정을 따르고 수동 전환을 제공한다.

### 노트 유형 편집
- 필드와 카드 앞뒷면 블록은 드래그 또는 이동 메뉴로 배치한다. 키보드와 터치에서도 위·아래 이동, 다른 면에 추가, 제거가 가능해야 한다. 이동 후 포커스를 따라가게 하고 순서를 읽어 준다.
- 정의 변경과 미리보기는 로컬에서 처리한다. 필드명과 유형명은 일반 텍스트로 출력하고, 사용자 값은 D 4절의 정제 경로를 거친다.

### UI 구현
- Svelte 5 컴포넌트, 스타일은 CSS 변수 기반 자체 스타일(UI 라이브러리 없이 시작).
- 색·간격·모서리 값은 Figma 변수 모음 `Dims · UI`(밝게·어둡게)를 `--dims-*` CSS 변수로 옮긴 `tokens.css` 하나에서만 정의한다(J 문서 10절). 값은 Figma에서 옮겨 오고 CSS에서 손으로 고치지 않는다. 옮기는 방법(내보내기 스크립트 또는 수동 절차)은 M3 시작 때 정해 여기에 적는다.
- 접근성: 버튼에 텍스트 라벨, 키보드만으로 학습 가능, 대비 4.5:1 이상.

## 2. 배포

### 구성
```
[폰/PC 브라우저] ─HTTPS─ [Cloudflare] ─터널─ [홈서버: cloudflared] ─HTTP─ [app 컨테이너:3000] ─ /data (SQLite, media, backups)
[Claude 등 MCP 클라우드] ─HTTPS─ 같은 경로 (/mcp)
```

- Claude 커스텀 커넥터는 Anthropic 클라우드에서 접속하므로 MCP 경로는 공개 주소가 필요하다([Claude 커스텀 커넥터 안내](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)). 공유기 포트를 열지 않고 공개하려고 Cloudflare Tunnel을 쓴다. Tailscale Funnel도 대안이다.
- Cloudflare Access를 앞에 두면 클라우드 MCP 클라이언트가 접속하지 못하므로, 웹 경로에만 적용하거나 쓰지 않고 앱 인증에 맡긴다.

### 컨테이너
- 기본 이미지 `node:24-slim`. ts-fsrs 6이 Node 24 이상을 요구한다([npm ts-fsrs](https://www.npmjs.com/package/ts-fsrs)).
- 다단계 빌드: 1단계 `npm ci` + `npm run build`(better-sqlite3 사전 빌드 바이너리가 없으면 빌드 도구로 컴파일), 2단계 `build/`, 운영 의존성, 마이그레이션 파일(`drizzle/`), 운영 스크립트(`scripts/`)만 복사.
- 실행: `node build`. adapter-node 환경 변수 `PORT=3000`, `HOST=0.0.0.0`, `ORIGIN=https://<공개 주소>`, `BODY_SIZE_LIMIT=25M`([adapter-node 문서](https://svelte.dev/docs/kit/adapter-node.md)). 파일당 20MB 업로드 시 multipart 헤더 여유를 확보하기 위해 25M으로 둔다. 공개 주소를 `paths.origin`으로 설정했다면 그쪽이 우선한다.
- 미디어 다중 첨부 시 클라이언트는 한 요청에 여러 파일을 묶지 않고 파일 1개씩 순차 업로드한다(F 문서 4절).
- 비루트 사용자로 실행, `/data`만 쓰기 가능. 호스트 바인드 디렉터리 `./data`는 컨테이너 사용자와 같은 uid/gid(10001) 소유로 미리 만든다.

### 정상 종료
- adapter-node가 `SIGTERM`/`SIGINT`를 받아 새 연결을 받지 않고 진행 중 요청이 끝나기를 기다린다. `SHUTDOWN_TIMEOUT`(초, 기본 30)을 넘긴 연결은 강제로 닫고, 모든 연결이 닫히면 `sveltekit:shutdown` 이벤트를 보낸다(공식 adapter-node "Graceful shutdown").
- 앱은 `sveltekit:shutdown`을 받으면 새 백그라운드 작업 예약(다음 백업·재시도)을 멈추고, 진행 중인 백업·정리 작업이 있으면 끝날 때까지 최대 10초 기다린다. 한도를 넘기면 그 작업을 포기하고 계속 진행한다. 그다음 SQLite 연결을 닫고(WAL 체크포인트 `PRAGMA wal_checkpoint(TRUNCATE)` 포함), 자기 pid가 만든 `app.lock`만 지우고 종료 코드 0으로 프로세스를 끝낸다. 신호가 여러 번 와도 정리는 한 번만 실행한다.
- `docker-compose.yml`의 `app` 서비스는 `stop_grace_period: 20s`와 `SHUTDOWN_TIMEOUT: 5`를 둔다. 최악의 종료 시간은 진행 중 요청 대기 5초 + 백업 작업 대기 10초로 15초 이내이며 Docker 유예 20초 안에 끝난다. 기본 `SHUTDOWN_TIMEOUT`(30초)를 그대로 두면 Docker 기본 유예(10초)에 먼저 SIGKILL되어 락 해제·DB 닫기가 실행되지 않으므로 두 값을 함께 맞춘다.

### docker-compose.yml (개요)
```yaml
services:
  app:
    image: srs:${APP_TAG}   # 날짜 태그, 되돌리기용
    restart: unless-stopped
    stop_grace_period: 20s
    environment:
      ORIGIN: ${ORIGIN}
      ADMIN_PASSWORD_HASH: ${ADMIN_PASSWORD_HASH}
      DATA_DIR: /data
      PORT: 3000
      HOST: 0.0.0.0
      BODY_SIZE_LIMIT: 25M
      SHUTDOWN_TIMEOUT: 5
    volumes:
      - ./data:/data
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://localhost:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s
  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    depends_on:
      app:
        condition: service_healthy
    command: tunnel run
    environment:
      - TUNNEL_TOKEN=${TUNNEL_TOKEN}
```
- 호스트 포트는 공개하지 않는다(`ports` 없음). `cloudflared`는 `app`이 `healthy`가 된 뒤 시작해 compose 네트워크 안의 `app:3000`으로 전달한다. 두 서비스 모두 필요한 환경 변수만 받으며 `TUNNEL_TOKEN`은 `cloudflared`에만 넘긴다.

### 재부팅 후 자동 복구 (Linux 홈서버)
- 운영 호스트는 Linux 홈서버(Docker)다. 호스트 재부팅 뒤 사람 손 없이 돌아오려면 두 가지가 모두 필요하다: ① 도커 데몬이 부팅 때 시작(`sudo systemctl enable --now docker`), ② 두 컨테이너의 `restart: unless-stopped`. 사용자가 `docker compose stop`으로 직접 멈춘 경우에만 재부팅 뒤에도 멈춰 있다.
- 재부팅 점검 순서: 호스트 재부팅 → `docker compose ps`에서 `app`이 `healthy`, `cloudflared`가 `running` → 공개 주소의 `/healthz`가 `200` → 폰에서 로그인 없이 앱 셸이 열리는지(서비스 워커 캐시) 확인. 이 점검을 M6 완료 기준 "재부팅 후 자동 복구"의 증거로 기록한다.
- 시간대: 컨테이너와 호스트 시계는 NTP로 맞춘다. 서버 `now`가 크게 틀리면 일간 백업 시각·`day_start_hour` 경계와 동기화 시계 오차 표시가 어긋난다.

### SQLite 설정
- `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`.
- DB 파일은 로컬 디스크(`/data`)에 둔다. NFS 같은 네트워크 파일 시스템 위에서는 WAL 잠금이 안전하지 않다.
- 앱 프로세스는 하나만 실행한다(단일 쓰기 주체).

## 3. 백업
- 매일 하루 시작 30분 뒤(`settings.timezone` 기준 `day_start_hour` + 30분, 기본 04:30, `day_start_hour`가 23이면 23:30) `better-sqlite3`의 `db.backup()`으로 `/data/backups/srs-YYYYMMDD.db`를 만든다. 파일 날짜는 그 실행 시각이 속한 현지 날짜(`dayKey`)다. 임시 파일에 백업한 뒤 원자적으로 이름을 바꿔 부분 파일을 남기지 않는다. 실행 중에도 일관된 사본이 나온다. 같은 날짜 파일이 이미 있으면 그날 백업은 성공한 것으로 보고 다시 만들지 않는다.
- 미디어는 `sha256` 이름의 불변 파일이라 추가분만 복사하면 된다.
- 보관: 일간 14개, 월간 12개. 정확히는 날짜가 오늘인 현지 날짜를 기준으로 ① 최신 일간 백업 14개(파일 이름 날짜 내림차순)와 ② 최근 12개 완료된 달력 월(현재 달 제외, 현지 `dayKey`의 연·월 기준) 각각의 마지막 일간 백업의 합집합을 남기고, 그 밖의 `srs-YYYYMMDD.db` 일간 파일만 지운다. 두 규칙에 함께 걸리는 파일은 한 번만 센다. `pre-migrate-*.db`와 이름이 다른 파일은 보관 정리 대상이 아니다.
- 톰스톤 정리 작업: 새 일간 백업이 성공한 직후에만 30일 지난 소프트 삭제 행을 영구 삭제하고 `purged_through_seq`를 같은 트랜잭션에서 갱신한다(B 문서 `server_sync_state`). 백업이 실패한 날이나 같은 날짜 백업이 있어 건너뛴 실행에서는 정리하지 않는다. 영구 삭제 대상 표는 B 문서 4절 삭제 연쇄 범위의 톰스톤 행(`note_tag`, `card`, `note`, `deck`)뿐이며 `media` 파일·`media` 행과 추가 전용 표(`review_log`, `review_undo`, `audit_log`)는 지우지 않는다. 자식 행을 먼저 지운 뒤에도 남는 자식 행이 있는 부모(`note`는 `card`·`note_tag`, `deck`은 `note`·`card`)는 외래 키 위반을 내지 않도록 삭제하지 않고 다음 정리로 미루며, `purged_through_seq`는 실제로 삭제한 행의 `server_seq`만으로 계산한다. 실제 삭제한 노트의 `note_fts` 행은 노트 id 집합으로 한 번에 지운다. 자세한 순서와 `purged_through_seq` 계산은 I 문서 8절에 둔다.
- 백업 실패·정리 실패는 카드 내용·토큰 없이 JSON 오류 로그 한 줄과 `GET /api/v1/ops/status`의 실패 시각에 남기고 앱은 계속 실행한다. 실패한 날은 정리하지 않는다. 백업은 성공하고 그 직후 정리만 실패하면 백업 성공을 유지하고 정리 실패(`purge_failed`)로만 기록·로그한다.
- 스케줄러는 시작 시 일간 백업 기록이 없거나 마지막 백업이 24시간을 넘으면 지연 없이 비동기로 한 번 실행한다. 백업이 실패하면 다음 정규 시각이 아니라 1시간 뒤 재시도하고, 연속 실패가 3회에 이르면 다음 정규 시각으로 돌아간다.
- 외부 사본: 백업 폴더를 다른 장소로 복사한다. 같은 디스크의 백업만으로는 디스크 고장에 대비할 수 없다. 이 프로젝트는 `rclone`으로 클라우드 저장소에 복사하는 방식을 기본으로 한다(저장소 종류·계정은 사용자가 정하며 저장소에는 값을 적지 않는다).
  - 호스트(컨테이너 밖)에서 `rclone sync ./data/backups <원격>:<버킷 또는 폴더>/dims-backups`를 하루 한 번, 일간 백업이 만들어진 뒤(기본 04:30 이후, 예: 05:30)에 cron 또는 systemd timer로 실행한다. `sync`는 원본에 없는 파일을 원격에서 지우므로, 보관 14일 정리가 원격에도 반영되는 점을 알고 쓴다(원격을 더 오래 보관하려면 `rclone copy` 사용).
  - 미디어(`/data/media`)는 `sha256` 불변 파일이라 `rclone copy ./data/media <원격>:.../dims-media`로 추가분만 올린다.
  - rclone 설정(`rclone.conf`)·원격 자격 증명은 홈서버에만 두고 저장소·이미지·로그에 넣지 않는다. 백업은 카드 내용을 담으므로 원격 저장소는 암호화(`crypt` 원격) 또는 비공개 접근 설정을 권장한다.
  - 외부 사본이 최신인지는 앱이 알 수 없다. 사용자가 분기 복구 연습 때 원격에서 내려받은 파일로 복원해 확인한다(아래 복구 절차).
- 설정 화면에 마지막 백업 시각과 크기를 표시하고, 백업 기록이 없거나 36시간 넘게 없으면 온라인일 때 경고 배너(`C8`)를 띄운다(36시간 정각은 경고하지 않고 오프라인이면 표시하지 않는다). 마지막 백업 시각은 동기화 `pull` 응답에도 함께 내려 보내 `(local)` 오프라인 가능 화면에서도 경고를 띄울 수 있게 한다(F 문서 4절). 이 시각(`last_backup_at`)과 36시간 경고, `GET /api/v1/ops/status`의 마지막 백업 시각·크기는 일간 백업 `srs-YYYYMMDD.db` 중 mtime이 가장 늦은 파일 하나만 기준으로 하고, 업데이트 전 마이그레이션 직전 백업(`pre-migrate-*.db`)은 세지 않는다.
- 복구 절차: 앱 중지 → 컨테이너 안에서 복원 스크립트 실행(`DATA_DIR=/data node scripts/restore-backup.mjs /data/backups/<백업 파일>.db`, 필요하면 `--force-stale-lock`) → 스크립트가 앱 데이터 디렉터리의 `app.lock`(`{pid, started_at, hostname}`)으로 앱 실행 중이면 거부한다. `hostname`이 현재 호스트와 같고 그 pid가 살아 있을 때만 실행 중으로 거부하며 같은 호스트의 살아 있는 pid는 `--force-stale-lock`을 줘도 거부한다. `hostname`이 다르거나 없는 구버전 락은 pid로 판단하지 않고 "다른 호스트/컨테이너에서 만든 락입니다. 앱이 정지됐는지 확인한 뒤 `--force-stale-lock` 옵션으로 다시 실행하거나 app.lock을 지우세요" 안내와 함께 기본은 거부하고, `--force-stale-lock`은 이런 hostname 불일치(없음 포함) 락에 한해 통과시킨다. 오류 메시지에도 같은 락 삭제·우회 방법을 적는다. → 스크립트가 백업 파일의 SQLite 유효성(`quick_check`)·마이그레이션 호환성·`server_sync_state`를 검사하고(검사는 백업 파일을 임시 디렉터리에 복사한 사본으로 수행해 `backups/`에 `-shm`·`-wal` 보조 파일을 남기지 않으며 백업 원본은 수정하지 않는다) 기존 DB(`srs.db`와 `-wal`·`-shm`)를 `srs.db.bak`(`-wal`·`-shm`는 `srs.db.bak-wal`·`srs.db.bak-shm`)으로 옮긴 뒤 새 `epoch`로 바꾼 백업으로 교체(B 문서 `server_sync_state`) → 앱 시작 → 각 기기는 다음 풀에서 `410`을 받아 미전송을 먼저 보낸 뒤 전체를 다시 받는다(F 문서 4절·6절). 자동 복원은 하지 않는다. 분기마다 한 번 복구 연습을 한다.
- 전체 JSON 내보내기(E 문서 1절)는 앱 없이도 데이터를 읽을 수 있는 이전용 사본이다. 형식 이름 `dims-export`, `format_version: 1`의 UTF-8 JSON이며 스트리밍으로 내려받는다. 포함 표는 `settings`, `deck`, `note_type`, `note_type_version`, `note`, `card`, `note_tag`, `review_log`, `review_undo`, `media`(미디어 행 메타데이터뿐, 바이너리 파일은 제외)이고 각 표의 소프트 삭제 행도 `deleted_at` 값과 함께 포함한다. 비밀번호 해시(환경 변수), `session`, `api_token`, `device`, `schema_rejection`, `import_job`, `audit_log`, 서버 전용 `server_sync_state`·`note_fts`는 넣지 않는다. 표 이름과 행 필드는 E 문서 2절에 적는다.

## 4. 마이그레이션과 업데이트
- Drizzle Kit으로 만든 SQL 마이그레이션을 앱 시작 시 적용한다. 적용 전에 자동으로 백업을 한 번 만들고, 실패하면 시작하지 않는다.
- 업데이트 순서: (동기화 프로토콜 변경 시 주요 기기 사전 동기화. 현재 protocol 3: `review_log` 기기 `id` 보존, F 4절) → 새 이미지 빌드 → `docker compose up -d` → 헬스체크 확인 → 브라우저는 서비스 워커 갱신 안내(`C2`)를 띄운다. 전체 풀 이어받기용 `full_purge_seq` 쿼리와 `purged_through_seq` 응답은 순수 추가형이라 protocol 3을 유지하고 사전 동기화 의무·`426` 처리 순서를 바꾸지 않는다(F 4절).
- 되돌리기: 이전 이미지 태그로 재시작 + 마이그레이션 직전 백업 복원. 그래서 이미지에 날짜 태그를 붙여 보관한다.
- 의존성 업데이트는 월 1회. 보안 공지가 있으면 즉시. SvelteKit, adapter-node는 최신 패치 버전을 유지한다.

## 5. 관찰
- 로그: JSON 한 줄 형식으로 stdout. `docker compose logs`로 확인. 요청이 끝나면 `{ t, level, method, path, status, duration_ms }`를 남긴다. `t`는 UTC 밀리초 정수, `level`은 `status < 500`이면 `"info"`·`500` 이상이면 `"error"`, `method`는 HTTP 메서드, `path`는 쿼리 문자열을 뺀 경로, `status`는 HTTP 상태 코드, `duration_ms`는 요청 처리 소요 밀리초다. 처리되지 않은 예외(`kind = "unknown"`)는 `handleError`에서 `{ t, level: "error", name, stack }`으로 남기며 `name`은 오류 이름, `stack`은 오류 메시지 줄을 뺀 스택 프레임만이다. `/healthz` 요청은 남기지 않는다. 쿼리 문자열·헤더·본문·쿠키·토큰·카드 내용·파일명은 남기지 않는다(경로의 `/media/<sha256>`만 허용). 로그인 실패·잠금(`429`)도 비밀번호·쿠키 없이 요청 로그의 상태 코드로만 남긴다. 백그라운드 작업 오류도 `{ t, level: "error", job, code, stack }` 형식으로 남기며 오류 메시지 원문·카드 내용·토큰은 남기지 않는다.
- `/healthz`: DB 쿼리 1회 성공 여부.
- 디스크 사용량: 설정 화면에 DB·미디어·백업 크기 표시. `GET /api/v1/ops/status`는 마지막 일간 백업 시각·크기, 이 프로세스의 마지막 백업·정리 시도·실패 시각, DB(`srs.db`·`-wal`·`-shm`)·미디어·백업 디렉터리 파일 크기 합계를 바이트 정수로 돌려주며 파일 경로나 파일 이름은 넣지 않는다. 디렉터리 크기는 백업 작업이 끝날 때 계산해 메모리에 두고, 캐시가 없는 첫 조회에서 한 번만 계산한다. 자세한 응답 필드는 E 문서 2절에 둔다.

## 6. 보안 점검표
- [ ] `ORIGIN`(또는 `paths.origin`)이 실제 공개 주소와 같음
- [ ] 관리자 비밀번호 설정, 기본값 없음
- [ ] MCP 토큰은 해시 저장, 사용하지 않는 토큰 폐기
- [x] 카드 Markdown 렌더링의 DOMPurify 정제 확인 (D 문서 4절)
- [x] HTML/CSS 템플릿 정제와 Shadow DOM 격리 확인: 템플릿의 스크립트·외부 주소가 제거되고 카드 CSS가 앱 화면에 적용되지 않음. 닫히지 않은 따옴표·괄호·주석 규칙은 `sanitize_css_syntax` 경고와 함께 제거되며 containment 규칙은 사용자 CSS와 별도 스타일시트로 적용됨 (D 문서 4절)
- [x] CSP 헤더 적용: `default-src 'self'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `frame-src 'none'`, `object-src 'none'`, `img-src 'self' data: blob:`, `media-src 'self' blob:`, `font-src 'self'`(글꼴은 앱과 함께 배포), `connect-src 'self'`, `worker-src 'self'`, `manifest-src 'self'`, `style-src 'self' 'unsafe-inline'`. `script-src`는 `'self'`와 SvelteKit `csp` 해시 모드(`mode: 'hash'`)로 추가되는 앱·하이드레이션 인라인 스크립트 해시, `app.html` 테마 인라인 스크립트의 고정 `sha256` 해시만 허용하고 `'unsafe-inline'`·`'unsafe-eval'`은 쓰지 않는다. `style-src`의 `'unsafe-inline'`은 `app.html` 래퍼·`BrandMark`·`HtmlCssEditor`의 `style` 속성과 `CardView` Shadow DOM 안 정제된 CSS의 `<style>` 대체 경로 때문이며, 스크립트 인라인은 허용하지 않는다. `adoptedStyleSheets`로 붙인 카드 CSS가 이 정책에서 적용되는지 M1에서 확인
- [x] 보안 헤더 일관성: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`을 HTML 페이지·JSON API·`/mcp`·`/healthz`·정적 자산·서비스 워커 응답에 모두 붙인다. 서비스 워커가 네트워크 없이 직접 만드는 응답(오프라인 `503`·`504`)에는 `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`을 붙인다(캐시에서 꺼낸 응답은 저장된 서버 헤더를 그대로 쓴다). `304` 재검증 응답은 `X-Content-Type-Options`·`Referrer-Policy`를 붙이고 `Content-Security-Policy`는 일부러 붙이지 않는다(페이지 CSP의 해시를 기본 정책으로 덮어쓰지 않고 캐시된 `200`의 값을 유지) SvelteKit 페이지 응답은 `csp` 설정의 해시가 붙은 헤더를 쓰고, 그 밖의 응답과 정적 자산은 같은 기본 정책을 쓴다. 개발 서버(Vite)는 HMR 때문에 `connect-src`에 `ws:`·`wss:`만 추가하고, 빌드 산출물(`node build`)은 항상 엄격 정책이다. 위반 보고(`report-uri`)는 두지 않는다
- [x] 미디어 다운로드 응답(`/media/<sha256>`)이 같은 보안 헤더와 함께 `Content-Disposition: inline; filename="<sha256>"`을 보내고, 카드의 `<img>`·`<audio>` 표시·Range 206·오프라인 캐시가 유지됨 (D 문서 4절)
- [ ] 백업이 다른 장소에 복사됨
- [x] 컨테이너 비루트 실행: 빌드한 이미지에서 프로세스가 uid/gid 10001(`dims`)로 돌고 `/app`은 쓰기 불가, `/data`만 쓰기 가능함(아래 2026-12-19 점검 기록)
- [ ] 의존성 감사(`npm audit`) 월 1회. 운영 의존성(`npm audit --omit=dev`)과 개발 의존성을 포함한 전체 감사 모두 0건이어야 한다. `drizzle-kit` 0.31.11의 `@esbuild-kit/core-utils` → `esbuild` 0.18.20 체인은 `package.json` `overrides`로 `esbuild` 0.25.12에 고정해 GHSA-67mh-4wv8-2f99를 해소하되 `npm audit fix --force`의 `drizzle-kit` 0.18.1 다운그레이드는 쓰지 않으며, `drizzle-kit` 업그레이드로 이 체인이 사라지면 override도 제거한다

### 점검 기록 (2026-12-18, 오케스트레이션 점검 1회차)
- 방법: 정적 코드 검토(OWASP Top 10 2021 A01~A10), 임시 `DATA_DIR`·합성 데이터로 띄운 `node build` 서버 동적 검증(인증 경계, MCP 토큰 범위, CSRF/Origin, 보안 헤더, 업로드, XSS·SQL·템플릿 인젝션·CSV 수식, 입력 한도, 정보 노출), Playwright 렌더링 확인. 공개 터널·실데이터·외부 스캐너는 쓰지 않았다.
- 체크한 항목은 위 방법으로 확인한 것만이다. 점검에서 나온 문제는 모두 수정해 반영했다: CSS 불균형 괄호의 containment 우회, 임포트·미디어 한도 초과 응답(413), 요청·오류 로그, argon2id 형식 강제, 비밀값 성공 응답 `no-store`, 미디어 `Content-Disposition`, 개발 의존성 감사 경고.
- 체크하지 않은 항목은 **운영 값이라 코드·임시 서버로 확인할 수 없는 것**이다. 배포 때 직접 확인한다.
  - `ORIGIN`이 실제 공개 주소와 같은지(저장소에는 자리표시자만 있다).
  - 관리자 비밀번호 해시(`ADMIN_PASSWORD_HASH`) 실제 설정. 코드에는 기본 비밀번호가 없고, 값이 비었거나 argon2id가 아니면 로그인이 닫히는 것을 확인했다.
  - 사용하지 않는 MCP 토큰의 폐기(운영 DB 상태). 토큰이 해시로만 저장되고 폐기 즉시 `401`인 것은 확인했다.
  - 백업의 다른 장소 복사(rclone 등 실제 설정).
  - 컨테이너 비루트 실행: 1회차에는 읽어서만 확인했고, 실제 빌드·실행 확인은 아래 2026-12-19 기록에서 했다.
  - 의존성 감사 월 1회 주기: 2026-12-18 기준 `npm audit` 전체·운영 모두 0건이다. 주기 준수는 운영 절차다.
- 한계: 로그인 병렬 대량 실패의 정확한 카운트 경합, 304 재검증 헤더, 다른 브라우저(Chromium 외)의 CSS 파서 동작은 확인하지 않았다.

### 점검 기록 (2026-12-19, Docker 이미지 빌드·실행 검증)
- 방법: `Dockerfile`로 날짜 태그 이미지를 빌드하고 `docker-compose.yml`의 `app` 서비스만(포트는 로컬 루프백으로만 임시 노출) 임시 `DATA_DIR` 바인드 디렉터리와 합성 값(`ORIGIN`, 임의 비밀번호의 argon2id 해시)으로 실행했다. `cloudflared`는 띄우지 않았고 실제 `TUNNEL_TOKEN`·도메인·운영 데이터는 쓰지 않았다. 호스트는 Rancher Desktop(macOS, Linux VM)이다.
- 확인한 것:
  - 비루트 실행: `docker exec`의 `id`와 PID 1의 `/proc/1/status`가 uid/gid 10001이고, `/app`에 쓰기는 `Permission denied`, `/data`는 쓰기 가능하다.
  - `/healthz`: `200 {"ok":true}`와 보안 헤더 확인, 컨테이너 헬스체크 `healthy`.
  - 마이그레이션 전 자동 백업: 마이그레이션 0000만 적용한 기존 DB로 시작하면 `backups/pre-migrate-<ms>.db`가 만들어지고 마이그레이션이 2건으로 적용된다. 새 DB 시작에서는 만들어지지 않는다(설계대로).
  - 일간 백업: 백업 기록이 없는 첫 시작에서 `backups/srs-YYYYMMDD.db`가 생성된다(시작 시 지연 없는 1회 실행 경로). 04:30 정규 시각 실행은 기다리지 않아 확인하지 못했다.
  - 복구 연습: 앱 중지 → 복원 스크립트(락 `hostname`이 달라 옵션 없이는 거부, `--force-stale-lock`으로 `{"restored":true,"epoch_changed":true}`) → 기존 DB가 `srs.db.bak*`로 이동 → 앱 시작 후 `epoch` 변경과 `quick_check` ok, `/healthz` `200`.
  - 자동 재시작: 도커 데몬 쪽에서 앱 프로세스를 SIGKILL하면 `RestartCount` 1로 다시 올라와 `healthy`가 되고 `/healthz`가 `200`이다. `docker restart`도 정상 복귀했다.
  - 볼륨 권한: uid 10001 소유 디렉터리는 정상 동작하고, `root` 소유 비어 있지 않은 볼륨은 `unable to open database file`로 즉시 종료(exit 1)한다. 그래서 `./data`를 10001 소유로 미리 만드는 규칙이 필요하다. Rancher Desktop의 바인드 마운트는 컨테이너 안에서 소유자가 항상 10001로 보여 호스트 쪽 소유권 거부는 재현하지 못했다(named volume으로 확인).
- 확인하지 못한 것: 호스트 재부팅·도커 데몬 재시작 뒤 복구(운영 호스트에서 확인), 04:30 정규 백업 시각 실행, Linux 호스트의 바인드 마운트 소유권, `cloudflared` 연동.
- 관찰(당시): `docker stop`/`docker compose stop`은 앱이 SIGTERM을 처리하지 않아 종료 유예 뒤 SIGKILL(exit 137)로 끝나고 `app.lock`이 남는다. 복원 스크립트의 `--force-stale-lock`이 이 경우를 위한 것이다. SQLite WAL은 비정상 종료에도 안전하므로 이번에는 코드를 바꾸지 않았다. 이후 2절 "정상 종료" 규칙대로 SIGTERM/SIGINT 시 락 해제·DB 닫기·종료 코드 0 처리를 추가했다. 복원 스크립트 검증이 WAL 모드 백업 파일을 원래 경로에서 `readonly`로 열어 `backups/`에 `-shm`·`-wal` 보조 파일을 남기던 문제는 백업을 임시 디렉터리 사본으로 검사하도록 고쳤다(백업 원본·`backups/`는 건드리지 않는다).

### 점검 기록 (2026-12-18, 2회차)
- 방법: 임시 `DATA_DIR`·합성 비밀번호 해시로 직접 띄운 `node build` 서버(`127.0.0.1` 로컬 포트)에만 요청했다. 공개 터널·실데이터·외부 스캐너는 쓰지 않았다. 1회차 '한계' 항목만 다시 점검했다.
- (a) 로그인 병렬 대량 실패: 틀린 비밀번호 40건을 동시에 보내자 `401` 정확히 5건·`429` 35건이었고, 잠금 후 올바른 비밀번호도 `429`였다(로그인이 잠금 단위로 직렬화되어 카운트 경합 없음). 프로세스 메모리 잠금이라 재시작하면 풀리는 것은 설계대로다(E 문서 4절). 서버가 둘 이상이면 잠금이 공유되지 않지만 이 앱은 단일 프로세스다.
- (b) `304` 재검증: 서비스 워커 스크립트·매니페스트·아이콘·`_app/immutable` 자산의 `If-None-Match` 재검증 `304`가 `X-Content-Type-Options: nosniff`와 `Referrer-Policy: same-origin`을 유지한다. `Content-Security-Policy`는 `304`에 없으며 이는 의도된 동작이다(위 보안 헤더 일관성 항목). SvelteKit 페이지 응답은 매 요청 ETag가 달라 `304`가 나오지 않았다. 인증이 필요한 `/media/<sha256>`의 `304`는 확인하지 않았다(미확인).
- (d) 서비스 워커 스크립트·`/manifest.webmanifest`·아이콘: `200`·`206`(Range)·`HEAD`·`br` 압축 응답 모두 CSP·`nosniff`·`Referrer-Policy`가 붙는다. 문제 1건을 찾아 수정했다: 서비스 워커가 직접 만드는 오프라인 `503`·`504` 응답에는 헤더가 없었다(내용은 고정 문자열이라 위험은 낮다). `src/service-worker/offline-response.ts`로 헤더를 붙이고 단위 테스트를 추가했다. 브라우저에서 서비스 워커가 실제로 이 응답을 돌려주는지는 E2E로 확인하지 않았다(미확인).
- (c) Chromium 외 브라우저의 CSS 정제·격리: 이 환경에 Playwright firefox·webkit이 설치되어 있지 않아 **미확인**이다. 확인하려면 `npx playwright install firefox webkit` 후 `tests/e2e/css-containment.spec.ts`를 해당 브라우저 프로젝트로 실행한다. 정제 자체(`core/render/css.ts`)는 브라우저 파서에 기대지 않는 순수 TypeScript이지만, `adoptedStyleSheets`·`contain` 격리 렌더링은 브라우저별로 확인해야 한다.

### 점검 기록 (2026-12-19, 3회차 보강)
- 방법: 2회차에서 미확인으로 남긴 두 항목만 다시 점검했다. 임시 `DATA_DIR`·합성 비밀번호 해시로 직접 띄운 `node build` 서버(`127.0.0.1` 로컬 포트)에 합성 PNG를 업로드해 인증된 `GET /media/<sha256>`의 `ETag`로 `If-None-Match` 재검증을 요청했다. Chromium 외 브라우저는 사용자 승인으로 설치된 Playwright firefox·webkit 바이너리로 `tests/e2e/css-containment.spec.ts`를 실행했다(`npm run test:e2e:browsers`, 기본 `npm run test:e2e`와 분리). 공개 터널·실데이터·외부 스캐너는 쓰지 않았다.
- (1) `/media/<sha256>` 304 재검증(2회차 미확인 해소): 인증된 `200` 응답은 `ETag: "<sha256>"`·`Cache-Control: private, max-age=31536000, immutable`·`Content-Disposition: inline; filename="<sha256>"`·`X-Content-Type-Options: nosniff`·`Referrer-Policy: same-origin`·CSP를 보낸다. 같은 `ETag`로 `If-None-Match`를 보내면 `304`이고 `ETag`·`Cache-Control`·`X-Content-Type-Options: nosniff`·`Referrer-Policy: same-origin`을 유지하며 `Content-Security-Policy`는 없다(캐시된 `200`의 CSP 유지, 위 보안 헤더 일관성 규칙대로). `W/`가 붙은 약한 비교도 같은 `304`였다. 인증 없는 `If-None-Match` 요청은 `304`가 아니라 `401`이고 보안 헤더가 붙는다. Range가 함께 있는 요청은 `206`이며 `304`로 바뀌지 않는다. 이 규칙을 지키는 자동 단언을 `src/lib/server/http/security-headers.test.ts`(`handle`의 `304` 응답)와 `tests/e2e/security-hardening.spec.ts`(미디어 시나리오의 `304`·`401`)에 추가했다. 헤더가 빠진 문제는 없어 코드 변경은 없다.
- (2) Chromium 외 브라우저 CSS 정제·격리(2회차 미확인 해소): Playwright Firefox와 WebKit에서 `css-containment.spec.ts` 9개 테스트가 엔진별로 9/9(둘 합쳐 18/18, 실행당 약 35~45초) 통과했다. `position: fixed` 공격, `:host(.card-host)`·`@layer` containment 우회, 닫히지 않은 `rgb(`·`url(`·따옴표·주석 규칙, URL 정제(외부 요청 0건, 안전한 문자열은 유지) 모두 두 엔진에서 통과했고 `contain` 계산값과 평가 버튼 클릭 가능 판정도 확인했다. 정제 문제(보안 영향)는 발견되지 않아 코드·규칙 변경은 없다.
- 한계: Playwright 번들 Firefox·WebKit 엔진(데스크톱 뷰포트)만 확인했고 실제 iOS·macOS Safari 앱이나 실기 모바일 브라우저는 확인하지 않았다. `css-containment.spec.ts` 공격 목록 밖의 새 CSS 문법·엔진별 파서 차이는 별도 조사가 필요하다. 기본 `test:e2e`에는 Firefox·WebKit 프로젝트를 넣지 않아 CI 기본 E2E는 여전히 Chromium만 실행하며, `npm run test:e2e:browsers`는 firefox·webkit 바이너리 설치가 전제다.
