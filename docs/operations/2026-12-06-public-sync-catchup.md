# 공공데이터 backlog controlled catch-up 실행 계획

2026-12-06 · Issue #634 · 상태: **실행 승인 요청**

## 배경

`REST_CAFE`를 포함한 공공데이터 sync backlog는 기존 하루 1회 maintenance cron과 batch당 최대 5페이지 구조만으로는 해소할 수 없다. 최근 실패는 공공데이터 원천의 `PUBLIC_DATA_HTTP_522`, `PUBLIC_DATA_HTTP_504`가 반복된 것이므로, backlog를 빠르게 읽는 것과 외부 5xx에 대한 보호를 분리해야 한다.

## 변경 범위

- 내부 운영 endpoint `POST /internal/public-sync-catchup`을 추가한다.
- 인증은 기존 `INTERNAL_OPS_TOKEN`과 `x-internal-ops-token` header를 사용한다. 토큰 값은 저장소·PR·위키에 기록하지 않는다.
- 요청 범위는 하나의 `sourceType`/`addressField`다. 기본은 기존 run을 이어서 처리하며, 명시적으로 `restartExhausted: true`를 보낸 경우에만 retry limit에 도달한 `FAILED` run을 취소하고 page 1부터 새 run을 시작한다. 진행 위치를 보존해야 할 때는 `continueExhausted: true`를 명시해 retry counter만 0으로 되돌리고 기존 `nextPage`에서 이어간다. lease가 만료된 interrupted `RUNNING`도 같은 명시 플래그로만 이어간다. 두 플래그는 함께 쓰지 않는다. 이 재시작은 기존 인허가 row를 삭제하지 않고 기존 sync upsert로 다시 대조한다.
- 한 번의 HTTP 요청은 최대 3 batch, batch당 최대 5페이지로 제한한다. 즉 한 번에 최대 15페이지다.
- batch는 항상 순차 실행한다. endpoint를 동시에 호출해도 기존 D1 lease와 같은 scope 중복 방지 fence가 실제 sync를 하나만 claim한다.
- 모든 요청은 Worker 내부의 `DATA_GO_KR_SERVICE_KEY`를 사용한다. 호출자가 service key를 보내거나 볼 수 없게 한다.
- 공공데이터 5xx/네트워크 재시도 사이에 1초·3초 backoff를 추가한다. 마지막 실패 후에는 catch-up을 즉시 중단한다.
- 실행 결과는 `PUBLIC_SYNC_CATCHUP` 감사 로그에 source, 페이지·건수, 중단 사유, run 상태만 기록한다. service key와 응답 원문은 기록하지 않는다.

## 실행 방법

production 배포 후 운영자는 한 번에 한 scope만 직렬로 실행한다.

```sh
curl -X POST "$APP_BASE_URL/internal/public-sync-catchup" \
  -H "x-internal-ops-token: $INTERNAL_OPS_TOKEN" \
  -H "content-type: application/json" \
  --data '{"sourceType":"REST_CAFE","addressField":"LOTNO_ADDR","maxPages":5,"batchCount":1}'
```

첫 실행은 `batchCount=1` smoke로 제한한다. 응답이 `ok=true`이고 upstream 오류가 없을 때만 같은 scope에 대해 `batchCount`를 최대 3까지 늘린다. `PUBLIC_DATA_HTTP_5xx` 또는 `stopReason=FAILED`가 보이면 최소 15분 후 한 번만 재시도한다. 자동 반복 loop이나 병렬 호출은 하지 않는다. retry limit이 이미 소진된 scope는 운영자가 진행 위치를 버릴지 보존할지 명시해야 한다. 처음부터 대조할 때만 `restartExhausted: true`, 기존 `nextPage`를 보존할 때만 `continueExhausted: true`를 사용한다. 이 보존 경로는 retry limit에 도달한 `FAILED`와 lease가 만료된 interrupted `RUNNING`에만 적용한다. 이 플래그 없이 retry counter를 직접 수정하지 않는다.

## 중단 조건과 rollback

- `CLAIM_LOST`, `FAILED`, 예상치 못한 5xx, D1 write 오류가 있으면 즉시 중단한다.
- 기능 자체는 endpoint를 호출하지 않으면 실행되지 않는다. 배포 rollback이 필요하면 이전 Worker 버전으로 되돌리면 된다.
- 이미 커밋된 공공데이터 인허가 row는 기존 sync와 동일하게 보존한다. 삭제하거나 덮어쓰지 않는다.
- 내부 토큰 노출이 의심되면 `INTERNAL_OPS_TOKEN`을 교체하고 새 Worker를 배포한다.

## 검증

- controlled catch-up integration test: batch 순차 실행, 완료 중단, 5xx backoff, 실패 중단, endpoint 인증·payload 검증
- 기존 public sync integration regression
- typecheck

## 남은 위험

공공데이터 원천이 계속 5xx를 반환하면 backlog는 해소되지 않는다. 이 변경은 외부 장애를 숨기지 않고 실패를 유지하면서, 복구 시점에만 운영자가 제한된 범위로 재개할 수 있게 한다.
