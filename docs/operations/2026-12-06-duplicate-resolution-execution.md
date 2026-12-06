# 2026-12-06 중복 판정 실행 운영 계획

상태: GO

이 문서는 [#628](https://github.com/taejunyun1/Tasted_it/pull/628)에서 배포된 확인형 실행 경로를 사용해, 이미 `PLACE_REVIEW_DUPLICATE_DECISION`으로 기록된 9건의 판정만 production에서 완료하는 범위를 고정한다.

## 고정 대상

- 실행 manifest: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/duplicate-execution-manifest.json`
- SHA-256: `4918a9d7429d0e81291d9748a8222c579ad2b6318e76089b758222e6147ddec2`
- 대상: `MERGE` 7건, `LINK_EXISTING` 2건
- 제외: 신규 duplicate review 4건, `빵빵식육식당` 공공데이터 항목, 그 밖의 미판정 duplicate

| 장소 | 판정 | 실행 방향 | 공개 효과 |
|---|---|---|---|
| 수려재 | MERGE | intake 초안 `place-intake-6e0d807d2acb97b6eb24fb91` → 기존 공개 장소 `temp100-652f4d261db7795b-temp100-072` | 생존 장소의 현재 공개 상태 유지 |
| 당산나무집 | MERGE | intake 초안 `place-intake-3dcf8127bdd89309341f5e9e` → 기존 공개 장소 `temp100-652f4d261db7795b-temp100-031` | 생존 장소의 현재 공개 상태 유지 |
| 추성로1205 | MERGE | intake 초안 `place-intake-c32d4520d78942ff5737972a` → 기존 공개 장소 `temp100-652f4d261db7795b-temp100-092` | 생존 장소의 현재 공개 상태 유지 |
| 고서회관 | MERGE | intake 초안 `place-intake-549fb10398e17c04bb1cb650` → 기존 초안 `place-intake-32a1429deb3bcf3d660397cd` | 자동 공개 없음 |
| 옛날두부 | MERGE | intake 초안 `place-intake-a8afe88029234620d48a19d0` → 기존 공개 장소 `place-intake-1d21bef4545b2941c0c68f66` | 생존 장소의 현재 공개 상태 유지 |
| 궁전제과 | MERGE | intake 초안 `place-intake-4bc6c467eb609a35b531dd5b` → 기존 숨김 장소 `78699617-d369-4b9e-bf4e-d34758540413` | 자동 공개 없음 |
| 다도해물나라 | MERGE | intake 초안 `place-intake-c530d1e01a0316de8087d9bd` → 기존 공개 장소 `temp100-652f4d261db7795b-temp100-027` | 생존 장소의 현재 공개 상태 유지 |
| 키리라멘 | LINK_EXISTING | license `5fd38022-9be6-4f1f-8206-2e61870bc704` → 기존 숨김 장소 `622a04ef-df02-4d89-8023-398d75d82f72` | 자동 공개 없음 |
| 라멘키노리 | LINK_EXISTING | license `9822f679-b71b-4819-b7c7-04631f29963b` → 기존 숨김 장소 `f02886fa-b1c4-400a-af9e-fbf40e35304e` | 자동 공개 없음 |

## 승인된 실행

1. 실행 전 manifest 해시와 production 상태를 다시 확인한다.
2. `execute-duplicate-resolutions.mts`를 dry-run으로 실행해 9건이 모두 `FINAL_APPROVAL/ACTIVE`이고 예상 `stage_version`과 일치하는지 확인한다.
3. 쓰기 실행은 한 번만 수행한다.
   - `MERGE`: `preparePlaceAdminOperation` + `commitPlaceAdminOperation`의 `MERGE` 명령을 사용한다.
   - `LINK_EXISTING`: 같은 확인형 operation의 `LINK_EXISTING` 명령을 사용한다.
   - 각 항목은 개별 operation이며, 한 항목 안에서는 관계 이동·검수 완료·감사가 같은 원자적 commit에 묶인다.
4. 첫 오류에서 즉시 중단한다. 연속 실행하지 않는다.
5. 실행 후 다음을 확인한다.
   - 9개 work item이 `COMPLETED`
   - `MERGE` source place 7곳이 `HIDDEN`
   - `LINK_EXISTING` license 2건이 `APPROVED`이고 기존 장소에 source link가 연결됨
   - 숨김 장소 3곳(`궁전제과`, `키리라멘`, `라멘키노리`)이 여전히 `HIDDEN`
   - `고서회관` 생존 초안이 여전히 `DRAFT`
   - `PLACE_REVIEW_MERGE` audit 7건, `PLACE_REVIEW_LINK_EXISTING` audit 2건
   - 임시 session/assurance가 만료됨

## 중단 조건

- manifest SHA-256 불일치
- work item 상태, stage, claim 또는 `stage_version` 불일치
- operation prepare/commit 오류
- source/target 장소 또는 license가 없음
- license가 이미 다른 장소에 연결됨
- D1 또는 remote binding 오류

## 금지 사항

- raw SQL로 장소 병합, source link, license 승인 또는 work item 완료를 직접 쓰지 않는다.
- 신규 duplicate 4건과 `빵빵식육식당`을 이번 실행에서 판정하거나 변경하지 않는다.
- 기존 숨김 장소를 자동 공개하지 않는다.
- NAVER API 호출 또는 quota 상태를 변경하지 않는다.
- 외부 API를 호출하지 않는다.
- 사진 파일 복사 또는 R2 업로드를 하지 않는다.

## rollback과 잔여 위험

각 항목의 commit은 원자적이다. 여러 항목 중 일부가 commit된 뒤 중단되면 이미 완료된 항목을 자동으로 되돌리지 않고, 감사 영수증과 operation id를 기준으로 후속 복구 계획을 별도 승인한다. `MERGE`는 redirect/revision을 남기지만 관계 재편을 임의 역실행하지 않는다. `LINK_EXISTING`도 source link 제거를 임의로 수행하지 않는다.

`고서회관`과 `궁전제과`의 생존 장소는 각각 `DRAFT`/`HIDDEN`으로 남는다. 이 실행은 중복 정리와 검수 완료이며 공개 승인이 아니다.
