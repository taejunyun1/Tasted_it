# 빵빵식육식당 검수 제외·중복 충돌 복구

## 목적과 범위

이 문서는 Issue #632의 단일 production 복구 범위를 고정한다. 대상은 `빵빵식육식당` 1곳뿐이다.

- 생존 장소: `651bce5e-b1ad-47d5-ad0a-2ea001c951c7` (`DRAFT`)
- 흡수된 중복 장소: `d969299e-fb24-44ac-93a6-ab3e56346791` (`HIDDEN`)
- 인허가: `e70a3e52-12cf-46c2-b027-2b8e79c5b955`, 관리번호 `5820000-101-2025-00134`
- 기존 잘못 제외된 work item: `place-suggestion:651bce5e-b1ad-47d5-ad0a-2ea001c951c7`
- 공공데이터 work item: `review:public_data:e70a3e52-12cf-46c2-b027-2b8e79c5b955:2026-08-26T18:17:41.686Z`
- 새 재검수 work item: `368873d9-a6e1-4fdf-8194-ca043d4d2f3d`
- 실행 manifest SHA-256: `2aedd0f352671511b4b45be84b7a356a1c5b21f0092f78bf80eecb71abebe989`

이 범위 밖의 다른 장소, 다른 인허가, NAVER API quota, 사진 파일, R2 object는 변경하지 않는다.

## 사실 관계

기존 `PLACE_SUGGESTION` work item은 `ADMIN_REVIEW_EXCLUDE`로 `EXCLUDED`이며 메모는 `폐업인듯 or 채안좀`이다. 그러나 현재 인허가는 `OPEN/PENDING`이고 공개 검색 결과와 2025년 11월 이후 방문 후기가 같은 상호·같은 위치의 영업을 뒷받침한다. 따라서 기존 제외 이력을 수정하거나 삭제하지 않고, 감사 가능한 새 `LIVENESS_RECHECK` work item을 만들어 다시 검수한다.

두 장소 row는 이미 2026-08-15 `10:22:19.119Z`의 정규 merge revision으로 정리돼 있다.

- revision `3a42c39f-7923-4716-8bcb-496f0d889ab2`
- target: `651bce5e-b1ad-47d5-ad0a-2ea001c951c7`
- absorbed: `d969299e-fb24-44ac-93a6-ab3e56346791`
- redirect: `빵빵식육식당-2` → 생존 장소

따라서 이번 실행은 merge를 다시 하지 않는다. 다만 공개 guard가 이미 흡수된 hidden row를 미해결 duplicate로 계속 간주하던 제품 결함을 수정한 뒤에만 진행한다.

## 코드 전제

1. `reopenExcludedPlaceReviewItem`은 기존 `EXCLUDED` row를 바꾸지 않고 새 `LIVENESS_RECHECK`/`SOURCE_REVIEW`/`ACTIVE` row와 audit을 원자적으로 만든다.
2. publication snapshot은 해당 장소의 `MERGE` revision을 읽고, 이미 생존 장소에 흡수된 duplicate는 open duplicate로 세지 않는다.
3. 두 변경 모두 integration test로 확인한다.

## production 실행 순서

Runner: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/execute-bbangbang-recovery.mts`

1. manifest SHA-256를 확인한다.
2. 기존 제외 row가 여전히 `EXCLUDED`이고 같은 장소에 다른 active/on-hold item이 없는지 확인한다.
3. 새 `LIVENESS_RECHECK` work item `368873d9-a6e1-4fdf-8194-ca043d4d2f3d`를 만든다. 기존 제외 row는 유지한다.
4. duplicate decision 3건을 기록한다.
   - 공공데이터 item → 생존 장소: `LINK_EXISTING`
   - 공공데이터 item → 흡수된 hidden 장소: `MERGE`
   - 재검수 item → 흡수된 hidden 장소: `MERGE`
5. historical merge revision이 이미 있으므로 merge operation은 건너뛴다. revision이 없을 경우에만 정규 `MERGE` operation을 실행한다.
6. 공공데이터 item을 `DUPLICATE_REVIEW`에서 `FINAL_APPROVAL`로 진행한다.
7. 정규 `LINK_EXISTING` operation으로 인허가를 생존 장소에 연결한다.
8. 재검수 item을 기존 검수 application function으로만 진행한다.
   - `SOURCE_REVIEW` → `NAVER_VERIFICATION`
   - 주소를 인허가 형식 `전남광주통합특별시 북구 청계로 48, 1층 (용봉동)`으로 정정
   - 로컬 방문 식당 확인
   - 수동 영업 근거 승인
   - terminal category `cat-grill` 확인
   - `DUPLICATE_REVIEW` → `FINAL_APPROVAL`
9. 정규 `PUBLISH` operation으로 생존 장소를 공개한다.
10. 임시 session과 assurance를 즉시 만료한다.

## dry-run 증거

`BBANGBANG_RECOVERY_WRITE` 없이 실행한 dry-run은 `DRY_RUN_READY`였다. 확인된 초기 상태는 다음과 같다.

- 기존 item: `NAVER_VERIFICATION/EXCLUDED`
- 공공데이터 item: `DUPLICATE_REVIEW/ACTIVE`, stage version 3
- 생존 장소: `DRAFT`, `광주광역시 북구 청계로 48`, `용봉동`
- hidden 장소: `HIDDEN`
- 인허가: `OPEN/PENDING`
- historical merge revision 존재
- production write 없음

## 중단 조건

다음 중 하나라도 다르면 실행하지 않는다.

- manifest hash 불일치
- 기존 제외 row 상태 변경
- 같은 장소에 예상하지 못한 active/on-hold item 존재
- 공공데이터 item이 `DUPLICATE_REVIEW/ACTIVE`가 아님
- duplicate candidate 목록에서 생존/hidden 장소가 빠짐
- 인허가가 `OPEN`이 아님
- 생존/hidden 장소 상태가 `DRAFT`/`HIDDEN`이 아님
- 어떤 application function이나 정규 operation이 거부됨

## 검증

실행 후 다음을 확인한다.

- 기존 제외 row는 계속 `EXCLUDED`
- 새 재검수 item과 공공데이터 item은 `COMPLETED`
- 생존 장소는 `PUBLISHED`
- hidden 장소는 계속 `HIDDEN`
- 인허가는 `APPROVED`
- `place_source_links`에 생존 장소와 인허가의 primary link 존재
- duplicate decision 3건 존재
- `PLACE_REVIEW_EXCLUSION_REOPENED`, duplicate decision, link, publish audit 존재
- 임시 session/assurance 만료
- 익명 `/places/빵빵식육식당` 200
- `/places` 200

## rollback

이 실행은 신규 공개와 출처 연결이므로 rollback은 SQL 삭제가 아니라 기존 정규 회수/검수 운영 경로로 처리한다. 실행 중 중단되면 임시 session과 assurance를 만료하고, 완료된 단계의 audit과 revision을 남긴 채 같은 manifest로 멱등 재개 여부를 검토한다. 새로운 direct SQL backfill은 사용하지 않는다.
