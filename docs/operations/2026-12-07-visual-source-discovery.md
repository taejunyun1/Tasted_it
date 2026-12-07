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

## Wide keyword recovery 표본 승인 경계

상태: GO — 이 확장을 포함한 Pull Request가 병합되면 아래 표본 실행만 추가 승인된다.

1차 keyword scan은 반경 300m·결과 5개, category recovery는 반경 150m였다. 남은 `NO_MATCH`의 일부는 인허가 좌표 오차나 결과 상한 때문에 발견되지 않았을 수 있다. 그 가능성만 측정하기 위해 전체 재검색 전에 bounded 표본을 실행한다.

1. 대상은 category recovery 후에도 미커버인 장소 중 deterministic stratified 표본 최대 100곳이다. 이미 `MATCHED`이거나 검수 후보로 반영된 장소는 제외한다.
2. 각 장소당 Kakao keyword search 최대 1회, 재시도 없음, timeout 3초, 직렬 batch만 허용한다. `strategy`는 `keyword-wide`이며 반경 1,000m·결과 15개를 사용한다.
3. 표본 최대 호출은 100회다. 실행 전 감사 회계 2,876/3,000을 포함해 최대 2,976/3,000이다. 표본 외 전체 확장은 이 문서만으로 승인되지 않으며, 표본 회수율과 오류를 별도 Pull Request에 기록한 뒤 결정한다.
4. 자동 `MATCHED` 규칙은 기존과 동일하게 FD6/CE7, exact/branch 이름, 정확 주소 또는 100m 이내 단일 후보에만 적용한다. 반경이 넓어도 원거리 후보만으로 자동 반영하지 않는다. 넓은 반경에서 발견된 containment/exact 원거리 후보는 `LIKELY` 검토 증거로만 남긴다.
5. query는 상호명만 전송한다. 회원 위치·계정·리뷰·개인정보는 전송하지 않고 원시 payload, 전화번호, 설명은 저장하지 않는다.
6. 표본 결과는 evidence artifact다. 장소 상태, 사진 파일, R2 객체는 변경하지 않는다. `MATCHED`만 production exact `id/name/address` 검증 후 별도 registry Pull Request에 반영한다.


## Kakao 미리보기 이미지 표시 승인 경계

상태: GO — 이 확장을 포함한 Pull Request가 병합되면 아래 범위만 추가 승인된다.

기존 Kakao registry는 정확한 장소 원문 링크만 제공해 공개 화면의 hero에는 여전히 사진이 없었다. Kakao 장소 페이지의 Open Graph 미리보기 이미지는 원문 공유용 대표 이미지이며, 파일을 복사하거나 R2에 재호스팅하지 않고 원격 이미지 URL을 그대로 표시하는 방식으로 실제 시각 정보를 제공한다.

1. 대상은 이미 exact `id/name/address` 검수를 통과해 registry에 있는 Kakao 장소 링크뿐이다.
2. 공개 페이지에서 읽은 `og:image` 중 실제 장소·방문자·업체 이미지를 가리키는 `img*.kakaocdn.net/cthumb/local/` URL만 사용한다. 좌표 지도인 `staticmap.kakao.com`은 사진으로 계산하지 않고 제외한다. 이미지가 없거나 읽기에 실패한 항목은 기존 출처 링크만 유지한다.
3. Worker는 런타임에 Kakao 페이지를 다시 크롤링하지 않고, 검수 시 고정된 URL만 registry에 둔다. 사진 파일 bytes를 저장·변형·재호스팅하지 않는다. 브라우저가 해당 장소 상세를 열 때 Kakao 이미지 서버에 직접 이미지를 요청한다. 이 개인정보 영향은 개인정보처리방침에 함께 반영한다.
4. 원문과 이미지가 분리되지 않도록 기존 publisher와 정확한 Kakao 출처 링크를 계속 표시한다. 이미지는 대표 hero가 없고 POI/Instagram/TEMP 시각 자료가 없을 때만 사용한다. stronger visual이 있으면 기존 우선순위를 유지한다.
5. 문제가 생기면 registry의 `imageUrl`만 제거하는 forward fix로 원문 링크 상태로 되돌린다. 삭제할 R2 객체는 없다.

## NAVER Blog visual probe 표본 승인 경계

상태: GO — 이 확장을 포함한 Pull Request가 병합되면 아래 표본 실행만 추가 승인된다.

Kakao와 NAVER Local Search만으로는 남은 장소의 정확한 시각 출처를 더 회수할 수 없었다. NAVER API HUB의 공식 Blog Search는 원문 블로그 링크와 제목·요약을 제공하므로, exact 상호와 exact 도로명 주소가 함께 확인되는 방문 후기만 bounded evidence로 수집한다.

1. 대상은 현재 visual 미커버 장소 중 license-backed exact 검증이 있는 deterministic 표본 최대 50곳이다.
2. 각 장소당 NAVER API HUB Blog Search 최대 1회, 재시도 없음, timeout 4초, 결과 5개, 직렬 batch만 허용한다. 예상 최대 50회이며 기존 NAVER 계량과 같은 atomic reservation·dispatch·settlement ledger를 사용한다.
3. query는 상호명과 도로명 주소 앞부분만 사용한다. 회원 위치·계정·개인정보는 전송하지 않는다. bloggername, bloggerlink, 원시 payload는 저장하거나 반환하지 않는다.
4. 자동 `MATCHED`는 canonical `blog.naver.com`/`m.blog.naver.com` 게시물 하나이면서 normalized exact 상호와 normalized 도로명+번호가 제목·요약에 함께 있는 경우로 제한한다. 도로명만 있거나 상호 일부만 있으면 `LIKELY` 검토 증거로만 남긴다. 짧은 상호는 자동 매칭하지 않는다.
5. 이 probe는 장소 상태, 사진 파일, R2 객체, registry를 변경하지 않는다. 결과 artifact를 검토한 뒤 원문과 실제 사진 표시를 별도 확인한 항목만 후속 registry Pull Request에 반영한다. `search.naver.com` 자동 수집은 하지 않는다.
6. 전체 확장은 이 문서만으로 승인되지 않는다. 표본의 exact match율, false-positive 위험, 실제 사진 존재율을 후속 PR에 기록하고 결정한다.

### Blog Search 인증 fallback 운영 메모

첫 production smoke에서 API HUB Blog Search가 `HTTP_401`을 반환했다. 같은 자격정보로 Local Search는 정상 동작하므로 API HUB application의 Blog Search 권한이 없는 상태로 판단한다. 이 제한을 우회하기 위해 worker에 이미 secret으로 존재하는 legacy Search credential이 있으면 Blog Search에만 공식 legacy endpoint `https://openapi.naver.com/v1/search/blog.json`과 `X-Naver-Client-*` 헤더를 사용한다. 전송 query와 저장 필드, 호출 한도, accounting은 동일하다. 이 fallback은 Blog Search가 API HUB application에서 활성화되면 제거하는 전환 조치이며, 외부 웹 검색 scraping을 허용하지 않는다.

legacy endpoint에는 URL 확장자가 이미 JSON 형식을 나타내므로 `format=json` parameter를 보내지 않는다. 진단 메시지에는 credential 값이나 응답 본문 없이 `API_HUB`/`LEGACY` mode와 HTTP status만 남긴다.

## Kakao Blog visual probe 표본 승인 경계

상태: GO — 이 확장을 포함한 Pull Request가 병합되면 아래 표본 실행만 추가 승인된다.

NAVER Blog Search는 production에서 API HUB와 legacy credential 모두 `HTTP_401`을 반환했다. 같은 Kakao REST key로 호출할 수 있는 공식 Daum Search Blog API는 별도 일일 quota가 있으므로, 남은 미커버 장소의 정확한 블로그 후기 evidence를 측정하는 데 사용한다.

1. 대상은 현재 visual 미커버 장소 중 license-backed exact 검증이 있는 deterministic 표본 최대 50곳이다.
2. 각 장소당 Kakao Blog Search 최대 1회, 재시도 없음, timeout 3초, 결과 5개, 직렬 batch만 허용한다. 예상 최대 50회다. 이 API는 Kakao Local 월간 scan 한도와 분리해 `kakaoBlogCalls`로 기록하고 하루 1,000회 내부 상한을 둔다. 공식 무료 일일 quota는 30,000회다.
3. query는 상호명과 도로명 주소 앞부분만 사용한다. 회원 위치·계정·개인정보는 전송하지 않는다. blogname과 원시 payload는 저장하거나 반환하지 않는다. title, canonical source URL, 작성일, 대표 thumbnail URL, evidence class만 남긴다.
4. 자동 `MATCHED`는 normalized exact 상호와 normalized 도로명+번호가 제목·요약에 함께 있는 단일 후기로 제한한다. 도로명만 있거나 상호 일부만 있으면 `LIKELY` 검토 증거로만 남긴다. 짧은 상호는 자동 매칭하지 않는다. 허용 source host는 Naver Blog, Tistory, Brunch, Daum Blog 계열로 제한한다.
5. 이 probe는 장소 상태, 사진 파일, R2 객체, registry를 변경하지 않는다. 결과 artifact를 검토한 뒤 원문과 실제 사진 표시를 별도 확인한 항목만 후속 registry Pull Request에 반영한다.
6. 전체 확장은 이 문서만으로 승인되지 않는다. 표본의 exact match율, false-positive 위험, 실제 사진 존재율을 후속 PR에 기록하고 결정한다.

## Kakao Blog 표본 측정과 전체 scan 승인 경계

상태: GO — 이 변경을 포함한 Pull Request가 병합되면 아래 전체 scan 실행이 승인된다.

deterministic 표본 50곳을 production에서 측정했다. 첫 단일 smoke `미성해물칼국수`는 `NO_MATCH`였고 이어서 49곳을 직렬 batch로 실행했다. 49곳 결과는 `MATCHED` 3, `AMBIGUOUS` 12, `LIKELY` 7, `NO_MATCH` 27, provider error 0이다. 총 50회 중 초과 호출은 없다.

표본 검토에서 `AMBIGUOUS`의 대부분은 서로 다른 방문 후기가 같은 상호와 같은 도로명+번호를 독립적으로 확인한 사례였다. 집계성 공공데이터 글, 청소 홍보 글, 일상 diary, 야구 관람 글은 시각 출처로 부적합하므로 제외했다. 반대로 짧은 상호라도 exact 상호와 exact 도로명+번호가 함께 있는 여러 독립 후기는 수동 검토 대상이 될 수 있다.

이 기준으로 고른 16곳(32%)은 모두 원문 page 확인에 성공했고 og:image가 실제 이미지·300×200 이상으로 검증됐다. 16곳의 대표 이미지를 시각 검토한 결과 모두 음식·메뉴·매장 외관과 관련됐다. 이 16곳만 이번 registry 반영 대상이다. 집계성 글과 무관한 일상 이미지는 반영하지 않는다.

전체 scan 승인 범위:

1. 대상은 render-type audit에서 `no_visual`로 분류된 최대 669곳이다. 표본 50곳은 이미 실행했으므로 추가 provider 호출은 최대 619회다.
2. 각 장소당 Kakao Blog Search 최대 1회, 재시도 없음, timeout 3초, 결과 5개, 직렬 batch만 허용한다. 내부 하루 상한 1,000회와 `kakaoBlogCalls` accounting을 유지한다.
3. scan은 evidence만 수집한다. 장소 상태, 사진 파일, R2 객체, registry를 변경하지 않는다.
4. 결과는 오프라인에서 exact 상호+exact 도로명/번호, 후기성 제목, 집계성·홍보성·무관 일상 글 제외, og:image 실제성과 해상도, 대표 이미지 시각 검토를 거친 뒤 후속 registry Pull Request에만 반영한다. 여러 exact 후기가 있으면 서로 보강 증거로 보고 대표 1건만 고른다.
5. 짧은 상호는 자동 반영하지 않는다. exact 상호와 exact 도로명+번호가 함께 있는 독립 후기가 있고 원문·이미지 검토를 통과한 경우에만 반영한다.

## Kakao Blog 전체 scan 결과와 registry 반영 경계

전체 scan은 승인된 최대 619회를 정확히 사용해 완료했다. provider error는 0이었다. 원시 결과는 `NO_MATCH` 252, `AMBIGUOUS` 169, `LIKELY` 105, `MATCHED` 91, `INELIGIBLE` 2였다. 오프라인 검토에서는 여러 exact 후기를 보강 증거로 해석하고, 집계성·홍보성·무관 일상 글을 제외했다.

첫 registry 반영은 보수적인 Tier A만 사용한다. exact 상호+exact 도로명/번호 증거가 있고, 상호가 post title에 직접 나타나며, 후기성 제목이고, roundup/집계/홍보/공사 글이 아니며, 원문 page와 og:image 실제성·해상도 검증을 통과하고 대표 이미지 수동 시각 검토까지 통과한 211곳만 반영한다. 상호가 title에 없는 59곳은 별도 검토 대상으로 남긴다. 대표 이미지가 무관한 여행 사진, multi-place roundup, generic text/logo placeholder, POS 광고, 정보가 없는 뚜껑 사진이거나 얼굴이 뚜렷한 selfie/단체 인물 사진인 11곳은 반영하지 않는다. 이 변경도 evidence만으로 자동 확정한 값이며 장소 상태나 사진 파일을 변경하지 않는다.

## Kakao Blog Tier B와 link-only scan 승인 경계

상태: GO — 이 변경을 포함한 Pull Request가 병합되면 아래 link-only scan 실행이 승인된다.

첫 전체 scan의 loose 후보 59곳 중 og:image가 유효한 58곳을 대표 이미지 contact sheet와 제목 근거로 수동 검토했다. 지점 suffix가 빠졌더라도 distinctive한 핵심 상호가 제목에 있거나 이미지 자체가 exact 간판/매장인 경우, exact 상호+exact 도로명/번호 증거와 함께라면 반영할 수 있다. 이 기준에서 37곳을 추가 반영한다. 추가로 positive-review regex 때문에 누락됐지만 exact 상호가 제목에 있고 exact 도로명/번호 증거가 있는 second-pass 후보 17곳을 같은 수동 시각 검토로 확인해 15곳을 반영한다. 장례화환 상업 이미지와 간판 불일치 이미지 2곳은 제외한다.

반영하지 않는 21곳의 사유는 공사/POS 설치 홍보, multi-place roundup·여행기, 상호 불일치, 집계성 목록, broad market/event 이미지, 무관한 풍경, 그리고 얼굴이 뚜렷한 인물 사진이다. `야미김밥`처럼 상호 변형 가능성이 있지만 corroboration이 부족한 항목은 추가 검토 없이 반영하지 않는다.

link-only scan 승인 범위:

1. 대상은 render-type audit에서 `external_link_only`로 분류된 최대 80곳이다. 기존 no_visual scan에 포함되지 않았다.
2. 각 장소당 Kakao Blog Search 최대 1회, 재시도 없음, timeout 3초, 결과 5개, 직렬 batch만 허용한다. 현재 하루 내부 사용량 669회를 포함해 총 749회 이하로 유지한다.
3. scan은 evidence만 수집한다. 장소 상태, 사진 파일, R2 객체, registry를 변경하지 않는다.
4. 후속 반영은 Tier A/B와 같은 exact 증거, 후기성·집계성 제외, 원문/og:image 검증, 대표 이미지 수동 시각 검토, 인물·무관 이미지 제외를 통과한 경우만 별도 Pull Request로 한다.

## Kakao Blog relaxed recovery scan 승인 경계

상태: GO — 이 변경을 포함한 Pull Request가 병합되면 아래 relaxed recovery scan 실행이 승인된다.

첫 scan의 query는 상호+시/군+도로명/번호를 모두 포함해 검색 누락이 생길 수 있다. 따라서 strict scan에서 `NO_MATCH`였던 장소에 한해 상호+시/군만 사용하는 `kakao-blog-relaxed` 전략으로 재측정한다. 이 전략은 evidence를 더 넓게 수집할 뿐 매칭 기준을 완화하지 않는다. 반영에는 여전히 exact 상호와 exact 도로명/번호 증거, 후기성 검토, 원문/og:image 확인, 수동 시각 검토가 필요하다.

승인 범위:

1. 대상은 strict scan에서 `NO_MATCH`였던 장소 중 최대 250곳이다. link-only scan 최대 80회와 합산해 하루 내부 상한 1,000회를 넘지 않는다.
2. 각 장소당 Kakao Blog Search 최대 1회, 재시도 없음, timeout 3초, 결과 5개, 직렬 batch만 허용한다.
3. scan은 evidence만 수집한다. 장소 상태, 사진 파일, R2 객체, registry를 변경하지 않는다.
4. 결과가 `MATCHED`여도 자동 반영하지 않고 Tier A/B와 같은 별도 검토 PR을 거친다.

## link-only scan 결과와 registry 반영 경계

link-only 80곳 strict scan을 완료했다. provider error는 없었고 `INELIGIBLE` 9곳을 제외한 71회를 사용했다. 수동 검토 가능한 후보는 9곳이었다. 원문/og:image와 대표 이미지 contact sheet를 검토해 `보성미향`, `주차장식당`, `홍스토랑`, `달빛포차` 4곳만 반영한다. `달빛포차`는 제목 표기와 일부 다르지만 og 이미지의 실제 간판이 exact 상호와 일치하므로 반영한다.

multi-cafe roundup, 다른 가게명이 명시된 이미지, travel/multi-place 풍경, exact 간판이 없는 야시장 이미지, 호텔 브랜딩 이미지는 제외했다.

## relaxed scan 결과와 최종 검토 경계

strict `NO_MATCH` 250곳의 relaxed scan을 완료했다. provider error는 없었고 결과는 `LIKELY` 29, `NO_MATCH` 221로 `MATCHED` 0이었다. relaxed query로 수집된 후보는 대부분 같은 상호의 다른 지점 후기였다. 승인 경계대로 매칭 기준을 완화하지 않고, 후보 15건의 원문 페이지를 직접 확인해 exact 증거를 다시 검증했다.

결과:

- `청매곰탕` 1곳만 수용한다. 포스트의 네이버 장소 카드가 `전남광주통합특별시 여수시 화장동 782-9`를 표기하고, 이는 인허가 원본의 지번 주소와 정확히 일치한다. 도로명 `성산2길 6-4`와 같은 물리적 장소다. 내돈내산 방문 후기이며 og 이미지는 음식 사진으로 수동 시각 검토를 통과했다.
- `열평집밥 김치찌개`(영광↔광주 도천/첨단), `화순수만리염소탕`(장흥↔화순/목포), `만남의광장`(사암로↔무진대로), `동네 술집`(남구↔북구), `지느러미`(이순신광장로 23↔67), `장모사랑`(동계천로↔백서로 이전 매장), `여수 분식`(여문2로↔중앙로 로타리분식)은 포스트 장소 카드의 주소가 대상과 달라 제외했다.
- `곰이네식당`은 다른 식당 후기의 주차장 언급뿐이라 제외했다.
- `며느리네곱창`은 exact 상호+무안전통시장 증거가 있지만 승인 경계가 요구하는 exact 도로명/번호 또는 지번 증거가 포스트에 없어 보류한다.

이번 scan의 나머지 `NO_MATCH` 221곳과 증거 부족 장소는 임의 보충하지 않는다.

## strict scan 잔여 후보 페이지 재검증 결과

provider 호출 없이 strict scan에서 이미 수집한 후보 176건의 원문 페이지를 직접 재검증했다. 네이버 블로그 포스트의 장소 카드에는 exact 도로명/번호 또는 지번이 표기되며, 이를 인허가 원본의 도로명·지번 주소와 대조하면 검색 snippet에 없던 exact 증거를 확인할 수 있다.

- 대상: strict scan 후보 보유 102곳 중 후기성 필터 통과 후보 80건.
- exact 증거(도로명+번호 또는 지번, 번호 경계 검사 포함)와 og 이미지를 모두 통과한 후보 45곳을 contact sheet로 수동 시각 검토했다.
- 이전 수동 검토에서 제외된 동일 후보 20건은 자동 제외했다.
- 최종 수용 7곳: 회뜨는집, 호텔써던힐, 서점서점, 쪽갈비대장 용봉직영점, 카페 다화, 국수어때, 신안홍어탕집. 모두 exact 증거와 음식·외관·내부 이미지를 확인했고 인물·광고·집계성·무관 이미지는 제외했다.
