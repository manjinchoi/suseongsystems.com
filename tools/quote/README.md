# 견적 프로그램 개발 도구

`/quote/` 견적 작성 프로그램의 시험·확인 도구입니다. 이 폴더는 프로그램 동작에 쓰이지 않습니다.

| 경로 | 내용 |
| --- | --- |
| `serve.cjs` | 저장소 루트를 그대로 보여 주는 로컬 서버. `node tools/quote/serve.cjs` → http://localhost:4173/quote/ |
| `tests/` | 계산·엑셀 생성·가져오기 단위 시험 (`npm test`) |
| `e2e/` | 브라우저 자동 시험 (Playwright). `node tools/quote/e2e/<이름>.cjs` — 실패하면 종료 코드 1 |
| `fixtures/` | 가상 데이터로 만든 표준 양식·코워크 양식 엑셀 (가져오기 시험용). `make_fixtures.py`로 다시 만듭니다 |
| `scripts/` | 만든 엑셀을 LibreOffice로 다시 계산해 보는 확인 스크립트 |
| `out/` | 시험이 남기는 화면 그림·파일 (저장소에 올리지 않음) |

시험 자료의 거래처·품목·단가·요율은 전부 가상입니다. 실제 견적 자료는 이 저장소에 넣지 않습니다.
