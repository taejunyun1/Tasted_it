# 2026-12-07 Kakao visual source registry operation

## 상태

`ACCEPTED` — 이 Pull Request가 병합되면 아래 범위의 production 배포가 승인된다.

## 승인 범위

- 2026-12-07에 완료한 bounded Kakao visual-source discovery 결과 중 `MATCHED` 812건만 `REVIEWED_SOURCES`에 반영한다.
- 각 항목은 production 장소 `id`, `name`, `address`가 scan 입력과 정확히 일치하는지 검증했다.
- 각 Kakao 후보는 exact 또는 branch-normalized 상호 일치와 정규 주소 일치 또는 100m 이내 좌표 일치를 만족한 단일 후보다.
- Kakao place ID는 숫자 형식이며 URL은 `https://place.map.kakao.com/<id>` canonical 형식이다.
- 사진 파일 복사, R2 업로드, iframe embed, CSP 추가, 장소 상태 변경, 추가 Kakao API 호출은 없다.

## scan과 검증 결과

- 입력: non-intake published visual-uncovered 장소 1,501곳
- provider 호출: Kakao 1,500회, 월 상한 1,500회와 정확히 일치
- provider errors: 0건
- 결과:
  - `MATCHED` 812건
  - `NO_MATCH` 680건
  - `LIKELY` 7건
  - `AMBIGUOUS` 1건
  - `INELIGIBLE` 1건
- 생성 대상: `MATCHED` 812건
- malformed matched row: 0건
- 중복 Kakao place ID: 0건
- 기존 registry collision: 0건
- generated fragment SHA-256: `a56e85e75bb9e1d7a84d18816e494756d7b0e9c3fcf90095354ea5033969ddf3`
- production identity 재검증: 812/812건이 `PUBLISHED` 상태이며 `id/name/address` exact 일치
- canonical URL 표본 12건: HTTP 200, HTML에 대상 상호 포함 12/12건

`LIKELY`, `AMBIGUOUS`, `NO_MATCH`는 자동 보충하지 않는다. `빵빵식육식당`의 첫 smoke는 query 수정 전 `NO_MATCH`로 기록됐고, 장소당 1회 한도 때문에 재조회하지 않았다.

## 비용·개인정보 영향

- 추가 비용 없음. scan은 이미 승인된 bounded cap 안에서 완료했다.
- 원시 provider payload, 전화번호, 평점, 리뷰 수, 설명은 저장하지 않는다.
- 공개 페이지에는 외부 출처 링크와 publisher만 표시한다.

## rollback

- 코드 배포 rollback은 이전 Worker version으로 되돌린다.
- registry만 되돌릴 때는 이번 PR에서 추가한 Kakao 항목을 제거한 후 다시 배포한다.
- production 데이터 변경이 없으므로 D1 rollback은 필요하지 않다.

## 검증

- `tests/unit/place-photo-sources.test.ts`에서 대표 Kakao exact identity와 오인 매칭 거부를 확인한다.
- 배포 후 대표 장소 상세에서 외부 출처 링크를 확인한다.


## Category recovery 결과 반영

2026-12-07에 완료한 category recovery scan 689건의 최종 분포는 `MATCHED` 3건, `NO_MATCH` 657건, `LIKELY` 27건, `AMBIGUOUS` 1건, `INELIGIBLE` 1건, provider error 0건이다. Kakao 감사 호출 회계는 기존 1,500회를 포함해 2,876/3,000회다.

이번 registry 반영은 production `id/name/address`와 exact 일치하고 canonical Kakao URL이 확인된 `MATCHED` 3건만 포함한다. `LIKELY` containment 후보와 `AMBIGUOUS`는 자동 반영하지 않았다.


## Category review 후보 수동 반영

`LIKELY`/`AMBIGUOUS`는 자동 반영하지 않았다. 별도 수동 검수에서는 후보가 하나뿐이고, 상호 차이가 지점·수식어·공백 수준에 그치며, 기준 도로명주소 또는 좌표가 50m 이내로 일치하는 18건만 반영했다. 중복 후보(`하고스`), 포괄적 일반명(`충무김밥`, `주차장` 단독이 아닌 불명확 사례), 복합 업태(`마음한끼 마음한잔`), 시장/음식점 불일치(`준스시마켓`), 100m 초과 단독 근거, 복수 후보는 제외했다.

같은 변경에서 category recall 신규 공개 장소 2곳의 검증된 사진 출처를 추가했다. `신금식당`은 로컬플레이스 페이지에 exact 가게 사진이 있고, `어반레시피`는 exact NAVER place `572610334`가 확인됐다. `8000냥 베트남쌀국수`는 아직 검증된 사진 출처가 없어 반영하지 않았다.
