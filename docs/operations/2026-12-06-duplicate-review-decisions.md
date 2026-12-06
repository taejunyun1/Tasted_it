# Instagram intake 중복 검토 판정 운영 계획

날짜: 2026-12-06
담당: code-admin 운영 실행

## 승인 범위

이 문서는 production의 active duplicate review 10건 중 아래 9건만 승인한다.

1. CREATE intake 중복 검토 7건의 `MERGE` 판정 기록
2. strict LINK 중복 검토 2건의 `LINK_EXISTING` 판정 기록
3. 판정 후 열린 중복 후보가 0건인 같은 9건을 `DUPLICATE_REVIEW`에서 `FINAL_APPROVAL`로만 이동

`빵빵식육식당` 공공데이터 항목은 후보가 두 곳이라 별도 정리가 필요하므로 이번 범위에서 제외한다.

이번 실행은 판정과 단계 이동만 한다. 실제 장소 병합, source link 생성, license 승인, 장소 공개는 수행하지 않는다. 그 실행은 별도 제품 변경과 승인 범위가 필요하다.

## 판정 근거

후보 계산은 기존 `listReviewDuplicateCandidates` application function을 사용했다. 모든 대상은 프랜차이즈가 아니며 동일 상호 또는 동일 상호로 정규화되는 이름이고 동일 주소 또는 100m 이내다.

| 구분 | 장소 | work item | 후보 장소 | 판정 | 근거 |
|---|---|---|---|---|---|
| CREATE | 수려재 | `intake:0f36a851292396292c13d3a76113ab606f5a1d933f765e2ca246e218d658783b:129` | `temp100-652f4d261db7795b-temp100-072` | `MERGE` | 같은 상호이고 가사문학로 753-8의 같은 위치이며 7m 안쪽이다. 행정구역 표기와 면 명칭만 달라 동일 장소로 병합 검토가 필요하다. |
| CREATE | 당산나무집 | `intake:0f36a851292396292c13d3a76113ab606f5a1d933f765e2ca246e218d658783b:166` | `temp100-652f4d261db7795b-temp100-031` | `MERGE` | 같은 상호이고 봉선중길 4의 같은 건물이며 12m 안쪽이다. 층수와 괄호 주소 표기만 달라 동일 장소로 병합 검토가 필요하다. |
| CREATE | 추성로1205 | `intake:0f36a851292396292c13d3a76113ab606f5a1d933f765e2ca246e218d658783b:80` | `temp100-652f4d261db7795b-temp100-092` | `MERGE` | 같은 상호이고 추성로 1205의 같은 위치이며 14m 안쪽이다. 상호 끝의 한자 표기만 달라 동일 장소로 병합 검토가 필요하다. |
| CREATE | 고서회관 | `intake:71dabc7bb849ff67261d050cb1badbea685e43754f170a5e4cfb15b86659e98d:167` | `place-intake-32a1429deb3bcf3d660397cd` | `MERGE` | 같은 상호이고 원등1길 16-7의 같은 위치이며 13m 안쪽이다. 두 초안이 같은 장소를 가리키므로 하나의 생존 초안으로 병합 검토가 필요하다. |
| CREATE | 옛날두부 | `intake:eed22cbd65899a6558d3edd559e1bcb9dff5386177a3ef3f5df83969b9807fb9:53` | `place-intake-1d21bef4545b2941c0c68f66` | `MERGE` | 같은 상호이고 시장길 33의 같은 위치이며 4m 안쪽이다. 이미 공개된 기존 장소가 있으므로 신규 초안은 병합 검토가 필요하다. |
| CREATE | 궁전제과 | `intake:eed22cbd65899a6558d3edd559e1bcb9dff5386177a3ef3f5df83969b9807fb9:59` | `78699617-d369-4b9e-bf4e-d34758540413` | `MERGE` | 같은 상호이고 좌표가 10m 안쪽이다. 기존 숨김 장소는 번지 상세가 빠진 충장로 주소이고 신규 원천은 충장로 93-6의 상세 주소이므로 동일 장소인지 병합 검토가 필요하다. |
| CREATE | 다도해물나라 | `intake:f6d97b2578c5593ab311b07e6a6763c1ce15951afbdec6a50d08c91b8132944d:80` | `temp100-652f4d261db7795b-temp100-027` | `MERGE` | 같은 상호이고 마륵복개로 57의 같은 위치이며 6m 안쪽이다. 층수와 괄호 주소 표기만 달라 동일 장소로 병합 검토가 필요하다. |
| LINK | 키리라멘 | `review:public_data:5fd38022-9be6-4f1f-8206-2e61870bc704:2026-09-08T18:17:30.611Z` | `622a04ef-df02-4d89-8023-398d75d82f72` | `LINK_EXISTING` | 같은 상호이고 수완로 6의 같은 건물 범위이며 71m 안쪽이다. 기존 장소가 숨김 상태이므로 새 장소를 만들지 않고 기존 장소 연결 검토가 필요하다. |
| LINK | 라멘키노리 | `review:public_data:9822f679-b71b-4819-b7c7-04631f29963b:2026-09-14T18:17:40.431Z` | `f02886fa-b1c4-400a-af9e-fbf40e35304e` | `LINK_EXISTING` | 같은 상호이고 호동로 9-1의 같은 위치이며 8m 안쪽이다. 기존 장소가 숨김 상태이므로 새 장소를 만들지 않고 기존 장소 연결 검토가 필요하다. |

## 실행 방법과 중단 조건

1. production 대상 9건이 모두 `DUPLICATE_REVIEW/ACTIVE`이고 예상 후보와 candidate id가 일치하는지 읽기 전용으로 다시 확인한다.
2. `resolveReviewDuplicates` application function으로 위 9개 결정만 저장한다.
3. 각 건의 열린 중복 후보가 0인지 확인한 뒤 `advancePlaceReviewWorkItems` application function으로만 `FINAL_APPROVAL`로 이동한다.
4. 한 건이라도 `DUPLICATE_CANDIDATE_STALE`, 버전 불일치, 단계 불일치, 감사 누락이 발생하면 그 건 이후 실행을 중단한다.
5. 실행 후 임시 세션이나 assurance를 새로 만들지 않는다. 이 단계는 장소 공개의 B09 세션 assurance가 필요 없는 검수 기록이다.

## 검증 기준

- `PLACE_REVIEW_DUPLICATE_DECISION` 감사 로그 9건
- 저장된 resolution 9건
- 대상 9건 모두 `FINAL_APPROVAL/ACTIVE`
- `COMPLETED` 또는 `PUBLISHED`로 바뀐 항목 0건
- 신규 source link 0건
- 장소 병합 revision 0건
- `빵빵식육식당` work item은 `DUPLICATE_REVIEW/ACTIVE` 유지

## rollback

이 단계는 병합·공개를 수행하지 않으므로 되돌릴 공개 데이터가 없다. 판정 자체가 잘못된 경우 삭제하지 않고 같은 application function으로 더 정확한 판정과 사유를 다시 기록한다. 잘못 진행된 단계는 후속 검토에서 hold 또는 exclude application function으로 감사와 함께 보정한다.

## 금지 사항

- raw SQL로 resolution, work item, 장소, license, source link를 직접 변경하지 않는다.
- 실제 `MERGE` 또는 `LINK_EXISTING` 공개 실행을 하지 않는다.
- NAVER API 호출 또는 quota 상태를 변경하지 않는다.
- 외부 API를 호출하지 않는다.
- `빵빵식육식당` 항목을 판정하거나 이동하지 않는다.
