# 2026-12-07 category recall final activation

## 상태

`ACCEPTED` — 이 Pull Request가 병합되면 아래 3건의 production 검수 완료와 공개 실행이 승인된다.

## 승인 범위

대상은 `CATEGORY_RECALL` source kind의 active work item 3건뿐이다.

| place | work item | 현재 stage | category |
| --- | --- | --- | --- |
| 신금식당 | `category-recall:44f19d29-b0bb-4553-985a-af7c658d332e` | `FINAL_APPROVAL` | `cat-gukbap` |
| 8000냥 베트남쌀국수 | `category-recall:6db37e56-14bf-4080-94f5-f1d12402fe02` | `FINAL_APPROVAL` | `cat-vietnamese` |
| 어반레시피 | `category-recall:fd1fedf1-5bc0-4ecb-ac09-c001cd04f4c8` | `CATEGORY_CONFIRMATION` | `cat-pasta` 선택 예정 |

실행은 감사된 application function과 place-admin operation만 사용한다.

1. 정확한 work item, place identity, `CATEGORY_RECALL`, version, 미점유 상태를 검증한다.
2. 장소별 외부 영업 근거를 reason으로 남긴 `confirmLocalDiningReview`를 기록한다.
3. `어반레시피`만 `confirmReviewItemCategories`로 terminal category `cat-pasta`를 선택하고 confident advance를 허용한다.
4. 각 항목이 `FINAL_APPROVAL/ACTIVE`와 예상 category에 도달한 것을 다시 확인한 뒤 `preparePlaceAdminOperation` + `commitPlaceAdminOperation`으로 공개한다.
5. 첫 오류에서 중단하고 임시 session/assurance는 종료 시 즉시 만료한다.

raw SQL로 도메인 상태를 바꾸지 않는다. 외부 API 호출, NAVER/Kakao quota 소비, 사진 파일 복사, R2 업로드, registry 변경은 없다.

## 근거

- `신금식당`: 공공 인허가 원본의 동일 상호·주소·영업 상태와 현장 영업 정보를 대조했다. 국밥 중심 한식으로 기존 `cat-gukbap`을 유지한다.
- `8000냥 베트남쌀국수`: 공공 인허가 원본의 외국음식전문점 업태, 동일 상호·주소·영업 상태를 대조했다. 기존 `cat-vietnamese`를 유지한다.
- `어반레시피`: 식신·다이닝코드의 동일 상호·주소·이탈리안 메뉴와 2026년 11월 방문 후기를 대조했다. 대표 메뉴가 파스타·뇨끼·피자이므로 `cat-pasta`를 선택한다.

외부 근거 URL은 manifest에만 기록하고 production에는 저장하지 않는다. production 감사 reason에는 개인정보와 비밀값이 없다.

## manifest와 dry-run

- manifest: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/category-recall-final-manifest-20261207.json`
- SHA-256: `80f7a02913ce0697f8416ed483bd1c9466e17b70e977cce10b1df699e876cc40`
- runner: `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/execute-category-recall-final.mts`
- dry-run 결과: 3건 모두 `DRY_RUN_PUBLISH`, 오류 0건
- dry-run 시 production 상태: `FINAL_APPROVAL/ACTIVE` 2건, `CATEGORY_CONFIRMATION/ACTIVE` 1건, 장소 3곳 모두 `HIDDEN`

## 검증과 rollback

실행 후 아래를 확인한다.

- work item 3/3 `COMPLETED`
- 장소 3/3 `PUBLISHED`
- `PLACE_REVIEW_CONFIRM_LOCAL_DINING` 3건
- `PLACE_REVIEW_CATEGORY_CONFIRMED` 1건
- `PLACE_REVIEW_PUBLISH` 3건
- `ADMIN_OPERATION_COMMITTED` 3건
- 임시 session/assurance 만료
- 대표 공개 상세와 `/places` HTTP 200

rollback은 자동 삭제가 아니라 감사된 `RECALL` operation PR로만 수행한다.

#### Test plan

- [x] category recall runner dry-run: 3/3 `DRY_RUN_PUBLISH`, errors 0
- [ ] CI checks pass
- [ ] 병합 후 production 실행 결과와 감사 로그 검증
