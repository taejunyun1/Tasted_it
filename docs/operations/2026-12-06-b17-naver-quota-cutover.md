# B17 NAVER quota cutover 운영 실행 계획

2026-12-06 · 상태: **실행 승인 요청** · 대상: production `NAVER_LOCAL_SEARCH` quota anchor 1행

## 배경

`0053_provider_usage`는 이미 production에 적용됐고, `NAVER_LOCAL_SEARCH` anchor는 `2026-12-06`에 생성됐다. 그러나 `cutover_verified_at`, `ready_after_utc_day`, `cutover_receipt_ref`가 NULL이므로 현재 신규 원자 quota는 HOLD다. 이 문서는 HOLD를 임의 SQL로 해제하는 것이 아니라, 남은 legacy `RUNNING` 두 행의 위험을 명시적으로 평가하고 기존 검토용 `buildB17ProviderCutoverSql` 경로로 전환하는 한정 운영 계획이다.

## 대상 legacy RUNNING 행

- `4a29508b-2fe9-4a50-a77e-53f92b5864c7` — `2026-09-08T18:27:59.965Z` 시작, scanned 0, API calls 0
- `2b62eda1-1ecc-46bf-843b-bdbf91a156a0` — `2026-11-18T18:32:43.017Z` 시작, scanned 0, API calls 0

두 시작 시점의 NAVER adapter 코드는 모두 `f8613c160d594184df665804195e29a2f90fc192`이며, outbound NAVER fetch마다 4초 hard abort를 적용한다. batch 상한은 25다. 따라서 실제로 시작된 외부 요청은 수개월 전에 종료됐어야 한다. Cloudflare가 모든 historical invocation 종료를 exhaustive하게 증명하는 API를 제공하지 않는다는 기존 판단은 유지한다. 이번 결정은 그것을 절대 종료 증명으로 재해석하지 않고, **호출이 시작되지 않았거나 이미 시간 초과로 끝난 상태에서 남은 이론적 재개 위험이 행당 최대 25회로 제한된다는 bounded risk acceptance**다.

고정된 증거 SHA-256:

`51a5df1b19b4923a0fc3f506e8352021f7df3dad92ba0eecdfec196db5878bc8`


## Worker version 식별 해석

전환 SQL에 기록하는 `previousWorkerVersion`/`nextWorkerVersion`은 원래 B17 migration이 적용된 시점의 배포를 소급해 확정했다는 뜻이 아니다. Cloudflare의 현재 조회 범위에서는 그 시점의 정확한 버전을 exhaustive하게 복원할 수 없으므로, 이번 수동 cutover 실행 경계의 실제 버전인 `ad31aac4-3c4a-4cee-a953-1b1331580198`과 `f3415c22-16c9-4b40-95fb-c792ac34aa71`을 사용한다. 이 두 값은 legacy invocation 종료 증명으로 사용하지 않고, 이번 운영 변경이 어느 현행 배포 경계에서 수행됐는지 식별하는 운영 증거로만 사용한다.

## 승인 요청 범위

이 PR 병합은 아래 순서의 production 운영 변경만 승인한다.

1. 위 두 legacy `RUNNING` 행만 `FAILED`로 종료 표시한다.
   - `finished_at`은 실행 시각, `error_code`는 `ORPHANED_LEGACY_INVOCATION`
   - `scanned_count`, `api_call_count`, 시작 시각, 요청 한도 등 다른 필드는 바꾸지 않는다.
   - 이 조치는 공급자 호출이나 검수 결과를 다시 실행하지 않는다.
   - 두 행의 before state와 closure 결정은 `B17_LEGACY_RUN_CLOSE` 감사 로그 1건에 함께 기록한다.
2. 지정 운영 계정 `code-admin`과 이번 실행에만 사용하는 단기 session으로 기존 `buildB17ProviderCutoverSql`을 사용해 anchor 전체 snapshot을 고정한다.
   - 변경 열은 `cutover_verified_at`, `ready_after_utc_day`, `cutover_receipt_ref` 세 개뿐이다.
   - 카운터, baseline, anchor일, 상태, 한도는 바꾸지 않는다.
   - install/apply/cleanup SQL은 비공개 0600 파일로만 다루고 저장소·PR·위키에 올리지 않는다.
3. cutover apply는 trigger 안에서 현재 verified ADMIN과 유효 세션, 전체 snapshot, RUNNING 0건을 다시 검사한다.
4. 성공·실패와 관계없이 두 trigger를 제거하고 잔존 0건을 확인한다.
5. 작업에 사용한 임시 세션은 즉시 만료한다.
6. 실제 NAVER 호출은 `ready_after_utc_day` 전에는 실행하지 않는다.

## 중단 조건과 rollback

- RUNNING 행이 추가로 보이면 중단한다.
- anchor snapshot이 고정값과 다르면 trigger가 전체를 rollback한다.
- apply 실패 시 HOLD를 유지하고 cleanup만 수행한다.
- 이미 기록된 legacy run 상태 변경은 감사 가능한 운영 정정이며 삭제하지 않는다. cutover 자체는 적용 전까지 아무 데이터도 바꾸지 않으므로 SQL을 실행하지 않으면 된다.

## 실행 후 검증

- `provider_daily_quotas` anchor 1행에만 세 개의 전환 열이 채워졌는지 확인한다.
- 다른 quota row와 counter가 변하지 않았는지 확인한다.
- `B17_PROVIDER_CUTOVER` 감사 1건을 확인한다.
- `b17_provider_*` trigger 잔존 0건을 확인한다.
- RUNNING NAVER 작업 0건을 확인한다.
- `ready_after_utc_day` 이전에는 quota HOLD가 유지되는지 확인한다.
- `ready_after_utc_day` 이후 첫 내부 검수는 최대 1건만 smoke로 실행하고 예약·전송·정산이 원자적으로 기록되는지 확인한다.

## 남은 위험

이 결정은 Cloudflare의 절대 종료 증명을 대신하지 않는다. 이론적으로 구버전 invocation이 재개된다면 atomic accounting 밖에서 행당 최대 25회의 호출이 발생할 수 있다. 발생 가능성은 수개월 경과, scanned/API calls 0, 4초 hard abort라는 사실로 매우 낮고 상한이 제한되지만 0은 아니다. 이 잔여 위험을 명시적으로 수용하는 것이 이 운영 변경의 핵심 판단이다.
