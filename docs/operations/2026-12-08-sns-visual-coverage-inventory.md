# 한국 SNS 시각자료 커버리지 인벤토리

- 상태: 기록 문서 — 각 플랫폼의 compliant 접근 경로 평가와 레인 상태의 단일 기준점
- 날짜: 2026-12-08
- 목적: "한국에 존재하는 모든 SNS"의 시각자료 확보 가능성 평가를 한곳에 기록해 재평가 중복을 막는다

## 판정 기준

- **compliant**: 플랫폼 공식 API 또는 이용약관이 허용하는 경로만 사용한다. 검색엔진·지도·플랫폼 본문 스크래핑은 금지다.
- 이미지 파일은 복사·재호스팅하지 않고 출처 링크와 hotlink(`referrerPolicy="no-referrer"`)만 사용한다.
- 검증되지 않은 이미지는 어떤 경로로든 registry에 들어가지 않는다.

## 플랫폼별 상태

### 커버 완료 — 운용 중인 레인

| 플랫폼 | 접근 경로 | 상태 |
|---|---|---|
| Instagram | 수동 큐레이션 embed+photo registry (원래 intake 레인) | 완료 — curated lane으로 커버 |
| 네이버 블로그 | 검증된 483개 포스트 직접 fetch (scan quota 미소모). og+본문 이미지 949장·전화 132곳·영업시간 129곳·주차 110곳을 provenance와 함께 반영 | **완주** — 레인 소진 |
| Threads | registry embed provider 지원 | 완료 — 인프라 존재, 수동 큐레이션 |
| YouTube | registry embed provider 지원 (`youtube-nocookie`) | 인프라 완료 — 수동 큐레이션만, 자동 발견 레인은 아래 미결 참조 |
| Kakao place | scan 응답의 place og:image — 765곳 반영 완료 | 완료 — artifact 소진 |

### 평가 완료 — 실행 불가 또는 negative 확정

| 플랫폼/레인 | 결과 | 근거 |
|---|---|---|
| TikTok | 불가 | 한국 음식점 로컬 콘텐츠 검색용 compliant API 없음. 스크래핑 금지 |
| X (Twitter) | 불가 | API 유료 tier만 검색 가능, 로컬 장소 시각자료 수확 대비 비용 부적합. 스크래핑 금지 |
| Facebook | 불가 | Graph API는 자체 페이지 중심, 공개 로컬 콘텐츠 검색 경로 없음. 스크래핑 금지 |
| KakaoStory | 불가 | 공개 검색 API 없음 |
| Daum Cafe (cafe scan) | negative 확정 | strict scan 후보 10곳 검증 0 — cafe.daum.net이 JS 렌더링이라 og/본문 추출 불가. scan-level exact+exact MATCHED 1건(카페 배러)만 playwright 렌더링 검증 경로로 처리 가능. 투입 대비 수익 낮음 |
| Tistory | 레인 흡수 | 별도 경로 없음 — Kakao blog 검색 API가 Tistory/Daum blog를 인덱싱하므로 kakao-blog scan 레인에 포함됨 (blog.daum.net host 정규화 존재) |
| Kakao vclip strict | negative 확정 | 385곳 scan — 381 NO_MATCH, 4 INELIGIBLE, 0 matched. 링크 대부분 tv.kakao.com·네이버 영상 호스트라 YouTube canonicalize 통과 못함 |

### 미결 — 결과 대기 또는 사용자 액션 필요

| 레인 | 상태 | 차단 요인 |
|---|---|---|
| Kakao vclip/image relaxed (wave2) | 실행 대기 | 일일 1,000건 자체 상한 — UTC 자정 리셋 후 자동 실행 예정(382곳) |
| Naver blog 검색 API | **사용자 액션 필요** | NCP APIhub 애플리케이션에 블로그 검색 API 미등록 — upstream 401 (PR #712로 hub 우선 수정 완료). 무료 월 77.5만·일 2.5만 건으로 최대 규모 잠재 레인 |
| YouTube Data API v3 search | 미평가 | 공식 API 무료 10k units/day (search.list=100/회). wave2 vclip 결과 후 필요 여부 판단 — vclip이 YouTube를 충분히 표면화하면 불필요 |
| Kakao 전화번호 레인 | 사용자 결정 대기 | scan 응답 phone 필드 캡처 구현 완료(PR #694). 잠재 ~580곳. 약관·월간 예산 배분 결정 필요 |

## 구조적 교훈 (재평가 방지)

1. **다중 장소 글 문제**: 하나의 블로그 글이 여러 매장을 다루면 본문 이미지 순서로 귀속을 판별할 수 없다. extras는 전량 제외, og:image는 간판·메뉴판·캡션 검증된 경우만 유지(PR #713 기준).
2. **블로거 지도 카드 오태그**: 블로거가 엉뚱한 매장을 태그해도 upstream 검증을 통과한다(다온정·제주바당 사례, 483건 중 2건=0.4%). 지역-앵커 감사가 필수.
3. **JS 렌더링 벽**: cafe.daum.net 같은 JS 렌더링 페이지는 오프라인 검증 불가 — playwright 렌더링 검증 파이프라인(`/tmp/render_evidence.mjs` 계열)만 유효.
4. **quota-free 우선순위**: 검증된 페이지 직접 fetch는 scan quota를 소모하지 않는다. quota는 검색 API 호출에만 든다.
