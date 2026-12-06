# CREATE 잔여 exact-evidence 최종 공개 운영 계획

날짜: 2026-12-06
담당: code-admin 운영 실행

## 승인 범위

PR #624에서 검수를 마친 CREATE exact-evidence 245건 중 `FINAL_APPROVAL/ACTIVE` 241건만 공개한다.

- 근거 manifest SHA-256: `50ce9b01b0199c69d5d84e41e4555009fc2f614da474db6069dc58eaaae94ce8`
- 공개 대상: `FINAL_APPROVAL/ACTIVE` 241건
- 제외: `DUPLICATE_REVIEW/ACTIVE` 4건
- 각 건은 기존 `preparePlaceAdminOperation` + `commitPlaceAdminOperation` 개별 확인 경로만 사용한다.

## 실행 조건

각 항목은 실행 직전 다음을 만족해야 한다.

1. work item이 `FINAL_APPROVAL/ACTIVE`이고 manifest의 ID·place ID와 일치한다.
2. 장소가 `DRAFT`이고 상호·주소·좌표가 manifest와 같다.
3. selected category가 intake category slug에 해당하는 active terminal category다.
4. 중복 후보가 열려 있지 않다.
5. 이미 완료된 항목은 결과를 검증하고 건너뛴다.

## 중단 조건과 rollback

- identity/category/duplicate 상태 불일치, operation prepare·commit 검증 실패, 연속 오류가 발생하면 중단한다.
- 잘못 공개된 개별 장소는 같은 감사 운영 경로의 RECALL 명령으로 비공개한다.
- 검수 상태나 감사 로그는 삭제하지 않는다.

## 금지 사항

- raw SQL로 상태·source link·license 승인을 직접 변경하지 않는다.
- NAVER API 호출 또는 quota 상태를 변경하지 않는다.
- 사진 파일 복사, R2 업로드, 외부 API 호출을 하지 않는다.
- duplicate review 4건을 공개하지 않는다.

## 검증

- 공개 성공 건만 `COMPLETED`, 장소 `PUBLISHED`, operation commit 1건씩
- duplicate 4건은 공개되지 않음
- `PUBLISHED` 수와 source link/audit 상태를 비공개 증거 파일로 남김
