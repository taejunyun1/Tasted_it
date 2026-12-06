# 2026-12-06 Instagram intake FINAL_APPROVAL 공개 승인

상태: PR 병합 시 production 실행 승인

## 배경

#596의 비공개 staging과 #599의 검수 진행으로 Instagram intake 일부 항목이 `FINAL_APPROVAL`에 도달했다. 이 단계는 자동화하지 않는 공개 승인 단계이므로, 이 문서가 포함된 PR의 병합만 실행 승인으로 사용한다.

## 승인 범위

- 대상 환경: production Worker/D1 `retaste-production`
- 대상: #596에서 고정한 16개 배치에 연결된 `place_review_work_items` 중 실행 시점에 `ACTIVE`, `FINAL_APPROVAL`, 미점유인 항목
- 최대 건수: 200건
- 실행 방식: 각 항목마다 `preparePlaceAdminOperation`으로 스냅샷과 영향도를 고정한 뒤 `commitPlaceAdminOperation`으로 개별 커밋한다.
- actor: 기존 운영 승인 actor `code-admin`
- 세션: 실행 시 임의 session id를 만들고 `admin_session_assurances`를 부여하며, 실행 직후 둘 다 만료시킨다. 비밀번호나 쿠키를 외부에 기록하지 않는다.
- 사유 문구: `2026-12-06 정식 오픈 배치: FINAL_APPROVAL 항목 공개 승인`

## 하지 않는 일

- `FINAL_APPROVAL`이 아닌 항목 강제 진행
- dine-in, 중복, NAVER 확인 필요 항목의 수동 사실 판단
- 직접 `UPDATE places` 또는 gate 우회 SQL
- 사진 파일 복사, R2 업로드, 외부 API 호출
- 체인점, 좌표/지역/카테고리/중복 검증 실패 항목의 강제 공개

## 중단 조건

- 인증·권한·최근 인증 검증 실패
- 같은 오류가 연속 3건 발생
- D1 batch/commit 오류
- 영향도 digest mismatch 또는 작업 버전 충돌
- 신규 operational alert 또는 공개 경로 5xx

개별 항목이 `PLACE_ADMIN_NOT_ELIGIBLE` 등으로 실패하면 그 항목만 `ACTIVE/FINAL_APPROVAL`에 남기고 다음 항목을 검사한다.

## 실행 후 검증

1. `PLACE_REVIEW_PUBLISH`와 `ADMIN_OPERATION_COMMITTED` 감사 수 확인
2. intake 연결 장소의 `PUBLISHED` 수와 16개 배치 단계 분포 확인
3. 공개된 대표 장소 상세가 익명 200인지 확인
4. `/places` 공개 목록과 홈이 200인지 확인
5. 실행 전후 사진 object 수와 R2 쓰기가 없는지 확인
6. 결과를 Issue와 wiki에 기록

## rollback

개별 공개는 기존 `RECALL` 운영 명령으로 회수한다. 회수도 prepare/commit과 영향도 확인을 거친다. 이미 생성된 감사 로그와 operation receipt는 삭제하지 않는다.
