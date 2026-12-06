# LINK intake 대체 증거 검수 실행 계획

2026-12-06 · 상태 **GO after merge** · 담당 Jay/Devin

## 목적과 범위

B17 NAVER quota HOLD를 우회하지 않고, 공식 인허가 원본과 사용자 제공 Instagram 원문이 서로 독립적으로 같은 장소를 확인해 주는 LINK intake 검수 항목만 기존 수동 증거 경로로 진행한다. 이 계획은 NAVER API를 호출하지 않고, quota anchor나 legacy 카운터를 변경하지 않으며, 장소를 공개하지 않는다.

승인 대상은 로컬 비공개 manifest `link-alternate-evidence-manifest.json`의 고정 486건이다.

- manifest SHA-256: `4415394465a07b456763548cd634766454783b5300bca94c6c96e6fa729b64e6`
- 대상 단계: `NAVER_VERIFICATION` ACTIVE → 최대 `FINAL_APPROVAL` ACTIVE
- 공개 실행: 없음. `FINAL_APPROVAL`에서 중지한다.
- strict identity 검증에 실패한 LINK 20건과 대상 외 CREATE 검수 항목: 변경하지 않는다.

## 포함 조건

각 항목은 실행 직전 다시 다음 조건을 모두 만족해야 한다.

1. production `place_intake_review_links.mode='LINK'`이고 work item이 `NAVER_VERIFICATION`/`ACTIVE`이며 claim token이 없다.
2. manifest의 work item ID, 기대 stage version, business license ID, 인허가 ID, 상호, 기준 주소, 좌표, Instagram 원문, 선택 category가 현재 production 값과 같다.
3. intake entry가 `CANDIDATE`이며 kind가 `DINING` 또는 `CAFE`이고 launch region 안에 있다.
4. business license가 `OPEN`/`PENDING`이고 active exclusion이 없으며 기존 `place_source_links`가 없다.
5. 공식 인허가 원본에 동일 인허가 ID가 있고 상호·기준 주소·좌표가 production subject/license와 일치하며 인허가 상태가 영업/정상이다.
6. 통합 Instagram 원본 행이 `인허가상 영업`이고 상호와 주소가 production license와 독립적으로 양립한다. intake 정규화 과정에서 만들어진 `permitIds` 링크만으로는 포함하지 않는다.
7. 선택 category는 production active terminal leaf다. 상호에 나타난 정확한 음식 증거를 우선하고, 그다음 인허가 업태와 사용자 원본의 업종·메뉴 증거를 사용한다. 구체 분류가 애매하면 틀린 세부 분류를 만들지 않고 `korean-general`, `japanese-general`, `western-general`, `chinese-dish`, `cafe`, `bakery-detail` 같은 상위 leaf로 conservative하게 둔다.

하나라도 다르면 그 항목은 건너뛴다. 누락을 맞추기 위해 production 값을 수정하지 않는다.

## 실행 작업

배포 없이 기존 애플리케이션 함수만 사용한다.

1. `approveManualReviewEvidence`로 NAVER 호출 없는 수동 증거 확인을 기록한다. 사유에는 quota HOLD 우회가 아니라 공식 인허가 원본과 Instagram 원문의 독립적 일치를 근거로 했음을 적는다.
2. `confirmReviewItemCategories`로 manifest의 terminal leaf category를 확인한다. category 사유에는 사용한 증거 종류와 conservative fallback 여부를 적는다.
3. 기존 confident advance가 허용하는 경우에만 `DUPLICATE_REVIEW`와 `FINAL_APPROVAL`까지 진행한다. 중복 후보·제외 규칙·dining 재판단이 있으면 자동으로 멈춘다.

LINK 항목은 `GENERAL_RESTAURANT`, `REST_CAFE`, `BAKERY` 인허가 원천 자체가 positive dine-in 증거이므로 별도 `confirmLocalDiningReview`를 실행하지 않는다. actor는 감사상 `code-admin`으로 기록한다. 직접 SQL로 gate를 우회하지 않는다. 외부 API 호출, 사진 복사, R2 업로드, 장소 공개, 운영 알림 해결, NAVER quota row 변경은 없다.

## 중단 조건과 rollback

- manifest 해시 불일치, production identity/stage 불일치, 인허가 원본 불일치, 기존 source link 발견, 한 항목이라도 예상 외 공개 상태가 발생하면 즉시 중단한다.
- 각 항목은 독립적으로 처리하며 오류 항목만 skipped로 남긴다.
- 이 작업은 감사된 검수 전이를 되돌리는 raw SQL rollback을 하지 않는다. 잘못 확인된 항목이 발견되면 공개하지 않은 상태에서 기존 hold/exclude 운영 경로로 correction한다.
- `FINAL_APPROVAL` 도달 자체는 공개가 아니다. 공개는 별도 PR 승인이 필요하다.

## 검증

실행 후 다음을 production D1에서 확인하고 비공개 증거 파일로 남긴다.

- 처리 대상 수, manual NAVER evidence 수, category 확인 수
- stage별 최종 분포와 skipped 코드 분포
- 감사 로그 action별 건수
- `PUBLISHED`로 바뀐 대상 business license/place 0건
- R2 object/사진 파일/외부 API 호출 0건
- 대상 외 CREATE/LINK 검수 항목 변경 0건

## 비용·개인정보 영향

- NAVER API 호출 0, 유료 외부 비용 0
- 새로운 개인정보 수집 0
- 기존 사업자 공개 정보와 사용자 제공 Instagram URL만 기존 검수 근거로 사용
- 공개 화면 변화 없음
