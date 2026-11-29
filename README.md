# 수성시스템스 홈페이지

주식회사 수성시스템스 회사소개 홈페이지 — https://suseongsystems.com

정적 사이트(HTML 한 장)이며 GitHub Pages로 게시합니다. 빌드 과정이 없어서 `main` 브랜치에 올린 파일이 그대로 공개됩니다.

## 구성

| 경로 | 내용 |
| --- | --- |
| `index.html` | 홈페이지 본문 (3D 라인 애니메이션, 수행 실적 3D 뷰어, 설계 영상 재생기 포함) |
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

## 도메인 연결 (가비아 DNS)

- `@` A 레코드 4개: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
- `www` CNAME: `manjinchoi.github.io.`
- 회사 메일(하이웍스)용 MX·TXT 레코드는 건드리지 않습니다.
- GitHub Pages 설정에서 **Enforce HTTPS**를 켜 두었습니다. `http://`와 `www.` 주소는 모두 `https://suseongsystems.com/`으로 넘어갑니다.

## 검색엔진 등록

- `index.html`의 `<head>` 안에 네이버 서치어드바이저 소유확인 태그(`<meta name="naver-site-verification" …>`)가 들어 있습니다. 지우면 소유확인이 풀리므로, `index.html`을 새로 만들 때도 이 줄은 그대로 둡니다.
- 사이트맵: https://suseongsystems.com/sitemap.xml — 내용을 크게 바꾸면 `lastmod` 날짜도 고칩니다.
