# 간격·radius 토큰 무변화 치환 — 코스 추천·회원 (2026-12-10)

세 번째 영역이다. 앞 영역은 헤더·홈·지도(#753)와 장소 목록·상세(#754)다. 규칙과 증명 방법은 같다.

## 범위

- 대상 선택자: `.course-*`(`/courses`), `.member-*`(`/me`). 어드민 회원 화면은 `member-` id만 쓰고 이 클래스는 쓰지 않는다.
- 바꾼 선언: 선언 안의 px 값이 모두 토큰과 같은 값일 때만 바꿨다. 78개 선언, px 82개다.
  - 간격 58개 → `var(--space-*)`
  - 모서리 `999px` 24개 → `var(--radius-pill)`
- `!important`가 붙은 선언 2개(`.course-filter-group`, `.course-meal-group`)도 값만 바꾸고 `!important`는 유지했다.

## 무변화 증명

1. **문자열 증명**: 치환본의 토큰을 값으로 되돌리면 원본 `app/app.css`와 바이트 단위로 같다.
2. **토큰 전제 고정**: `css-spacing-literal-lint.test.ts`가 토큰 단일 정의를 검사하고, 이주 영역의 재발을 막는다.
3. **로컬 렌더링 비교**: 원본과 치환본을 같은 조건으로 캡처해 비교했다.
   - 서버: e2e 설정과 같은 격리 로컬 D1(`wrangler.e2e.jsonc`, `.wrangler/e2e-state`)에 프로젝트 시드 3종을 넣고 dev 서버를 띄웠다.
   - 회원 화면: 시드의 QA 세션 쿠키(`retaste_session=qa-admin-session`)로 열었다.
   - 저장한 장소 행을 렌더하려고, 격리 로컬 DB에서 QA 계정으로 샘플 장소 2곳을 저장했다.
   - 원본이 실제로 서빙됐는지 확인했다. 스타일시트의 `var(--space-` 수가 원본 272개, 치환본 330개였다. 차이 58개는 간격 치환 58개와 같다.
   - 8개 상태 × 데스크톱 1440·모바일 390 = 16개 캡처 모두 계산 스타일과 픽셀 차이가 0이었다. 상세는 `local-compare.txt`에 있다.

| 상태 | 경로·조작 |
| --- | --- |
| 코스 | `/courses`, 필터 열기, 결과 없음(`time=lunch`), 결과(`time=dinner&second=dessert`), 따로 주차(`parkingMode=separate`), 로그인 상태 결과 |
| 회원 | `/me`(QA 세션, 저장 2곳), `/me` 비로그인 |

## 렌더 커버리지

바꾼 규칙 65개 중 44개가 로컬 화면에 걸렸다. 배포 전 라이브에서는 코스 규칙 22개의 계산값을 기록했다. `/me`는 로그인이 필요해 라이브 비교에서 뺐다.

나머지 21개는 문자열 증명만 적용된다.

| 규칙 | 이유 |
| --- | --- |
| 미사용 CSS 12개: `.member-signals`, `.member-section-heading`(+`>span`), `.member-signal-list li`, `.member-taste-meters`(+`>div`), `.member-account-card`(+`>header`), `.member-connection-row`(+`>div`, `span`), `.member-connection-action` | TSX에서 쓰지 않는 클래스다. 백로그 B10과 같은 정리 대상이고, 이번 PR에서는 지우지 않는다 |
| `.course-parking-options` 계열 4개 | 주차장 후보가 있는 코스에서만 보인다 |
| `.course-filter-form select` | 현재 필터 폼에 `select`가 렌더되지 않는다 |
| `.member-learning-badge`, `.member-learning a`, `.member-learning--compact`, `.member-rating-state` | 취향 학습 단계나 평가 기록이 있을 때만 보인다 |

## 화면

치환본 캡처이며, 원본과 픽셀이 같다. 회원 화면은 로컬 QA 시드 계정이다.

- `courses-result-desktop.png`, `courses-result-mobile.png`: 코스 추천 결과
- `me-desktop.png`, `me-mobile.png`: 회원 화면(저장 2곳)
