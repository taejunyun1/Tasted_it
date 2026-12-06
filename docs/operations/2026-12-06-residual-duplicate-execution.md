# 2026-12-06 residual duplicate 검수 실행 계획

상태: GO

이 문서는 CREATE exact-evidence 검수에서 `DUPLICATE_REVIEW`에 남은 4건의 판정과 실행 범위를 고정한다. 실행은 이미 병합된 확인형 application function과 place-admin operation만 사용한다.

## 고정 대상

- 실행 manifest: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/residual-duplicate-execution-manifest.json`
- 파일 bytes 기준 SHA-256: `b75e3d0e59195e68405720c8bead48de860c444aa5128056e57ccb3d3b3db513`
- 대상: residual CREATE duplicate review 4건
- 별도 보류: `빵빵식육식당` 공공데이터 항목

## 판정

| 장소 | 판정 | 실행 |
|---|---|---|
| 대접나주배닭강정 | 같은 상호·우정로 106 같은 건물 53m 후보가 이미 `PUBLISHED`이므로 중복 | 신규 초안 `place-intake-0c73fc3efb7ea209d8e56e2a`를 기존 공개 장소 `place-intake-4b145e45d2e6d890232aac0f`로 `MERGE` |
| 뚝방국수 | 천변5길 20 본점의 같은 상호·같은 위치 9m 초안 중복. 광주 2호점은 별도 지점 | 신규 초안 `place-intake-4dd99f0700ad0d1610d4ae27`을 기존 초안 `place-intake-781ca636d641d3fc1dc183d6`으로 `MERGE`. 생존 초안은 자동 공개하지 않음 |
| 화이트셔츠 커피 | 현재 production에 동일 상호 duplicate candidate가 없음. 공개 근거는 커피 중심 | `DUPLICATE_REVIEW`를 `FINAL_APPROVAL`로 진행하고 terminal category를 `cat-cafe-shop`으로 정정한 뒤 공개 |
| 요켈 | 현재 production에 동일 상호 duplicate candidate가 없음 | `DUPLICATE_REVIEW`를 `FINAL_APPROVAL`로 진행한 뒤 공개 |

## 승인된 실행

1. manifest 파일 bytes SHA-256이 위 값과 같은지 확인한다.
2. `execute-residual-duplicates.mts` dry-run에서 4건의 상태와 duplicate candidate가 예상과 같은지 확인한다.
3. 쓰기 실행은 한 번만 수행한다.
   - 중복 2건은 `resolveReviewDuplicates`로 판정을 남기고 `advancePlaceReviewWorkItems`로 `FINAL_APPROVAL`까지 진행한 뒤 `preparePlaceAdminOperation` + `commitPlaceAdminOperation`의 `MERGE`를 실행한다.
   - 중복 아님 2건은 `advancePlaceReviewWorkItems`로 `FINAL_APPROVAL`까지 진행한다.
   - 화이트셔츠 커피는 `correctFinalReviewItemCategories`로 `cat-cafe-shop`을 적용한다.
   - 중복 아님 2건은 `preparePlaceAdminOperation` + `commitPlaceAdminOperation`의 `PUBLISH`로 개별 공개한다.
4. 첫 오류에서 즉시 중단한다.
5. 실행 후 다음을 확인한다.
   - 중복 2개 work item이 `COMPLETED`
   - 중복 source 장소 2곳이 `HIDDEN`
   - 화이트셔츠 커피와 요켈이 `PUBLISHED`이고 각 work item이 `COMPLETED`
   - 화이트셔츠 커피의 primary category가 `cat-cafe-shop`
   - `뚝방국수` 생존 초안이 자동 공개되지 않음
   - `PLACE_REVIEW_DUPLICATE_DECISION`, `PLACE_REVIEW_MERGE`, `MERGE_PLACES`, `PLACE_REVIEW_STAGE_CHANGE`, `PLACE_REVIEW_CATEGORY_CORRECTED`, `PLACE_REVIEW_PUBLISH`, `ADMIN_OPERATION_COMMITTED` 감사가 대상 수만큼 존재
   - 임시 session/assurance가 만료됨

## 중단 조건

- manifest SHA-256 불일치
- work item 상태, stage, claim 또는 `stage_version` 불일치
- 중복 후보가 사라지거나 새 미판정 후보가 생김
- category 정정 또는 publish 준비/커밋 오류
- D1 또는 remote binding 오류

## 금지 사항

- raw SQL로 병합, 발행, category, 검수 상태를 직접 변경하지 않는다.
- `빵빵식육식당`을 이번 실행에서 복구·연결·제외하지 않는다.
- NAVER API 호출 또는 quota 상태를 변경하지 않는다.
- 외부 API를 호출하지 않는다.
- 사진 파일 복사 또는 R2 업로드를 하지 않는다.

## rollback과 잔여 위험

각 place-admin operation은 항목 안에서 원자적이다. 여러 항목 중 일부가 commit된 뒤 중단되면 완료된 항목을 자동으로 되돌리지 않고 operation id와 감사 영수증 기준으로 별도 복구 계획을 승인한다.

`뚝방국수`는 같은 주소 초안 중복만 정리한다. 생존 초안의 기존 `ON_HOLD` 검수와 공개 여부는 이번 실행 범위가 아니다. `빵빵식육식당`은 기존 제외 메모와 현재 영업 증거가 충돌하므로 복구 설계를 분리한다.
