# 외부 공급자 레지스터 — 비용·한도·kill switch

- **상태:** 운영 스냅샷 — 공급자 추가·변경 시 같은 PR에서 갱신
- **작성일:** 2026-12-21
- **근거:** `docs/decisions/2026-08-10-tech-stack-governance.md` §13 P0 후속
- **킬 스위치 운영 표면:** `app/features/operations/admin-settings.server.ts`의 `ADMIN_SETTING_DEFINITIONS`이 읽기 전용 허용목록의 단일 기준. 이 문서는 그 정적 정의를 비용·계약 차원에서 보완한다.

## 요약 표

| 공급자 | 용도 | 비용 모델 | 한도·쿼터 | kill switch | 장애 시 사용자 경험 |
|---|---|---|---|---|---|
| NAVER Maps Dynamic Map | 지도 렌더링(클라이언트 SDK) | NCP 종량제(월 무료 구간 후 건당) | NCP 콘솔 한도 | 없음(클라이언트 로드 실패 시 지도 영역만 빈 상태) | 지도만 비고 목록·상세는 동작 |
| NAVER Local Search | 후보 검증·리치 검수 | 무료(일 25,000건 공식) | `NAVER_LOCAL_SEARCH_DAILY_LIMIT`=20000(자체 상한) | `NAVER_LOCAL_SEARCH_ENABLED` | 검수 파이프라인 대기열 적체, 공개 경로 무영향 |
| NAVER API Hub(Geocoding) | 주소→좌표 변환 | NCP 종량제 | 없음(배치 분할) | `NAVER_PLACE_GEOCODING_ENABLED` | 주소 검색 도구 비활성, 수동 입력 가능 |
| NAVER OIDC Login | 회원 인증 | 무료 | 사전 검수 승인 전 테스터 20명 제한 | 없음(인증 경로 제거는 코드 변경) | 해당 로그인 불가, 다른 경로 유지 |
| Kakao Local(REST) | 영업 상태 점검 | 무료(첫 활성화 앱 일 100,000건/API, 초과 시 유료 설정) | 일일 배치 분할 | `KAKAO_PLACE_VERIFICATION_ENABLED`·`_MODE` | 상태 점검 유보, 공개 경로 무영향 |
| Google OAuth | 회원 인증 | 무료 | 미검증 앱 화면(기본 스코프라 진행 가능) | 없음 | 해당 로그인 불가, 다른 경로 유지 |
| Google Places API(New) | 장소 검증 프로브 | 종량제 — **결제 계정 미결정(P0)** | probe 배선만 존재 | 키 부재가 사실상 차단 | 미사용 |
| Resend | 계정 이메일 발송 | 무료 구간(월 3,000건) 후 종량제 | 도메인별 수신 제한 정책 | 없음 — 발송 실패는 재시도 큐로 표면화 | 가입·복구 메일 지연, 명시적 오류 안내 |
| data.go.kr 공공데이터 | 음식점·주차·EV 동기화 | 무료(계정별 트래픽 한도) | 522 backoff 자체 완화 | `REVIEW_AUTO_PIPELINE_ENABLED`와 분리된 cron 내부 가드 | 동기화 지연, 기존 데이터로 서비스 유지 |
| Workers AI | 음식 초점 오프라인 배치(비핵심) | 종량제(뉴런) — 일회성 소액($2.77/전수) | 생성기 비용 상한 캡 | 정적 데이터라 런타임 의존 0 — 배치 중단이 곧 차단 | 무영향(런타임 미사용) |

## 공통 계약

- 모든 외부 호출은 `app/features/**`의 어댑터 경계 안에 있고 route·component에서 직접 호출하지 않는다.
- 공개 핵심 경로(목록·상세·지도·저장)는 위 공급자의 실시간 성공을 전제하지 않는다(거버넌스 §4.6).
- 비밀값은 `.dev.vars`(로컬)·Workers secret(운영)에만 있고 코드·문서·로그에 싣지 않는다.

## 비용 관측

- NAVER·Kakao 무료 한도 내 운영. 유료 전환 시 콘솔 월 예산 알림을 설정하고 이 문서를 갱신한다.
- Google Places는 결제 계정 결정 전까지 프로브 이상 확장 금지(잔여-작업 P0).
- Workers AI 배치 재실행은 신규 이미지 증분만 과금(수백 건당 센트 단위).

## 미해결 의존 — 오너 결정 영역

1. GOOGLE_PLACES_API_KEY 결제 계정(비용 주체 미정)
2. 네이버 로그인 사전 검수 승인 대기(외부 대기)
3. Resend 도메인 인증 상태의 정기 확인 경로 미비
