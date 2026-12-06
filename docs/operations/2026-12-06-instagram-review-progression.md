# 2026-12-06 Instagram 반입 후속 검수 진행

담당 Jay/Devin. Issue #599. 이 문서는 2026-12-05에 등록한 Instagram 반입 검수 항목의 **비공개 단계 진행** 범위를 고정한다. 공개는 이 문서의 범위가 아니다.

## 선행 운영 상태

- PR #598의 고정 해시로 배치 16개 4,807행을 staging하고 LINK 590건·CREATE 668건을 등록했다.
- production migration 장부에서 누락됐던 0053–0056, 0059–0060은 실제 스키마 부재를 확인한 뒤 2026-12-06T01:43:45Z 이후 wrangler backup이 capture되는 `d1 migrations apply --remote`로 적용했다. 적용 후 홈과 `/places`는 200을 유지했다.
- RSI scheduled audit는 최근 실행마다 `/`, `/places`, `/login`, `/admin`, `/robots.txt`, `/privacy` 6경로 통과를 기록했다.

## 승인하는 검수 진행

이 PR 병합은 아래 범위의 production D1 쓰기를 승인한다.

1. 대상은 PR #598로 등록된 intake 연결 work item뿐이다. 다른 public-data backlog는 대상이 아니다.
2. 실행 actor는 기존 자동 검수 감사 actor `auto-pipeline`이다.
3. `advancePlaceReviewWorkItems`와 같은 gate/CAS/audit를 사용해 `SOURCE_REVIEW`와 `NAVER_VERIFICATION`의 ACTIVE 항목만 평가한다.
4. 최대 평가 범위는 SOURCE_REVIEW 1,096건, NAVER_VERIFICATION 78건이다. confident chain이 허용하는 경우에만 CATEGORY_CONFIRMATION·DUPLICATE_REVIEW·FINAL_APPROVAL까지 비공개로 진행한다.
5. 외부 NAVER API 호출은 0건이다. CREATE draft의 NAVER 확인은 이 실행에 포함하지 않는다.
6. `publishReviewedPlaces` 호출, `PUBLISHED` 변경, 사진/R2/외부 API 작업은 0건이다.
7. 중복·카테고리·로컬 식당·제외 정책 gate를 통과하지 못한 항목은 원래 단계에 두고 사유를 집계한다.

## 검증과 rollback

- 실행 전 batch id와 work item id가 PR #598 범위인지 다시 확인한다.
- 실행 후 mode·stage·status 교차 집계, audit row, 공개 상태를 읽는다. 신규 `PUBLISHED`는 0이어야 한다.
- rollback은 공개 변경이 없으므로 추가 공개 중단이 기본이다. 잘못 진행된 항목은 새 승인 아래 HOLD 또는 이전 stage 복구 계획으로 처리한다. 감사 로그는 삭제하지 않는다.
- 남은 CREATE NAVER 확인은 건수·비용·API 한도를 고정한 별도 PR에서만 진행한다.
