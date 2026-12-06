# LINK 최종 카테고리 정정·제외·공개 운영 계획

날짜: 2026-12-06
담당: code-admin 운영 실행

## 승인 범위

이 문서는 LINK alternate-evidence 검수를 마친 486건 중 아래 범위만 승인한다.

1. 최종 승인 단계 카테고리 정정 40건
2. 비음식 부속 시설 검수 제외 2건
3. 정정·제외 후 `FINAL_APPROVAL/ACTIVE`로 남는 최대 482건의 장소 공개

원본 검수 manifest SHA-256:

`76992017b80f3cdba94919c99fd4e2c07f74041be5cea5bd1c1013a57b28253f`

정정·제외 overlay SHA-256:

`151456497417f8918c1c867b246a531542c4630bd49784cdc15da393a08c583d`

로컬 overlay 파일:

`/Users/jaysong/Downloads/instagram_place_intake_build_20261205/link-final-category-overlay.json`

## 카테고리 정정 40건

정정은 병합된 `correctFinalReviewItemCategories` application function만 사용한다. 이 함수는 `FINAL_APPROVAL/ACTIVE`와 active terminal category만 허용하고, optimistic version을 올리며 `PLACE_REVIEW_CATEGORY_CORRECTED` 감사 로그를 남긴다. 단계를 되돌리거나 공개하지 않는다.

| 장소 | 기존 | 정정 | work item |
|---|---|---|---|
| 포레스트 | `cafe` | `western-general` | `review:public_data:13975b96-020a-4095-b195-938eb7038922:2026-09-19T18:17:10.471Z` |
| 세광양대창 광주상무점 | `cafe` | `grill` | `review:public_data:14479ad3-11ca-40eb-abd7-a5d211946089:2026-09-11T18:17:51.882Z` |
| 라무진광주첨단점 | `cafe` | `japanese-general` | `review:public_data:14924b1f-a266-4fda-bf1e-e11123e721ba:2026-09-26T18:17:52.243Z` |
| 합정뭉티기 | `cafe` | `korean-general` | `review:public_data:2e6bd3e1-5dce-4fb6-8a18-0388ebd60b68:2026-09-05T18:17:18.740Z` |
| 돼지전설 | `cafe` | `grill` | `review:public_data:40adeb48-f5fa-4bc0-940f-765e915e42ea:2026-09-23T18:17:16.332Z` |
| 돼지전설 | `cafe` | `grill` | `review:public_data:ad4103ad-baa0-4edc-9ada-c70d2704421a:2026-09-27T18:17:51.000Z` |
| 미분당 광주동명점 | `cafe` | `vietnamese` | `review:public_data:4824828e-db83-4d62-b4bf-7a0c9be672fc:2026-09-09T18:17:03.783Z` |
| 나나방콕수완점 | `cafe` | `thai` | `review:public_data:714e683e-e313-484a-8537-0e86d00a475c:2026-09-14T18:17:40.431Z` |
| 나나방콕광주첨단점 | `cafe` | `thai` | `review:public_data:e87eb117-373a-4ba1-a63d-a75b92a8154d:2026-09-08T18:28:14.648Z` |
| 삼산회관 | `cafe` | `korean-general` | `review:public_data:9a7a106d-0634-42b6-ba95-5eb3c613a303:2026-09-18T18:17:10.872Z` |
| 쏘쏘사라다(광주매곡점) | `cafe` | `salad` | `review:public_data:a7e79929-7990-45f9-bb11-8e90b9a392f2:2026-10-07T18:17:49.801Z` |
| 쏘쏘사라다 광주상무점 | `cafe` | `salad` | `review:public_data:af5ee542-a960-4bb4-9ad2-d195150fb8d4:2026-10-07T18:17:49.801Z` |
| 진도리닭도리탕 | `cafe` | `stew` | `review:public_data:ea41e7e4-d2f6-487c-b603-6aca56ad985d:2026-10-04T18:17:51.795Z` |
| 부산갈매기 쌍촌점 | `cafe` | `grill` | `review:public_data:f832afc8-4af3-4c35-8ada-44faee2186d5:2026-09-28T18:17:51.981Z` |
| 순옥이네 보리밥뷔페 | `chicken` | `home-meal` | `review:public_data:bb504f14-835c-4317-87e9-5e24846ab365:2026-09-11T18:17:51.882Z` |
| 라테라짜 | `grill` | `western-general` | `review:public_data:103cdb73-1d8a-4558-b1cc-e43bcd3a6c3f:2026-09-07T18:17:45.956Z` |
| 목하식당첨단점 | `grill` | `western-general` | `review:public_data:5eeddc5b-34ea-4802-9706-7bbab8c1178d:2026-09-25T18:17:07.300Z` |
| 곤트란쉐리에 광주본점 | `cafe` | `bakery-detail` | `review:public_data:8ea51aa1-a8f5-4fb6-9b2e-6f9b65c21d55:2026-10-09T18:17:48.911Z` |
| 함꼬숩 | `cafe` | `bakery-detail` | `review:public_data:4b122cf9-8152-4686-b450-1945d113bdf8:2026-11-09T18:47:56.510Z` |
| 얼리버드 샌드위치 | `korean-general` | `brunch` | `review:public_data:6380424c-0d84-4891-898e-3cfe627fe1b5:2026-08-29T18:17:02.947Z` |
| 트라토리아 디모로 | `korean-general` | `pasta` | `review:public_data:0e95ccca-8ae8-47f7-88cd-605318093009:2026-08-31T18:17:03.770Z` |
| 레이호우 | `korean-general` | `chinese-dish` | `review:public_data:b33dfb43-9a1c-404f-9e97-8016c9c54fcd:2026-09-26T18:17:52.243Z` |
| 스테이(Stay) | `korean-general` | `western-general` | `review:public_data:8504d1bf-2b64-4056-81a9-0db570f8a249:2026-09-09T18:17:03.783Z` |
| 야끼니꾸 카나야 | `korean-general` | `grill` | `review:public_data:5e20e555-00ad-46ee-9424-17a452618b5d:2026-09-14T18:17:40.431Z` |
| 엠버케밥 | `chicken` | `world-general` | `review:public_data:b3f08375-76b8-4f7b-8e3c-a41e74ced3a4:2026-09-01T18:17:02.822Z` |
| 짜이짜이 | `cafe` | `chinese-general` | `review:public_data:f1855a28-d2fd-42ea-af24-3906ee60bb7b:2026-08-25T18:17:40.607Z` |
| 노블차이 | `cafe` | `chinese-general` | `review:public_data:52b6a752-4cff-4505-ab9c-97da7695b798:2026-09-19T18:17:10.471Z` |
| 소코아(전대점) | `cafe` | `japanese-general` | `review:public_data:151ebbe7-4c51-4e80-93d7-737e9eb1c69d:2026-09-22T18:17:15.695Z` |
| 도요비 양산점 | `cafe` | `japanese-general` | `review:public_data:9b8cedb3-bcc7-4133-ae68-1d6f321451fa:2026-09-15T18:17:43.431Z` |
| 오늘하루가 전대후문점 | `cafe` | `japanese-general` | `review:public_data:c9236f22-b345-4eb3-87de-43163e1cac73:2026-09-10T18:17:37.755Z` |
| 맴맴 | `cafe` | `japanese-general` | `review:public_data:cf57338b-a044-4c74-8e8a-8b15d1118366:2026-09-21T18:17:12.276Z` |
| 이츠키 | `cafe` | `japanese-general` | `review:public_data:f0aa5944-12af-4ea4-beb5-331de6e9482b:2026-09-13T18:17:36.742Z` |
| 육감만족(광주신가풍영점) | `cafe` | `grill` | `review:public_data:177cd21b-323b-4d02-b7c9-a683e48e6734:2026-09-26T18:17:52.243Z` |
| 꽃도니 | `cafe` | `grill` | `review:public_data:aeda45d5-e21a-4b76-971c-6d4af318d8a6:2026-09-22T18:17:15.695Z` |
| 마장동김씨첨단점 | `cafe` | `grill` | `review:public_data:c00ae8b9-d0c1-4353-bc45-ab7b69530208:2026-09-23T18:17:16.332Z` |
| 정돈 | `cafe` | `grill` | `review:public_data:593d6371-be2d-45d8-b5c2-8caaf2d8b002:2026-09-14T18:17:40.431Z` |
| 서울깍두기(전남대점) | `cafe` | `gukbap-detail` | `review:public_data:71a51648-c8d0-49f7-9944-887ffffc0661:2026-09-05T18:17:18.740Z` |
| 서울깍두기(봉선점) | `grill` | `gukbap-detail` | `review:public_data:c454ce1e-e75d-43fa-982e-e487d8e33451:2026-09-02T18:17:05.134Z` |
| 하이킹 광주첨단점 | `korean-general` | `cocktail-bar` | `review:public_data:611239da-ee4f-4e65-a789-caa0229dac7c:2026-09-02T18:17:05.134Z` |
| 무등콩물 | `cafe` | `korean-general` | `review:public_data:b0404c28-1aa9-4051-bb3a-7be4c9a1aa36:2026-09-18T18:17:10.872Z` |

## 검수 제외 2건

제외는 `excludePlaceReviewItems` application function만 사용하고 `PLACE_REVIEW_EXCLUDE` 감사 로그를 남긴다.

| 장소 | work item | 사유 |
|---|---|---|
| 아쿠아시티여탕매점 | `review:public_data:17209528-9606-497f-aa79-a16cd31f34ae:2026-11-09T18:32:56.386Z` | 운영 상호가 방문 식당 또는 카페가 아니라 목욕장 매점 또는 PC 이용 공간의 부속 판매 시설임을 나타내므로 공개 장소 검수 대상에서 제외합니다. |
| 아이센스블랙라벨pc존광주첨단점 | `review:public_data:cf1afea9-f926-44f4-83a0-da785b228c61:2026-10-06T18:17:49.895Z` | 운영 상호가 방문 식당 또는 카페가 아니라 목욕장 매점 또는 PC 이용 공간의 부속 판매 시설임을 나타내므로 공개 장소 검수 대상에서 제외합니다. |

## 공개 범위

- 원본 486건
- 중복 검토 2건 제외: 라멘키노리, 키리라멘
- 비음식 제외 2건 제외
- 최대 공개 후보 482건
- 실제 실행에서는 각 건이 `FINAL_APPROVAL/ACTIVE`, unclaimed, source link 없음, license OPEN, identity 일치, 현재 selected category가 overlay 적용 후 기대 category와 일치할 때만 공개한다.
- 중복 검토 2건은 이번에 공개하지 않고 별도 `LINK_EXISTING`/`MERGE`/`DISTINCT` 판단이 필요하다.

## 실행 방법과 중단 조건

1. overlay 정정·제외 runner를 dry-run으로 확인한다.
2. `LINK_CATEGORY_WRITE=1`로 정정·제외만 실행하고 모든 감사 및 상태를 검증한다.
3. 공개 runner dry-run으로 후보 상태를 확인한다.
4. 첫 25건 canary만 공개하고 라이브 상세 페이지와 공개 수를 확인한다.
5. canary 오류가 없으면 나머지 범위를 같은 runner로 진행한다. 이미 공개된 건은 source link와 완료 상태를 확인해 건너뛴다.
6. 다음 중 하나라도 발생하면 즉시 중단하고 남은 건을 공개하지 않는다.
   - identity/category/license precondition mismatch
   - operation prepare 또는 commit 검증 실패
   - source link 중복
   - 라이브 공개 페이지 회귀
   - D1 또는 Cloudflare transient error가 반복되어 상태 판별이 어려운 경우

## rollback

공개는 장소별 기존 `preparePlaceAdminOperation` + `commitPlaceAdminOperation` 명령을 사용한다. 잘못 공개된 개별 장소는 동일한 감사 운영 경로의 RECALL 명령으로 비공개할 수 있다. 대량 오류가 확인되면 추가 공개를 중단하고 영향 받은 operation id와 place id를 먼저 고정한 뒤 개별 recall한다. 검수 상태나 감사 로그는 삭제하지 않는다.

## 금지 사항

- raw SQL로 `selected_category_id`, 상태, source link, license 승인을 직접 변경하지 않는다.
- NAVER API 호출 또는 quota 상태를 변경하지 않는다.
- Instagram 사진 파일을 복사하거나 R2에 재호스팅하지 않는다.
- 외부 API를 호출하지 않는다.
- duplicate review 2건을 이번 계획으로 공개하지 않는다.

## 검증 기준

- 카테고리 정정 40건의 selected category가 overlay와 일치
- `PLACE_REVIEW_CATEGORY_CORRECTED` 40건
- 제외 2건의 status `EXCLUDED`, hold code `LINK_NON_FOOD_OVERLAY`
- `PLACE_REVIEW_EXCLUDE` 2건
- 공개 성공 건만 status `COMPLETED`, place `PUBLISHED`, source link 1개, `PLACE_REVIEW_PUBLISH`와 `ADMIN_OPERATION_COMMITTED` 각 1건
- duplicate 2건과 제외 2건은 공개되지 않음
- canary 후 `/`, `/places`, 대표 신규 상세가 익명 200
