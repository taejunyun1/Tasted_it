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
