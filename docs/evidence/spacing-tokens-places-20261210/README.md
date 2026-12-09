# 간격·radius 토큰 무변화 치환 — 장소 목록·상세 (2026-12-10)

헤더·홈·지도 영역(#753, `../spacing-tokens-home-20261209/`)에 이은 두 번째 영역이다. 규칙과 증명 방법은 같다.

## 범위

- 대상 선택자: `/places`와 `/places/:slug`가 렌더하는 클래스 계열
  - 목록: `.discovery-*`, `.place-card|grid|copy|image|reason`
  - 상세: `.place-information|sources|relay-index|public-reviewers`, `.rating-badge|breakdown`, `.public-rating-*`, `.flavor-print`, `.vote-*`, `.reaction-*`, `.negative-reason-*`, `.review-photo-gallery`, `.detail-*`, `.directions`, `.back-link`, `.error-page`
- 바꾼 선언: 선언 안의 px 값이 모두 토큰과 같은 값일 때만 바꿨다. 32개 선언, px 35개다.
  - 간격 31개: 4·8·12·16·20·24·32·48·64·96px → `var(--space-*)`
  - 모서리 4개: `999px` → `var(--radius-pill)`
- 함께 바뀐 선택자 목록: `.rating-breakdown,.flavor-print,.taste-graph` 묶음은 `.taste-graph`도 같이 바뀐다. `.taste-graph`는 TSX에서 쓰지 않는 클래스다. 값이 같으므로 화면 영향은 없다.
- 리뷰어 화면의 `.flavor-form`은 이번 영역에서 뺐다. 리뷰어·어드민 영역에서 다룬다.

## 무변화 증명

1. **문자열 증명**: 치환본의 토큰을 값으로 되돌리면 원본 `app/app.css`와 바이트 단위로 같다.
2. **토큰 전제 고정**: `css-spacing-literal-lint.test.ts`가 토큰 단일 정의를 검사하고, 이주 영역의 재발을 막는다.
3. **로컬 렌더링 비교**: 같은 dev 서버(local D1 seed)에서 `app/app.css`만 원본과 치환본으로 바꿔 캡처했다.
   - 원본이 실제로 서빙됐는지 확인했다. 스타일시트의 `var(--space-` 수가 원본 241개, 치환본 272개였다. 차이 31개는 간격 치환 31개와 같다.
   - 9개 상태 × 데스크톱 1440·모바일 390 = 18개 캡처 모두 계산 스타일과 픽셀 차이가 0이었다. 상세는 `local-compare.txt`에 있다.

| 상태 | 경로·조작 |
| --- | --- |
| 목록 | `/places`, 칩 선택, 검색 `?q=라멘`, 카드 선택(모바일 상세 시트) |
| 상세 | `/places/sample-chonnam-ramen`·`sample-yangnim-gukbap`·`sample-sangmu-bakery`·`sample-suwan-donkatsu` |
| 없는 장소 | `/places/no-such-place-xyz` (404) |

## 렌더 커버리지

바꾼 규칙 26개 중 19개가 로컬과 배포 전 라이브 양쪽 화면에 걸렸다. 라이브 기준값은 배포 뒤 비교에 쓴다.

나머지 7개는 문자열 증명만 적용된다.

| 규칙 | 이유 |
| --- | --- |
| `.negative-reason-form`, `.negative-reason-option` | 로그인 회원이 낮은 평가를 줄 때만 보인다 |
| `.rating-badge-hidden` | 비공개 평가 배지가 있는 장소에서만 보인다 |
| `.review-photo-gallery`, `.review-photo-gallery>div:last-child` | 리뷰 사진이 있는 장소에서만 보인다 |
| `.discovery-section[data-kind="golden"] .discovery-rail`, `… .place-card:nth-child(even)` | 골든 섹션 레일·카드 조합. 라이브 목록에 골든 섹션은 있으나 이 선택자에 걸리는 요소는 없었다 |

## 화면

치환본 캡처이며, 원본과 픽셀이 같다. 목록 화면은 상단만 잘라 실었다.

- `places-desktop.png`, `places-mobile.png`: 장소 목록
- `detail-ramen-desktop.png`, `detail-ramen-mobile.png`: 장소 상세
