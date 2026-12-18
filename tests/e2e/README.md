# Playwright E2E

`npm run build`로 앱을 빌드한 뒤 `npm run test:e2e`를 실행한다. 테스트는 `node build`를
루프백 주소와 실행 전용 임시 `DATA_DIR`에서 시작하고 `/healthz`로 기동을 확인한다.

Chromium의 1280×800 데스크톱과 360×800 세로 폰 뷰포트에서 전체 시나리오를 실행한다.
가로 폰 844×390(`phone-landscape-chromium`)과 태블릿 폭 768px(`tablet-chromium`)은
`responsive-landscape.spec.ts`·`responsive-tablet.spec.ts`의 최소 레이아웃 시나리오만
실행한다(홈·학습·노트 목록의 가로 넘침과 노트 상세 패널 전환). 새 프로젝트는
`testMatch`로 범위를 좁히고 기존 프로젝트는 `testIgnore`로 그 spec을 제외한다.

테스트는 조건 기반 대기(`expect`·`expect.poll`·응답·로컬 사본/서버 상태 폴링)를
사용한다. 고정 대기가 꼭 필요한 부정 단언은 이유를 주석으로 남긴다. 설정을 바꾸는
spec은 `resetServerSettings()`로 앞뒤에서 서버 설정을 초기화한다.

서버는 SQLite 격리, localhost의 `crypto.subtle` SHA-256 결과, 네트워크 차단 후 실제
`(local)` 화면(`/`와 `/notes`) 사이의 이동을 검증한다. 테스트는 두 화면을 온라인에서
먼저 방문한 뒤, 문서가 유지되는 상태에서 링크를 따라 왕복하는지 확인한다.

CI 실패 시 `playwright-report/`와 `test-results/`를 아티팩트로 저장한다.
사설 HTTPS에서의 `crypto.subtle` 동작은 실제 휴대전화에서 확인한다. 서비스 워커를 사용한
오프라인 새로고침은 `m6-pwa.spec.ts`에서 검증한다.

## 서비스 워커 두 빌드 업데이트 E2E (`npm run test:e2e:sw`)

기본 `npm run test:e2e`와 분리된 `playwright.sw.config.ts`로 `sw-update.spec.ts`만 실행한다.
`npm run test:e2e:sw`는 미리 빌드된 산출물에 의존하지 않고, `DIMS_BUILD_VERSION` 환경변수로
버전 이름을 고정한 빌드 두 개(버전 A·B)를 만들어 각각 임시 디렉터리에 복사한다. 그 뒤 실행 전용
임시 `DATA_DIR`와 별도 주소(기본 `http://127.0.0.1:4202`, `E2E_PORT`로 변경)에서 `node` 서버를
A 빌드로 띄우고, 테스트 중간에 같은 주소의 서버를 B 빌드로 교체한다. 끝나면 서버 프로세스와
임시 빌드·`DATA_DIR`를 정리한다.

검증 내용: A 설치·프리캐시, 오프라인에서 캐시한 `(local)` 셸 진입, B 서버 전환 뒤
`registration.update()`로 B 감지, `waiting` 상태와 C2 배너, [새로고침] 클릭 전까지 controller가
A 그대로이고 자동 `skipWaiting`이 없음, 클릭 뒤 `SKIP_WAITING`→`controllerchange`→새 버전 활성,
옛 `dims-shell-<A>` 캐시 삭제와 `dims-shell-<B>` 존재, 미전송 아웃박스와 IndexedDB 로컬 사본
보존. 기본 `playwright.config.ts` 프로젝트는 이 spec을 `testIgnore`로 제외한다. 루트
`npm run build`는 기본 타임스탬프 버전을 그대로 쓰고, `DIMS_BUILD_VERSION`이 없으면 동작이 바뀌지
않는다.

## Chromium 외 브라우저 CSS 정제·격리 E2E (`npm run test:e2e:browsers`)

기본 `npm run test:e2e`와 분리된 `playwright.browsers.config.ts`로
`tests/e2e/css-containment.spec.ts`만 Playwright Firefox·WebKit에서 실행한다. 기본 실행 시간을
늘리지 않기 위한 선택 스크립트이며, firefox·webkit 바이너리는 미리 설치해야 한다
(`npx playwright install firefox webkit`). `npm run build` 뒤 실행 전용 임시 `DATA_DIR`와 별도
주소(기본 `http://127.0.0.1:4203`, `E2E_PORT`로 변경)에서 `node build` 서버를 띄운다.
