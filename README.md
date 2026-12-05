# 수성시스템스 홈페이지

주식회사 수성시스템스 회사소개 홈페이지 — https://suseongsystems.com

정적 사이트(HTML 한 장)이며 GitHub Pages로 게시합니다. 빌드 과정이 없어서 `main` 브랜치에 올린 파일이 그대로 공개됩니다.

## 구성

| 경로 | 내용 |
| --- | --- |
| `index.html` | 홈페이지 본문 (3D 라인 애니메이션, 수행 실적 3D 뷰어, 설계 영상 재생기 포함) |
| `en/index.html` | 영문 페이지 https://suseongsystems.com/en/ — `tools/make_en.py`가 `index.html`에서 만듭니다 |
| `tools/make_en.py` | 한국어 문장을 영어로 바꿔 `en/index.html`을 만드는 스크립트 (번역표 포함) |
| `vid/` | 설계 영상(MP4, 1280×720, 소리 없음)과 포스터·목록 썸네일(WebP) |
| `img/` | 제작·셋업 현장 사진(WebP). `shop-NN.webp`(크게 보기용, 가로 1400px)과 `shop-NN-s.webp`(목록용, 가로 700px) |
| `fonts/` | Pretendard 서브셋 (SIL OFL, 회사 디자인 시스템) |
| `js/three.min.js` | three.js r128 (MIT) |
| `og-image.png` | 카카오톡·네이버 링크 공유 이미지 (1200×630) |
| `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` | 사이트 아이콘 |
| `logo.png` | 검색엔진 구조화 데이터용 로고 |
| `robots.txt`, `sitemap.xml` | 검색엔진 등록용 |
| `CNAME` | 사용자 도메인 `suseongsystems.com` |
| `404.html` | 없는 주소로 들어왔을 때 보여 주는 페이지 |
| `quote/` | 견적 작성 프로그램 https://suseongsystems.com/quote/ (아래 '견적 프로그램') |
| `quote/js/vendor/` | 고정 버전 라이브러리: Preact 10.29.8 (MIT), htm 3.1.1 (Apache-2.0), fflate 0.8.3 (MIT). 출처·바꾼 점·sha256은 그 폴더의 `README.md` |
| `tools/quote/` | 견적 프로그램의 시험·확인 도구 (단위 시험, 브라우저 시험, 엑셀 재계산 확인). 프로그램 동작에는 쓰이지 않습니다 |
| `package.json` | 견적 프로그램 단위 시험 실행용 (`npm test`). 설치할 패키지는 없습니다 |
| `admin/` | 관리자 바로가기 https://suseongsystems.com/admin/ (아래 '관리자 바로가기') |

## 설계 영상

예시 모델로 만든 설비 컨셉 영상입니다. 고객 프로젝트의 설비와 사양은 싣지 않습니다.

- 영상 하나에 파일 세 개: `vid/<이름>.mp4`(영상), `vid/<이름>-poster.webp`(재생 전 타이틀 화면), `vid/<이름>.webp`(목록 썸네일)
- 지금 있는 영상: `line`(배터리 팩 커버 체결 라인), `belt`(벨트 컨베이어 구동부·테이크업), `spot`(로터리 인덱스 스폿 용접기), `retro`(가동 라인 반전 공정 추가), `asrs`(미니로드 자동창고 입·출고), `loop`(차량 부품 순환 조립 라인)
- 영상을 더하거나 바꾸면 `index.html`의 영상 목록(`.vf-item`)과 자막 데이터(`#vf-caps`)도 함께 고칩니다. 길이·장면 시각·자막이 영상과 맞아야 합니다.

## 현장 사진

`#shopfloor` 구역에 싣는 실제 설비 사진입니다. 3D 예시와 달리 실물이므로 올리기 전에 아래를 확인합니다.

- 고객사명·제품·설치 장소가 보이지 않게 합니다. 화면에 비친 사람, 게시물, 다른 회사 상자 라벨은 흐리게 하거나 잘라 냅니다.
- 사진 파일의 위치 정보(EXIF GPS)를 지운 뒤 올립니다.
- 사진을 더하거나 바꾸면 `index.html`의 `.shots` 목록(파일 이름, 설명 `data-cap`, `alt`)도 함께 고칩니다.

## 영문 페이지 (en/)

해외 고객용 페이지입니다. 디자인·사진·영상·3D는 한국어 페이지와 같은 파일을 쓰고, 글만 영어로 바꿉니다.

- 한국어 페이지(`index.html`)를 고친 뒤 `python3 tools/make_en.py`를 실행하면 `en/index.html`이 다시 만들어집니다. 바뀐 한국어 문장이 번역표에 없으면 스크립트가 `NOT FOUND`로 멈추니, 번역표에 그 문장을 더하고 다시 실행합니다.
- 영문 페이지에만 있는 것: 영문 워드마크 로고(`#ss-logo-en`), '주요 고객사' 자리의 진출 지역(Where we work), 문의 자료 목록의 'Plant location', 구글 지도 링크
- 두 페이지는 `hreflang`으로 서로 연결되어 있고, 머리말 메뉴의 `EN` / `KO`로 오갑니다.

## 견적 프로그램 (quote/)

직원이 견적서(견적갑·내역서)를 작성하고, 점검을 거쳐 확정자가 확정(R0)·개정(R1, R2 …)하고, 고객 제출용 엑셀·PDF와 내부용 원가계산서를 만드는 프로그램입니다. 브라우저 안에서만 동작하는 정적 페이지이며 빌드 과정이 없습니다.

- PC(크롬·엣지)에서 회사 공유 폴더를 '작업 폴더'로 연결해 씁니다. 휴대폰은 견적 파일을 열어 보기와 간단한 수정만 합니다.
- 견적 자료는 이 저장소에 넣지 않습니다. 견적 파일(`견적작업/*.json`), `설정.json`(요율·M/D 단가·기본 문구·확정자), `품목단가표.xlsx`는 작업 폴더에, 직인 그림과 작성 중 임시 저장본은 그 PC의 브라우저에만 저장됩니다.
- 페이지는 다른 주소로 아무것도 보내지 않습니다. 보안 정책(`default-src 'none'`, 스크립트·스타일은 같은 사이트 파일만)으로 막혀 있고 외부 CDN·글꼴·분석 도구를 쓰지 않습니다. 검색엔진 등록 제외(`noindex`)이며 홈페이지 메뉴·`sitemap.xml`·`robots.txt`에도 넣지 않습니다.
- 시험 자료의 거래처·품목·단가·요율은 전부 가상입니다.
- 시험
  - 단위 시험: `npm test` (Node.js 22 이상)
  - 브라우저 시험: `node tools/quote/e2e/<이름>.cjs` (Playwright와 Chromium 필요. `flow.cjs`가 처음 설정부터 확정·개정·가져오기·휴대폰까지 한 번에 확인합니다)
  - 엑셀 재계산 확인: `python3 -I tools/quote/scripts/recalc_check.py <파일.xlsx>` (LibreOffice와 openpyxl 필요)
  - 자세한 것은 `tools/quote/README.md`
- 라이브러리는 npm 패키지의 배포 파일을 복사해 고정했습니다(`quote/js/vendor/README.md`).
- `main` 브랜치에 합쳐야 https://suseongsystems.com/quote/ 에 게시됩니다.

## 관리자 바로가기 (admin/)

내부 자료로 가는 링크만 모아 둔 페이지입니다. 자료 자체는 넣지 않습니다.

- 링크: 외주 설계자 관리표, 견적용 구매단가 DB(둘 다 Claude 시트, 소유자만 열람), 견적 작성 프로그램(`/quote/`)
- 이 저장소와 GitHub Pages는 공개라서, 이 페이지나 저장소에 명단·연락처·단가 같은 자료를 직접 넣으면 누구나 볼 수 있습니다. 링크만 둡니다.
- 시트의 공유 범위를 '링크가 있는 모든 사용자'로 바꾸지 않습니다. 바꾸면 이 페이지의 링크로 누구나 열 수 있습니다.
- 검색엔진 등록 제외(`noindex, nofollow`)이며 홈페이지 메뉴·`sitemap.xml`·`robots.txt`에 넣지 않습니다. 보안 정책은 같은 사이트의 스타일·글꼴·그림만 허용합니다(스크립트 없음).

## 도메인 연결 (가비아 DNS)

- `@` A 레코드 4개: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
- `www` CNAME: `manjinchoi.github.io.`
- 회사 메일(하이웍스)용 MX·TXT 레코드는 건드리지 않습니다.
- GitHub Pages 설정에서 **Enforce HTTPS**를 켜 두었습니다. `http://`와 `www.` 주소는 모두 `https://suseongsystems.com/`으로 넘어갑니다.

## 검색엔진 등록

- `index.html`의 `<head>` 안에 네이버 서치어드바이저 소유확인 태그(`<meta name="naver-site-verification" …>`)가 들어 있습니다. 지우면 소유확인이 풀리므로, `index.html`을 새로 만들 때도 이 줄은 그대로 둡니다.
- 사이트맵: https://suseongsystems.com/sitemap.xml — 한국어·영문 두 주소가 들어 있습니다. 내용을 크게 바꾸면 `lastmod` 날짜도 고칩니다.
- 해외 검색용으로 구글 서치콘솔과 빙 웹마스터도구에도 사이트맵을 제출합니다. 구글 서치콘솔 소유확인 태그(`<meta name="google-site-verification" …>`)도 `index.html`의 `<head>`에 있으니 지우지 않습니다. 영문 페이지에는 네이버·구글 소유확인 태그를 넣지 않습니다(`tools/make_en.py`가 빼 줍니다).
