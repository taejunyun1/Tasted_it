# 공공데이터 FINAL_APPROVAL 단계별 공개 운영 계획

날짜: 2026-12-06
담당: code-admin 운영 실행

## 승인 범위

이 문서가 포함된 PR 병합은 production 공공데이터 검수 완료 항목의 단계별 공개를 승인한다.

- 대상 환경: production Worker/D1 `retaste-production`
- 대상: 2026-12-06 22:00 UTC 전후 스냅샷에서 `source_kind=PUBLIC_DATA`, `stage=FINAL_APPROVAL`, `status=ACTIVE`인 1,499건 중 아래 수동 확인 보류 3건을 제외한 1,496건
- 대상 ID manifest SHA-256: `fe30d8f975671088c7be7c8fecb07eaf86aaa1325d6210d90ed997e2aecc97b1`
- 보류 3건: 한 글자 상호 `귄`, `틈`, `휴`의 work item. 이 3건은 공개하지 않고 `FINAL_APPROVAL/ACTIVE`에 남긴다.
- 실행 방식: 각 항목마다 기존 `preparePlaceAdminOperation`으로 스냅샷과 영향도를 고정하고 `commitPlaceAdminOperation`으로 개별 커밋한다.
- actor: 기존 운영 승인 actor `code-admin`
- 세션: 실행 시 임의 session id를 만들고 `admin_session_assurances`를 부여하며, 실행 직후 둘 다 만료시킨다. 비밀번호나 쿠키를 외부에 기록하지 않는다.
- 순서: 처음 5건 canary를 공개하고 검증한 뒤, 중단 조건이 없으면 나머지를 직렬로 진행한다.

## 실행 직전 확인 조건

각 항목은 실행 직전 다음을 다시 확인한다.

1. manifest의 work item ID와 현재 `FINAL_APPROVAL/ACTIVE` 상태가 일치한다.
2. 인허가는 `영업/정상`과 `영업` 상태이며, launch region 주소와 좌표를 가진다.
3. 선택 카테고리가 active terminal category다.
4. 열린 duplicate 후보가 없고, 같은 license가 다른 장소의 source link로 연결돼 있지 않다.
5. 기존 operation이 이미 commit된 항목은 다시 변경하지 않고 검증 후 건너뛴다.

## 중단 조건

- 인증·권한·최근 인증 검증 실패
- operation prepare/commit 검증 실패 또는 digest/version 충돌
- 같은 오류 연속 3건
- D1 batch/commit 오류
- 신규 `PUBLIC_DATA_SYNC` 외 critical operational alert 또는 공개 경로 5xx
- `/places` 또는 대표 신규 상세의 익명 접근 실패

개별 항목이 `PLACE_ADMIN_NOT_ELIGIBLE` 등으로 실패하면 그 항목만 공개하지 않고 `FINAL_APPROVAL/ACTIVE`에 남긴 뒤 다음 항목을 검사한다.

## 금지 사항

- raw SQL로 `places`, `place_source_links`, license, review 상태를 직접 변경하지 않는다.
- duplicate 판정, FINAL_APPROVAL 게이트, 카테고리·지역·좌표 검증을 우회하지 않는다.
- 보류 3건과 `CATEGORY_RECALL` 2건을 공개하지 않는다.
- 사진 파일 복사, R2 업로드, 외부 API 호출을 하지 않는다.
- 한 번에 여러 항목을 병렬 커밋하지 않는다.

## 실행 후 검증

1. `PLACE_REVIEW_PUBLISH`와 `ADMIN_OPERATION_COMMITTED` 감사 수를 대상 수와 비교한다.
2. 대상 work item이 `COMPLETED`이고 신규 장소가 `PUBLISHED`인지 확인한다.
3. 보류 3건과 `CATEGORY_RECALL` 2건이 공개되지 않았는지 확인한다.
4. 대표 신규 장소 상세, `/places`, `/`의 익명 200과 응답 시간을 확인한다.
5. 임시 session과 assurance가 만료됐는지 확인한다.
6. 결과를 Issue #352와 wiki에 기록한다.

## rollback

잘못 공개된 개별 장소는 같은 감사 운영 경로의 `RECALL` 명령으로 비공개한다. 감사 로그와 operation receipt는 삭제하지 않는다. 대량 rollback이 필요하면 동일하게 항목별 prepare/commit을 거쳐 직렬로 실행한다.
