# 공개 공공데이터 장소 시각 출처 검색 운영 계획

- 상태: GO — 이 문서를 포함한 Pull Request가 병합되면 아래 범위만 실행 승인된다.
- 날짜: 2026-12-07
- 대상 환경: production Worker `retaste-beta`, production D1 `retaste-production`

## 목적

공개된 공공데이터 장소 중 curated Instagram, 검수된 원본 출처, hero, TEMP 사진이 없는 장소에 대해 정확한 NAVER 장소 사진 출처 링크를 회수한다. 이미지 파일을 복사하거나 R2에 재호스팅하지 않는다. 공개 화면에는 기존 `photo-original-sources` registry 패턴과 같이 출처 링크만 추가한다.

## 승인 범위

1. 대상은 실행 시점의 미커버 공개 non-intake 장소 최대 1,501곳이다.
2. 각 장소당 NAVER Local Search API 최대 1회, 총 최대 1,501회 호출한다. 2026-12-07 UTC 기준 기존 예약 192회를 포함해도 전역 20,000회와 지역별 10,000회 한도 안이다.
3. 내부 endpoint `POST /internal/visual-source-discovery`만 사용한다. 요청당 장소 1-10개, 외부 client에서는 직렬 실행을 기본으로 한다.
4. endpoint는 장소·인허가 연결과 기존 NAVER exact/branch 이름 + exact address/100m 좌표 검증이 모두 있는 대상만 외부 검색한다. 새 응답도 같은 보수적 단일 후보 규칙을 통과해야 한다.
5. NAVER place entry ID가 확인된 경우에만 `https://map.naver.com/p/entry/place/<id>?placePath=%2Fphoto` 형태의 사진 출처 후보를 반환한다.
6. provider의 rating, 리뷰 수, 설명, 전화번호, 원시 payload는 저장하거나 반환하지 않는다. place link만 visual source discovery context에 한해 반환한다.
7. 이 실행은 장소 공개 상태, 검수 stage, 인허가 승인 상태, 사진 파일, R2 객체를 변경하지 않는다. D1 writes는 provider quota ledger와 `VISUAL_SOURCE_DISCOVERY` 감사 요약뿐이다.
8. 발견 결과는 로컬 artifact로 보관하고, exact `id + name + address`가 production과 일치하는 항목만 별도 registry Pull Request에 반영한다.

## 중단 조건

- `NAVER_LOCAL_SEARCH_QUOTA`, 인증 거절, 자격정보/ledger 오류가 발생하면 즉시 중단한다.
- upstream 5xx나 timeout은 해당 장소만 `PROVIDER_ERROR`로 기록하고 다음 장소로 진행한다. 전체 실패율이 높으면 runner를 멈추고 원인을 확인한다.
- exact 단일 후보가 아니거나 NAVER place entry link가 없으면 registry에 추가하지 않는다.

## 검증

- endpoint unauthorized 404, malformed payload 400, disabled 503을 통합 테스트로 확인한다.
- exact 검증이 없는 대상은 NAVER를 호출하지 않음을 통합 테스트로 확인한다.
- production 실행 후 provider quota reserved/attempts와 `VISUAL_SOURCE_DISCOVERY` 감사 건수를 대조한다.
- registry 반영 후 visual coverage audit를 다시 실행하고 라이브 상세 페이지에서 출처 링크를 확인한다.

## Rollback

- endpoint는 공개 화면을 변경하지 않으므로 rollback은 registry 반영 전이라면 배포하지 않거나 이전 Worker로 되돌리면 된다.
- registry 반영 후 문제가 생기면 해당 registry entries를 제거하는 forward fix를 배포한다. 외부 사진 파일이나 R2 객체는 생성하지 않으므로 삭제할 자산이 없다.

## Kakao 확장 실행 범위

상태: GO — 이 확장을 포함한 Pull Request가 병합되면 아래 범위만 추가 실행 승인된다.

NAVER Local Search의 `link` 필드는 공식 문서상 업체 웹사이트 또는 상세 정보 URL이며 NAVER place entry ID를 보장하지 않는다. 첫 production 표본 241곳에서 exact 후보는 다수 확인됐지만 `MATCHED`는 0건이었다. 따라서 NAVER만으로는 장소별 정확한 사진 출처를 회수할 수 없다. 기존 영업 실재성 검증에 이미 승인된 Kakao Map keyword search는 후보 `id`와 `place_url`을 제공하므로, visual provenance 용도로 한정해 확장한다.

1. 대상은 같은 미커버 공개 non-intake 장소 최대 1,501곳이다. 사전 NAVER exact 검증이 없는 1곳은 Kakao를 호출하지 않으므로 예상 최대 호출은 1,500회다.
2. 각 장소당 Kakao keyword search 최대 1회, 재시도 없음, 요청 timeout 3초, 직렬 batch 실행만 허용한다.
3. 1차 keyword scan의 2026년 12월 visual-source Kakao 호출 상한은 1,500회였고 모두 사용했다. category recovery를 승인하는 경우 월 상한은 3,000회로 조정한다. endpoint는 `VISUAL_SOURCE_DISCOVERY` 감사 요약의 `kakaoCalls`를 합산해 상한을 넘는 batch를 첫 호출 전에 거부한다. 이 실행 동안 scheduled liveness 검증은 비활성 상태를 유지하고, visual scan이 월 상한을 모두 사용하면 2027년 1월 전까지 liveness를 켜지 않는다.
4. Kakao에는 상호명, 인허가 좌표, 300m 반경만 전송한다. 검색 query는 상호명만 사용하고 주소는 전송하지 않는다. 후보 선별은 서버에서 인허가 주소·좌표와 대조한다. 회원 위치·계정·리뷰·개인정보는 전송하지 않는다.
5. 응답에서는 visual provenance context에만 `place_url`을 projection한다. 기존 liveness 호출은 `place_url`을 받지 않는다. 원시 payload, 전화번호, 설명, 리뷰 수는 저장하거나 반환하지 않는다.
6. `MATCHED`는 FD6/CE7 음식점·카페이면서 exact 또는 지점명 정규화 이름이 일치하고, 정규화 주소 일치 또는 100m 이내 좌표가 확인된 단일 후보에만 허용한다. `place_url`도 `https://place.map.kakao.com/<numeric id>` 형태이고 후보 ID와 일치해야 한다.
7. 발견 결과는 evidence artifact다. 장소 상태, 검수 stage, 사진 파일, R2 객체를 자동 변경하지 않는다. exact `id + name + address`가 production과 일치하는 `MATCHED` 결과만 별도 registry Pull Request로 반영한다.
8. 인증 실패 또는 429가 발생하면 runner와 endpoint 처리를 즉시 중단한다. timeout/5xx는 해당 장소만 `PROVIDER_ERROR`로 남기고 진행하되 실패율이 높으면 runner를 멈춘다.
9. rollback은 registry 반영 전이라면 endpoint 호출 중단과 이전 Worker 배포다. registry 반영 후에는 entries를 제거하는 forward fix를 배포한다. 외부 사진 파일이나 R2 객체는 생성하지 않는다.


## Category recovery 후속 승인 경계

1. 대상은 1차 keyword scan에서 `MATCHED`가 아니었던 장소만이다. 이미 `MATCHED`인 812곳은 다시 호출하지 않는다.
2. category recovery는 장소당 공식 Kakao category endpoint를 `FD6`, `CE7` 각 1회씩 최대 2회 호출한다. 반경 150m, 거리순, 결과 15개, 직렬 batch, 재시도 없음 원칙을 유지한다.
3. exact/branch 이름만 기존과 같이 100m 또는 정확 주소 근거로 자동 `MATCHED`가 될 수 있다. containment 이름(strict substring 길이 3 이상)은 자동 매칭하지 않고 `LIKELY` 검토 후보로만 남긴다. 둘 이상의 exact/branch 후보가 검증되면 `AMBIGUOUS`로 남긴다.
4. category recovery는 raw payload를 저장하지 않는다. 다만 재호출을 피하기 위해 exact/branch/contained 관계가 있는 음식점·카페 후보 최대 3건의 projected 검토 필드(장소 ID, 상호, 주소, 카테고리, 거리, 이름·위치 근거, canonical URL)만 artifact에 남긴다. 장소 상태, 사진 파일, R2 객체는 변경하지 않는다.
5. 예상 최대 추가 호출은 688곳 × 2회 = 1,376회다. 기존 1,500회와 합산하면 2,876회이며 3,000회 상한 안에 남는 124회는 smoke/오류 회계 여유다.
