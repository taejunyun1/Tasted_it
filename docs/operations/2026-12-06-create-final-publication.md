# CREATE intake 대체 증거 FINAL_APPROVAL 공개 승인

2026-12-06 · 상태 **GO after merge** · 담당 Jay/Devin

## 배경과 범위

#608은 launch region 안 CREATE intake 248건에 대해 공식 인허가 원본과 Instagram 원문이 정확히 일치하는 경우에만 수동 증거 검수를 승인했다. 이 문서는 그중 실제로 `FINAL_APPROVAL`/`ACTIVE`/미점유 상태에 도달한 항목만 production에 공개하는 별도 승인이다.

대상 집합은 #608과 같은 고정 manifest다.

- manifest SHA-256: `721fdb9adb0426b4be9efc886fefaaedf48f9ca2a4d086dd223587470998967d`
- 최대 건수: 248건
- 대상 환경: production D1/Worker
- 실행 시점에 `FINAL_APPROVAL`/`ACTIVE`가 아니거나 claim된 항목은 공개하지 않는다.
- 중복 검토에 남은 항목, 카테고리 미확정 항목, 오류로 부분 전이된 항목은 공개하지 않는다.

## 실행 방식

각 항목마다 기존 두 단계 운영 경로를 사용한다.

1. `preparePlaceAdminOperation`으로 현재 스냅샷, digest, 영향도, intake 연결, dining 결정, 중복 상태, 지역·좌표·카테고리 조건을 고정한다.
2. 같은 operation을 `commitPlaceAdminOperation`으로 한 번만 커밋한다.
3. 어떤 항목이라도 준비 단계가 거절하면 그 항목은 공개하지 않고 skipped로 남긴다.

실행 actor는 `code-admin`이며, 기존 #605와 같은 방식으로 실행 시각에만 유효한 임시 session/assurance row를 만들고 실행 직후 만료시킨다. 사유는 `2026-12-06 CREATE 대체 증거 배치: FINAL_APPROVAL 항목 공개 승인`으로 고정한다. 준비와 커밋은 항목별로 순차 실행한다. 병렬 공개는 catalog footprint 경합을 만들 수 있으므로 하지 않는다.

## 하지 않는 일

- `FINAL_APPROVAL`이 아닌 항목 강제 진행
- duplicate resolution, merge, recall, 카테고리 변경
- 직접 `UPDATE places` 또는 gate 우회 SQL
- NAVER API 호출 또는 quota row 변경
- 사진 파일 복사, R2 업로드, 외부 scraping
- #608 범위 밖 CREATE/LINK 항목 공개

## 중단 조건

다음 중 하나라도 발생하면 실행을 중단하고 이미 커밋된 operation receipt는 보존한다.

- 인증·권한·최근 인증 검증 실패
- D1 batch/commit 오류
- 영향도 digest mismatch 또는 버전 충돌 반복
- 같은 오류 연속 3건
- 신규 공개 경로 5xx 또는 비정상 operational alert
- manifest 해시 불일치

`PLACE_ADMIN_NOT_ELIGIBLE` 등 항목별 거절은 전체 중단 사유가 아니며 해당 항목만 `FINAL_APPROVAL`에 남긴다.

## 실행 후 검증

비공개 증거 파일에 다음을 기록한다.

1. 공개 성공/skipped 수와 항목별 operation id
2. `PLACE_REVIEW_PUBLISH`, `ADMIN_OPERATION_COMMITTED` 감사 수
3. 대상 work item stage/status 분포와 `COMPLETED` 수
4. 대상 장소의 `PUBLISHED` 수, slug 충돌 여부, primary category/source link 확인
5. 익명 기준 대표 장소 상세 200, `/places` 200, 홈 200
6. 실행 전후 R2 object 생성 0, 사진 파일 복사 0, 외부 API 호출 0
7. 임시 session/assurance 만료 확인

## rollback

개별 공개는 기존 `RECALL` 운영 명령으로 회수한다. 회수도 prepare/commit과 영향도 확인을 거치며, 감사 로그와 operation receipt는 삭제하지 않는다. 전체 DB 덮어쓰기나 raw SQL rollback은 하지 않는다.
