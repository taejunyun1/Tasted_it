# 2026-12-07 intake 최종 활성화 실행 계획

상태: GO

이 문서는 NAVER 검수와 공공데이터 catch-up 이후 `CATEGORY_CONFIRMATION` 또는 `FINAL_APPROVAL`에 남은 승인 대상을 감사된 application function과 place-admin operation으로만 처리하는 범위를 고정한다. 목적은 launch region 안의 검수 완료 장소를 공개하고, 명확한 중복·갱신 인허가만 병합 또는 기존 장소 연결로 정리하는 것이다.

## 고정 대상

- 실행 manifest: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/intake-final-activation-manifest-20261207.json`
- 검증 방식: manifest에서 `sha256` 필드를 빈 문자열로 바꾼 canonical JSON bytes의 SHA-256
- SHA-256: `3d1b6196032b1a731ac9bd7b96c02d0f0894511d7c411ab2ccc4e74f030eb7f4`
- 총 대상: 49개 work item
  - intake `CATEGORY_CONFIRMATION` 42건: CREATE 32건, LINK 10건
  - intake `FINAL_APPROVAL` LINK 3건
  - 공공데이터 전용 `FINAL_APPROVAL` 한 글자 상호 3건
  - `단밤여수` 공공데이터 갱신 인허가 1건
- 예상 결과
  - 신규 공개 47곳
  - `실키밀키` 중복 초안 1건을 기존 공개 장소로 `MERGE`
  - `단밤여수` 2026 인허가 1건을 기존 공개 장소로 `LINK_EXISTING`

## 대상별 판정

### 1. intake category confirmation 42건

- evidence artifact: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/intake-category-final-evidence-20261207.json`
- CREATE는 모두 사용자 제공 Instagram 원문과 관리번호가 있는 인허가를 상호·주소·좌표로 대조한 launch region 안 음식점이다.
- LINK는 해당 공공데이터 인허가가 현재 `OPEN`/`PENDING`이며 intake subject와 정확히 연결되어 있다.
- 진행은 `confirmReviewItemCategories(..., confidentAdvanceEnabled: true)`만 사용한다. category 확정 후 내부 연쇄 진행이 duplicate gate와 최종 승인 gate를 통과하면 `FINAL_APPROVAL`에 도달한다.
- CREATE는 먼저 `confirmLocalDiningReview`로 현장 방문 음식점 근거를 기록한다.
- category는 manifest의 leaf category를 사용한다. 외부·상권 근거가 반입 분류보다 구체적인 경우에만 아래 정정을 적용한다.
  - 산수쌈밥: `cat-korean-general`
  - 아우터베이크하우스, 힐트: `cat-bakery`
  - 제플린, 버몬지: `cat-pub`
  - 더돈1187, 황금돼지, 함평천지한우, 녹돈집: `cat-grill`
  - 토리신: `cat-izakaya`
  - 페퍼콘: `cat-brunch`
  - 쉐어쉐어파이샵: `cat-dessert`
  - 청정게장촌: `cat-seafood-dish`
- `실키밀키`는 기존 공개 장소 `place-intake-5d7a3a429e2c173c6e3c2d5d`와 같은 상호·같은 건물 8m 후보다. 신규 초안 `place-intake-9a56b230dca0325515451eb4`를 기존 공개 장소로 `MERGE`하고 신규 장소를 공개하지 않는다.

### 2. 이미 `FINAL_APPROVAL`인 intake LINK 3건

- `스시바다운암점`, `촌 돼짓간`, `펑키청크 피자샵`
- 추가 검수 전이 없이 현재 leaf category를 유지한 채 `PUBLISH`한다.

### 3. 공공데이터 전용 한 글자 상호 3건

- `귄`, `틈`, `휴`
- 공공 인허가는 각각 현재 `OPEN`/`PENDING`이다. 외부 상권·현재 운영 근거에 따라 최종 category만 아래와 같이 정정한 뒤 공개한다.
  - `귄`: `cat-western-general`
  - `틈`: `cat-cafe-shop`
  - `휴`: `cat-bakery`
- 한 글자 상호라는 이유만으로 자동 제외하지 않는다. 대신 동일 상호 duplicate preflight를 통과한 경우에만 공개한다.

### 4. `단밤여수` 갱신 인허가

- 신규 work item의 인허가 `a5fa77a7-3108-44f3-9ff7-4028dc47db2d`는 2026 인허가다.
- 기존 공개 장소 `1e1e1ac2-f000-47b6-b7e2-ad3c1336daa7`(`단밤 여수`)는 같은 도로명 주소와 같은 좌표를 가지며 2025 인허가에 연결되어 있다.
- 따라서 별도 장소를 만들지 않고 duplicate decision을 `LINK_EXISTING`으로 기록한 뒤 기존 장소에 원천을 연결한다.
- 이 작업은 기존 장소를 수정하거나 숨기지 않고, 새 인허가의 검수 상태와 source link만 갱신한다.

## 승인된 실행

1. manifest SHA-256이 위 값과 같은지 확인한다.
2. `execute-intake-final-activation.mts`를 write flag 없이 dry-run한다.
   - 49개 work item의 stage/status/claim/identity/주소/좌표를 확인한다.
   - live duplicate preflight에서 승인된 두 후보(`실키밀키`, `단밤여수`) 외 미해결 duplicate가 없는지 확인한다.
3. dry-run이 오류 없이 통과하면 `INTAKE_FINAL_WRITE=1`로 한 번만 실행한다.
4. 실행은 manifest 순서대로 직렬 처리한다.
   - category confirmation 대상은 필요한 local dining 확인, category 확인, 연쇄 stage 진행 후 `PUBLISH`한다.
   - `실키밀키`는 `resolveReviewDuplicates`의 `MERGE` 판정을 기록하고 `FINAL_APPROVAL`로 진행한 뒤 place-admin `MERGE`를 commit한다.
   - 이미 final인 LINK와 공공데이터 전용 항목은 필요한 최종 category 정정 후 `PUBLISH`한다.
   - `단밤여수`는 duplicate decision 후 place-admin `LINK_EXISTING`을 commit한다.
5. 첫 오류에서 즉시 중단한다. 각 항목 처리 후 partial output을 기록해 재개 위치를 남긴다.
6. 완료 후 다음을 확인한다.
   - 대상 49개 work item이 모두 `COMPLETED`
   - 신규 공개 47곳이 `PUBLISHED`
   - 연결된 대상 license가 `APPROVED`
   - `실키밀키` 신규 초안이 `HIDDEN`이고 기존 공개 장소가 유지됨
   - `단밤여수` 2026 license가 `APPROVED`이고 기존 장소에 source link가 추가됨
   - `PLACE_REVIEW_LOCAL_DINING_CONFIRMED`, `PLACE_REVIEW_CATEGORY_CONFIRMED`, `PLACE_REVIEW_STAGE_CHANGE`, `PLACE_REVIEW_PUBLISH`, `PLACE_REVIEW_MERGE`, `PLACE_REVIEW_LINK_EXISTING`, `ADMIN_OPERATION_COMMITTED` 감사가 대상 수와 일치
   - 임시 session/assurance가 만료됨

## 중단 조건

- manifest SHA-256 불일치
- work item stage/status/claim/`stage_version` 또는 intake subject·license·place identity 불일치
- 승인되지 않은 duplicate candidate가 나타남
- `실키밀키` 또는 `단밤여수`의 승인된 candidate가 사라짐
- category 확인, duplicate decision, stage 진행, publish/merge/link 준비 또는 commit 오류
- D1 또는 remote binding 오류

## 금지 사항

- raw SQL로 publish, merge, category, duplicate, review stage, license 상태를 직접 변경하지 않는다.
- NAVER API 호출 또는 quota 상태를 변경하지 않는다.
- 외부 API를 호출하지 않는다.
- 사진 파일 복사 또는 R2 업로드를 하지 않는다.
- `빵빵식육식당`처럼 이미 별도 복구가 끝난 항목을 다시 처리하지 않는다.
- 공공데이터 sync runner와 병행해 같은 work item을 수정하지 않는다. sync는 license 원천 row만 갱신하며 본 실행의 work item/place mutation과 다르다.

## rollback과 잔여 위험

각 place-admin operation은 항목 안에서 원자적이다. 여러 항목 중 일부가 commit된 뒤 중단되면 완료된 항목을 자동으로 되돌리지 않고 operation id와 감사 영수증 기준으로 별도 복구 계획을 승인한다.

일부 상호는 공공 인허가의 업태와 상권 데이터의 세부 분류가 다를 수 있다. 이 경우 사용자에게 보여 줄 현재 영업 형태가 더 구체적이라는 근거가 있을 때만 leaf category를 정정하며, 그 근거와 reason은 감사 로그에 남긴다.
