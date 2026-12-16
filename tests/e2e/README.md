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
오프라인 새로고침은 M6에서 검증한다.
