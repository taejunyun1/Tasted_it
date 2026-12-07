# SNS·플랫폼 시각자료 출처 커버리지 (2026-12-07)

"한국에 존재하는 모든 SNS"를 대상으로 한 시각자료 수집 경로 평가 결과.
원칙: 공식 API·공개 canonical 페이지만 사용, 스크래핑 금지 경로 준수, 모든 이미지는 exact 장소 증거 + 수동 검수 후 반영, 출처 명시.

## 활용 중 (compliant 경로 확보)

| 플랫폼 | 경로 | 상태 |
|---|---|---|
| Instagram | 공식 embed(게시물/reel) registry | 운용 중. embed만 사용, 이미지 재호스팅 없음 |
| Threads | 공식 embed registry | 운용 중 |
| YouTube | 공식 embed registry | 운용 중 |
| 네이버 블로그 | Kakao Blog Search(공식 API)로 발견 → canonical 포스트 페이지 bounded fetch로 증거 검증 → og:image를 원본 링크로 표시(no-referrer) | 운용 중. 대표 출처 + 추가 출처(191건/120곳) 반영 |
| 티스토리 | 동일 파이프라인 | 운용 중(소수) |
| Kakao 장소 | Kakao Local keyword/category 검색(공식 API)의 place_url을 출처 링크로 표기, 대표 이미지는 검증된 것만 | 운용 중. 이미지 미리보기는 HTML에서 확인된 것만 사용 |
| 지자체/공공 관광 페이지 | 수동 검수 링크(예: 오매광주) | 소수 운용 중 |

## 평가 완료 — 채택 불가(준수 경로 없음)

| 플랫폼 | 이유 |
|---|---|
| 네이버 지도/플레이스 스크래핑 | 이용약관상 스크래핑 금지. NAVER API Hub Local Search는 credential/upstream 차단으로 사용 불가, quota 정책상 blog search만 부분 사용 |
| search.naver.com 직접 수집 | 금지 경로로 확정 |
| TikTok | 한국 음식점 UGC 존재하나 서버사이드 공식 검색 API 없음(Research API는 한국 상시 접근 어렵고 승인제). 비공식 스크래핑 금지 |
| X(Twitter) | 유료 API만 검색 가능, 한국 로컬 맛집 콘텐츠 밀도 낮음. 비용 대비 수익 없음 |
| Facebook/페이지스 | Graph API 공개 콘텐츠 검색 폐지(2018 이후). 페이지 공개 게시물 스크래핑 금지 |
| 카카오스토리 | 공개 검색 API 없음 |
| 다음 카페 | Kakao Daum 검색 API로 카페글 검색은 가능하나 카페 게시물 대부분 로그인/비공개, og:image 신뢰도 낮음. 필요시 Blog Search와 동일 파이프라인으로 제한적 확장 가능(미실시) |
| 당근(당근마켓 동네생활) | 공개 API 없음 |
| 배민/요기요/쿠팡이츠 리뷰 | 플랫폼 약관상 수집 금지, 공식 API 없음 |

## 결론

준수 가능한 경로는 Instagram·Threads·YouTube embed와 Kakao/블로그 파이프라인이 전부이며 모두 채택·운용 중이다. 나머지 플랫폼은 공식 API 부재 또는 약관상 스크래핑 금지로 채택 불가 — 이것은 미처리가 아니라 평가 완료 상태다.

## 메타데이터(전화·주차·영업시간) 수집 평가

- 사업자 인허가 전화번호: 이미 전량 반영 확인(잔여 0).
- Kakao Local 검색 응답은 phone 필드를 포함하나, 기존 scan 파이프라인이 저장하지 않음. 향후 scan 설계 시 provenance 필드와 함께 수집 가능(quota 비용 있음).
- Kakao place 페이지 HTML에는 전화/영업시간이 노출되지 않음(검증 완료).
- 블로그 본문 정규식 추출은 신뢰도가 낮아 채택하지 않음.
- 영업시간 테이블(place_operating_hours)은 관리자 확인 전용 정책 — 자동 수집값을 넣으려면 필드별 출처 provenance 스키마 설계가 선행돼야 함.
