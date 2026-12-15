# Playwright E2E

`npm run build`로 앱을 빌드한 뒤 `npm run test:e2e`를 실행한다. 테스트는 `node build`를
루프백 주소와 실행 전용 임시 `DATA_DIR`에서 시작하고 `/healthz`로 기동을 확인한다.

Chromium의 1280×800 데스크톱과 360×800 휴대전화 뷰포트에서 SQLite 격리,
localhost의 `crypto.subtle` SHA-256 결과, 네트워크 차단 후 실제 `(local)` 화면(`/`와 `/notes`) 사이의 이동을 검증한다.
테스트는 두 화면을 온라인에서 먼저 방문한 뒤, 문서가 유지되는 상태에서 링크를 따라 왕복하는지 확인한다.

CI 실패 시 `playwright-report/`와 `test-results/`를 아티팩트로 저장한다.
사설 HTTPS에서의 `crypto.subtle` 동작은 실제 휴대전화에서 확인한다. 서비스 워커를 사용한
오프라인 새로고침은 M6에서 검증한다.
