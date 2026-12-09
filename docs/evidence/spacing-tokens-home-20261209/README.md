# 간격·radius 토큰 무변화 치환 — 헤더·홈·지도·시트 (2026-12-09)

## 범위

- 대상 선택자: `.site-*`, `.app-toast`, `.home-*`, `.map-*`, `.place-detail-sheet*`, `.skip-*`. 이들은 `/`(큐레이션·탐색 지도)와 `/maps/:category` 화면을 이룬다.
- 바꾼 선언: 선언 안의 px 값이 모두 토큰과 같은 값일 때만 바꿨다. 42개 선언, px 47개다.
  - 간격: 4·8·12·16·20·24px → `var(--space-1|2|3|4|5|6)`
  - 모서리: `999px` → `var(--radius-pill)`
- 남긴 선언:
  - 스케일 밖 값이 하나라도 섞인 선언(`padding:14px 16px` 등)과 음수 값은 다음 단계인 "스냅"(화면 변화 있음)에서 다룬다.
  - 12·20·28px radius는 `--radius-control/card/feature`와 값은 같다. 하지만 이 영역의 해당 요소는 시트와 지도 마커여서 역할이 맞지 않아 그대로 두었다.

## 무변화 증명

1. **문자열 증명**: 바꾼 `app/app.css`에서 `var(--space-N)`·`var(--radius-pill)`을 토큰 값으로 되돌리면 원본과 바이트 단위로 같다.
2. **토큰 전제 고정**: `tests/unit/css-spacing-literal-lint.test.ts`는 두 가지를 검사한다.
   - `--space-*`·`--radius-*`가 `design-system.css`의 `:root`에서 한 번만, 위 값으로 정의돼 있다.
   - 다른 범위에서 재정의되지 않는다. 그래서 치환한 토큰은 어디서나 원래 px로 풀린다.
3. **로컬 렌더링 비교**: 같은 dev 서버(`pnpm dev`, local D1 seed)에서 `app/app.css`만 원본과 치환본으로 바꿔 Playwright Chromium으로 캡처했다.
   - 캡처 조건: 애니메이션은 끄고, `reducedMotion: reduce`로 고정했다.
   - 원본이 실제로 서빙됐는지 확인했다. 문서 스타일시트의 `var(--space-` 수가 원본 202개, 치환본 241개였다. 차이 39개는 간격 치환 39개와 같다.
   - 비교 결과: 화면 12개 상태 × 데스크톱 1440·모바일 390 = 24개 캡처 모두 계산 스타일과 픽셀 차이가 0이었다. 계산 스타일은 모든 요소의 padding·margin·gap·radius 14개 속성과 위치·크기다. 상세는 `local-compare.txt`에 있다.

| 상태 | 경로·조작 |
| --- | --- |
| 큐레이션 | `/`, 카드 선택, 카드 선택 후 상세 |
| 탐색 지도 | `/?view=browse`, 목록 탭, 장소 선택(`.map-place-sheet`), 상세 시트(`.place-detail-sheet`, 모바일) |
| 카테고리 지도 | `/maps/ramen-detail`(목록·선택 포함) |
| 장소 상세 | `/places/sample-chonnam-ramen` |

## 렌더 커버리지

바꾼 규칙 31개 중 로컬에서 실제 요소에 걸린 규칙은 22개다. 로컬에서는 지도 SDK가 뜨지 않아 지도 마커가 렌더되지 않는다. 그래서 배포 전 라이브에서 `.map-region-marker` 등 20개 규칙의 계산값을 따로 기록했다. 배포 뒤 같은 값인지 비교하고, 결과는 PR 코멘트에 남긴다.

로컬과 라이브 어디에서도 렌더되지 않은 7개는 문자열 증명만 적용된다.

| 규칙 | 이유 |
| --- | --- |
| `.map-detail-score`, `.map-detail-actions`, `.map-detail-actions a` | 소스에서 쓰는 곳이 없다(미사용 CSS, 이번 PR에서는 지우지 않음) |
| `.map-category-children` | 하위 카테고리가 있는 분류에서만 보인다 |
| `.place-detail-sheet__body section`, `.place-detail-sheet__flavor` | Flavor Print 공개 데이터가 있을 때만 보인다 |
| `.map-canvas--qa` | QA 모드 전용 |

## 화면

치환본 캡처이며, 원본과 픽셀이 같다.

- `home-desktop.png`, `home-mobile.png`: 큐레이션 홈
- `browse-pick-desktop.png`: 탐색 지도에서 장소 선택
- `browse-pick-more-mobile.png`: 모바일 상세 시트
