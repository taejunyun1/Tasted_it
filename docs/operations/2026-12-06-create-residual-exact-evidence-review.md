# CREATE 잔여 exact 인허가 증거 검수 실행 계획

날짜: 2026-12-06
담당: code-admin 운영 실행

## 승인 범위

B17 NAVER quota HOLD를 우회하지 않고, 공식 인허가 원본의 상호와 기준 주소가 Instagram intake subject와 정확히 일치하는 CREATE 잔여 검수 항목 245건만 기존 수동 증거 경로로 진행한다.

- manifest SHA-256: `50ce9b01b0199c69d5d84e41e4555009fc2f614da474db6069dc58eaaae94ce8`
- 대상: `NAVER_VERIFICATION/ACTIVE` 245건
- 지역: GWANGJU 212건, JEONNAM 33건
- 종류: DINING 164건, CAFE 81건
- 최대 도달 단계: `FINAL_APPROVAL/ACTIVE`
- 장소 공개: 없음

로컬 비공개 manifest:

`/Users/jaysong/Downloads/instagram_place_intake_build_20261205/create-residual-exact-evidence-manifest.json`

## 포함 조건

각 항목은 실행 직전 다음을 모두 만족해야 한다.

1. production `place_intake_review_links.mode='CREATE'`이고 work item이 `NAVER_VERIFICATION/ACTIVE`다.
2. manifest의 work item ID, place ID, 기대 stage version, 상호, 기준 주소, 좌표, 인허가 ID, Instagram 원문이 현재 production 값과 같다.
3. 공식 인허가 CSV에 동일 인허가 ID가 있고 상호가 공백·쉼표를 제거해 정확히 같다.
4. 공식 인허가 CSV의 도로명주소 또는 지번주소가 층·호·괄호 표기를 제거한 기준 주소와 같다.
5. 인허가 상태가 `영업/정상`이다.
6. 기준 주소가 GWANGJU 또는 JEONNAM launch region이다.
7. 현재 장소 초안의 상호·주소·좌표가 intake subject와 같다.

## 제외 범위

- 상호가 인허가 원본과 다른 162건: 이번 범위에서 제외하고 별도 보강 증거 검토가 필요하다.
- JEONBUK 12건: launch region 밖 운영 결정이 필요하므로 제외한다.
- 중복 판정을 마친 `FINAL_APPROVAL` 7건과 `빵빵식육식당` 등 duplicate/merge 실행: 별도 범위다.
- LINK 잔여 검수와 NAVER quota 해제: 별도 범위다.

## 실행 작업

배포 없이 기존 application function만 사용한다.

1. `confirmLocalDiningReview`로 dine-in 검토를 확인한다.
2. `approveManualReviewEvidence`로 NAVER 호출 없는 수동 증거 확인을 기록한다. 사유에는 공식 인허가 ID와 Instagram 원문 일치를 적는다.
3. `confirmReviewItemCategories`로 intake category slug에 해당하는 active leaf category를 확인한다.
4. 기존 confident advance가 허용하는 경우에만 `DUPLICATE_REVIEW`와 `FINAL_APPROVAL`까지 진행한다. 중복 후보·제외 규칙·dining 재판단이 있으면 자동으로 멈춘다.

actor는 감사상 `code-admin`으로 기록한다. 직접 SQL로 gate를 우회하지 않는다. 외부 API 호출, 사진 복사, R2 업로드, 장소 공개, 운영 알림 해결, NAVER quota row 변경은 없다.

## 중단 조건과 rollback

- manifest 해시 불일치, production identity/stage 불일치, 인허가 원본 불일치, 예상 외 공개 상태가 발생하면 즉시 중단한다.
- 각 항목은 독립적으로 처리하며 오류 항목만 skipped로 남긴다.
- 감사된 검수 전이를 raw SQL로 되돌리지 않는다. 잘못 확인된 항목은 공개하지 않은 상태에서 기존 hold/exclude 운영 경로로 보정한다.
- `FINAL_APPROVAL` 도달은 공개가 아니다. 공개는 별도 PR 승인이 필요하다.

## 검증

실행 후 비공개 증거 파일에 다음을 남긴다.

- 처리 대상 수, dine-in 확인 수, manual evidence 수, category 확인 수
- stage별 최종 분포와 skipped 코드 분포
- 감사 로그 action별 건수
- `PUBLISHED`로 바뀐 대상 장소 0건
- 대상 외 CREATE/LINK 검수 항목 변경 0건
