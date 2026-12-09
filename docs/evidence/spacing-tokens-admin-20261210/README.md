# 간격·radius 토큰 무변화 치환 — 리뷰어·어드민과 공용 잔여 (2026-12-10)

네 번째이자 마지막 무변화 치환 영역이다. 앞 영역은 #753 헤더·홈·지도, #754 장소, #755 코스·회원이었다. 이 PR로 값이 같은 토큰이 있는 간격·radius px 리터럴이 모든 화면에서 없어진다.

## 범위

- 대상 파일: `app/app.css`, `app/styles/admin-reviewers.css`, `app/styles/reviewer-moderation.css`
- 대상 선택자:
  - 리뷰어: `.reviewer-*`, `.flavor-form`
  - 어드민: `.admin-*`, `.ops-*`, `.operation-*`, `.place-ops*`, `.place-review*`, `.place-location-*`, `.same-name-*`, `.naver-*`, `.candidate-*`, `.liveness-*`, `.audit-*`, `.inspector-*`, `.integrity-*`, `.sync-*`, `.merge-*`, `.coordinate-*`
  - 앞 영역 정규식에 걸리지 않았던 공용 선택자 16개 선언
    - 지도 카테고리: `.view-tabs`, `.search-form`
    - 장소 배지: `.place-verified-badge`
    - 약관·개인정보: `.legal-notice`, `.legal h2`
    - 정의 목록: `dl div`
    - 그 외: `.section-heading`, `.rail-head` 등
- 바꾼 선언: 선언 안의 px 값이 모두 토큰과 같은 값일 때만 바꿨다. 176개 선언, px 185개다. `clamp(24px,4vw,48px)`처럼 함수 안의 px도 같은 규칙으로 바꿨다.
- 린트: 영역별 정규식 3개를 전체 선택자 하나로 합쳤다. 이제 어느 선택자에서든 토큰과 값이 같은 px 리터럴이 들어오면 실패한다.

## 무변화 증명

1. **문자열 증명**: 세 파일 모두 토큰을 값으로 되돌리면 원본과 바이트 단위로 같다.
2. **토큰 전제 고정**: `css-spacing-literal-lint.test.ts`가 토큰 단일 정의를 검사한다.
3. **로컬 렌더링 비교**: 원본과 치환본 세 파일을 같은 조건으로 캡처해 비교했다.
   - 서버: e2e와 같은 격리 로컬 D1(`.wrangler/e2e-state`, 시드 3종)에 QA 세션 쿠키(`retaste_session=qa-admin-session`)로 접속했다.
   - 대상: e2e가 방문하는 어드민·리뷰어 URL을 포함한 41개 URL × 데스크톱·모바일 = 82개 캡처
   - 원본 서빙 확인: `var(--space-` 수가 원본 330~362개, 치환본 484~509개
4. **비교 결과**:
   - 간격·radius 14속성 계산값 차이는 82개 캡처 모두 0건이었다.
   - 위치·너비만 다른 요소가 11개 캡처에서 45건 있었다(`TIME`, `SMALL`, 링크 등).
   - 같은 치환본 CSS로 다시 찍어도 같은 캡처에서 같은 수의 차이가 났다. 그러므로 원인은 CSS가 아니라 "n분 전" 같은 시각 텍스트가 캡처마다 바뀌는 것이다. 상세는 `local-compare.txt`에 있다.

## 렌더 커버리지

바꾼 규칙 148개 중 51개가 로컬 화면에 걸렸다. 라이브는 로그인 없이 보이는 공용 규칙 5개의 배포 전 값을 기록했다(어드민은 라이브 로그인 불가).

나머지 97개는 문자열 증명만 적용된다.

| 묶음 | 수 | 이유 |
| --- | ---: | --- |
| TSX에서 쓰지 않는 클래스 | 28 | `category-entry`, `current-location-dot`, `taste-graph`, `reviewer-rating-list`, `flavor-form`, `admin-head`, `candidate-*`, `sync-*`, `review-form`, `review-filters`, `coordinate-inputs`, `rail-head`, `inspector-form`, `naver-selection-toolbar`, `same-name-groups`, `naver-place-list`, `naver-usage-strip` (B10 정리 대상) |
| 상태·데이터가 있어야 보이는 규칙 | 69 | 리뷰어 평가 단계·사진·골든, 검수 카드·중복 병합, 장소 위치 후보, 어드민 처리 결과 알림 등 |

## 화면

치환본 캡처이고, 상단만 잘라 실었다. 화면의 데이터는 로컬 QA 시드다.

- `admin-place-operations-desktop.png`, `admin-place-operations-mobile.png`: 장소 검수
- `reviewer-apply-desktop.png`, `reviewer-apply-mobile.png`: 리뷰어 신청
