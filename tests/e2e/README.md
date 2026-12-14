# E2E (Playwright)

M0 `(local)` 시험은 `/m0`·`/m0/next`(`src/routes/(local)`)와 `/healthz`만 다룬다.
`npm run test:e2e`로 실행하며 `playwright.config.ts`가 `node build`를 띄운다.

- 서버 env: `PORT=4173`, `HOST=127.0.0.1`, `ORIGIN=http://127.0.0.1:4173`,
  `DATA_DIR=<실행마다 새로 만든 OS 임시 디렉터리>`. 운영 `/data`는 열지 않는다.
- `reuseExistingServer: false`라 이미 떠 있는 서버에 붙지 않는다.
- 시작 대기는 `/healthz` 응답으로 판정한다.
- 두 뷰포트: `desktop-chromium` 1280×800, `phone-chromium` 360×800.
- `/m0`의 `crypto.subtle` 결과를 `dims-m0`의 SHA-256 기대값과 비교한다.
- 두 경로를 온라인에서 미리 방문한 뒤 네트워크를 끊고, 링크로 왕복하며 문서 재로드가 없는지
  `window` 표식으로 확인한다.
- 서비스 워커 오프라인 새로고침(M6)과 폰 실기 사설 HTTPS는 이 시험이 대체하지 않는다.
- 실패 시 `playwright-report/`, `test-results/`를 CI 아티팩트로 올린다. `.gitignore` 등록은
  저장소 소유자 몫이다.

필요한 스크립트: `lint`, `format:check`, `check`, `test`, `build`, `test:e2e`
(`check`·`test`·`build`는 현재 백엔드 `package.json`에 있음).
