# CREATE intake 대체 증거 검수 실행 계획

2026-12-06 · 상태 **GO after merge** · 담당 Jay/Devin

## 목적과 범위

B17 NAVER quota HOLD를 우회하지 않고, 이미 확보한 공식 인허가 원본과 사용자 제공 Instagram 원문이 정확히 일치하는 CREATE intake 검수 항목만 기존 수동 증거 경로로 진행한다. 이 계획은 NAVER API를 호출하지 않고, quota anchor나 legacy 카운터를 변경하지 않으며, 장소를 공개하지 않는다.

승인 대상은 로컬 비공개 manifest `create-alternate-evidence-manifest.json`의 고정 248건이다.

- manifest SHA-256: `721fdb9adb0426b4be9efc886fefaaedf48f9ca2a4d086dd223587470998967d`
- 대상 단계: `NAVER_VERIFICATION` ACTIVE → 최대 `FINAL_APPROVAL` ACTIVE
- 공개 실행: 없음. `FINAL_APPROVAL`에서 중지한다.
- 대상 외 CREATE 419건과 LINK 506건: 변경하지 않는다.

## 포함 조건

각 항목은 실행 직전 다시 다음 조건을 모두 만족해야 한다.

1. production `place_intake_review_links.mode='CREATE'`이고 work item이 `NAVER_VERIFICATION`/`ACTIVE`다.
2. manifest의 work item ID, place ID, 기대 stage version, 상호, 기준 주소, 인허가 ID, Instagram 원문, primary category가 현재 production 값과 같다.
3. 공식 인허가 원본에 동일 인허가 ID가 있고 상호·기준 주소·좌표가 production subject와 일치한다.
4. 인허가 상태가 영업/정상이고 업태가 음식 서비스 계열이다.
5. 통합 Instagram 원본 행이 같은 원문 URL과 인허가 ID를 가지며 `인허가상 영업`이다.
7. 기준 주소가 GWANGJU/JEONNAM launch region(`광주`, `전남`, `전라남도`, `전남광주통합특별시` 시작)에 속한다. launch region 밖 주소는 제외한다.
6. 현재 장소 초안의 상호·주소·좌표와 primary category가 intake subject/category와 같다.

하나라도 다르면 그 항목은 건너뛴다. 누락을 맞추기 위해 production 값을 수정하지 않는다.

## 실행 작업

배포 없이 기존 애플리케이션 함수만 사용한다.

1. `confirmLocalDiningReview`로 대상 항목의 dine-in 검토를 확인한다. 사유에는 인허가 ID와 Instagram 원문 대조 사실을 적는다.
2. `approveManualReviewEvidence`로 NAVER 호출 없는 수동 증거 확인을 기록한다. 사유에는 quota HOLD 우회가 아니라 공식 인허가/Instagram 원문 일치를 근거로 했음을 적는다.
3. `confirmReviewItemCategories`로 production draft에 이미 연결된 primary category와 동일한 leaf category를 확인한다.
4. 기존 confident advance가 허용하는 경우에만 `DUPLICATE_REVIEW`와 `FINAL_APPROVAL`까지 진행한다. 중복 후보·제외 규칙·dining 재판단이 있으면 자동으로 멈춘다.

actor는 감사상 `code-admin`으로 기록한다. 직접 SQL로 gate를 우회하지 않는다. 외부 API 호출, 사진 복사, R2 업로드, 장소 공개, 운영 알림 해결, NAVER quota row 변경은 없다.

## 중단 조건과 rollback

- manifest 해시 불일치, production identity/stage 불일치, 인허가 원본 불일치, 한 항목이라도 예상 외 공개 상태가 발생하면 즉시 중단한다.
- 각 항목은 독립적으로 처리하며 오류 항목만 skipped로 남긴다.
- 이 작업은 감사된 검수 전이를 되돌리는 raw SQL rollback을 하지 않는다. 잘못 확인된 항목이 발견되면 공개하지 않은 상태에서 기존 hold/exclude 운영 경로로 correction한다.
- `FINAL_APPROVAL` 도달 자체는 공개가 아니다. 공개는 별도 PR 승인이 필요하다.

## 검증

실행 후 다음을 production D1에서 확인하고 비공개 증거 파일로 남긴다.

- 처리 대상 수, dine-in 확인 수, manual NAVER evidence 수, category 확인 수
- stage별 최종 분포와 skipped 코드 분포
- 감사 로그 action별 건수
- `PUBLISHED`로 바뀐 대상 장소 0건
- R2 object/사진 파일/외부 API 호출 0건
- 대상 외 CREATE/LINK 검수 항목 변경 0건

## 비용·개인정보 영향

- NAVER API 호출 0, 유료 외부 비용 0
- 새로운 개인정보 수집 0
- 기존 사업자 공개 정보와 사용자 제공 Instagram URL만 기존 검수 근거로 사용
- 공개 화면 변화 없음
