# 인증 아키텍처 — 현재 상태 기록과 계정 연결·탈퇴 정책 결정점

- 상태: PROPOSED — 현재 상태 기록은 사실 확인 완료, §5 결정점은 사람 승인 대기
- 작성일: 2026-12-21 KST
- 담당: 기록 Devin, 승인 Jay
- 추적: [스택 거버넌스](./2026-08-10-tech-stack-governance.md) §5.2 인증 행 — "주 인증 경로와 계정 연결·탈퇴 정책의 사람 결정"
- 기준: `origin/main@1dd3d169`

## 배경

거버넌스는 네 번째 인증 방식·새 auth 프레임워크 추가를 "주 인증 경로와 계정 연결·탈퇴 정책의 사람 결정 전"까지 HOLD로 둔다. 이 문서는 그 결정의 입력이다. 현재 구현에서 발췌한 사실만 기록하고, 코드에 이미 내장된 정책과 사람이 결정해야 할 열린 지점을 구분한다.

## 1. 현재 인증 경로 (사실 기록)

### 세션

- bearer UUID(`retaste_session` 쿠키) — HttpOnly·SameSite=Lax·https 시 Secure, TTL 7일, D1 `sessions` 테이블.
- 검증 시 users 조인 + 만료 검사 + **활성 접근 제한 NOT EXISTS** + 탈퇴 이메일 패턴 검사를 한 쿼리로 수행(`getOptionalUser`).
- 세션 id는 loader 데이터·감사 페이로드에 직렬화하지 않는 규칙이 코드 주석으로 명시돼 있다.
- 비밀번호 리셋 완료 시 해당 유저의 전 세션을 삭제하고 CAS 가드로 동시 사용을 차단한다.

### 이메일 + 비밀번호

- PBKDF2-SHA256(crypto.subtle, salt 개별) 해시 저장.
- `VERIFY_EMAIL`·`RESET_PASSWORD` 목적별 토큰(`accountTokens`) — 소모 시각 기록, 미소모(pending) 조건 조회.
- 리셋은 토큰 소모·비밀번호 갱신·세션 전량 삭제가 한 D1 batch에서 커밋되고, 실패 시 전체 롤백.

### Google OAuth

`resolveGoogleAccount`의 해석 순서:

1. `auth_identities(provider=GOOGLE, subject)` 연결이 있으면 그 유저.
2. 없으면 이메일 조회 — 유저가 없으면 새로 만들고 identity 연결.
3. 기존 유저가 있고 **이메일 미검증**이면 `GOOGLE_EXISTING_ACCOUNT_LOGIN_REQUIRED`로 거부 — 미검증 이메일 계정을 OAuth 호출자에게 넘기지 않는다(계정 탈취 방지).
4. 기존 유저의 이메일이 **검증됨**이면 identity를 자동 연결하고 로그인.
5. `emailVerified=false` 응답은 무조건 거부. 연결 insert 경합은 재조회로 수렴.

### NAVER OIDC

- Google과 같은 해석 순서(`NAVER_EXISTING_ACCOUNT_LOGIN_REQUIRED`).
- 명시적 `connectNaverIdentity`·`disconnectNaverIdentity` — 로그인 없이 기존 세션에서 연결·해제 가능, subject 소유자 충돌 시 `NAVER_IDENTITY_CONFLICT`.

### 관리자

- 가입·upsert 시점에 이메일이 환경 변수 adminEmail과 일치하면 `role=ADMIN` 부여.
- 어드민 표면은 별도 재인증(admin-reauth-mail/oauth·rate limit) 경로가 있다.

## 2. 코드에 이미 내장된 정책

1. **이메일 검증 완료 계정은 동일 이메일 OAuth 로그인에 자동 연결된다.** 사용자에게 "연결하시겠습니까?" 확인 단계가 없다.
2. **탈퇴는 콘텐츠 삭제가 아니라 식별자 소거다.** 리뷰 콘텐츠는 남고 작성자는 `탈퇴한 회원`·프로필은 `withdrawn-<id>` slug로 SUSPENDED. 저장·세션·identity·토큰·사진 객체는 삭제(사진 R2 객체는 사후 삭제 + 실패 시 cron 복구).
3. **ADMIN은 탈퇴할 수 없다**(`WITHDRAW_ADMIN_FORBIDDEN`) — 운영 공백 방지.
4. 게스트 온보딩의 저장·취향은 회원 전환 시 병합된다(`mergeGuestTasteSessionFromRequest`).

## 3. 위협 모델과 현재 방어

| 위협 | 방어 |
|---|---|
| 세션 탈취 | HttpOnly+Secure+SameSite=Lax, 리셋 시 전 세션 무효화 |
| 미검증 이메일 계정 탈취 | OAuth 자동 연결 거부(§1 Google 3) |
| 토큰 재사용·경합 | 소모 CAS + malformed JSON 가드, batch 원자성 |
| 제재 계정 접근 | 세션 검증 쿼리의 NOT EXISTS, 발급 전 assertMemberAccess |
| 어드민 셀프 잠금 | 탈퇴 금지 |

## 4. 거버넌스와의 관계

이 문서는 현재 상태의 기록이며 변경 승인이 아니다. §5의 결정이 내려지기 전까지 네 번째 인증 방식·auth 프레임워크 교체·Better Auth 도입은 HOLD가 유지된다.

## 5. 사람 결정이 필요한 지점

1. **자동 연결 정책의 승인 여부** — 검증된 이메일이면 확인 없이 OAuth identity를 연결하는 현재 동작을 유지할 것인가, 확인 UI를 둘 것인가.
2. **탈퇴 시 리뷰 콘텐츠** — 현재 유지(작성자 익명화) 정책을 확정할 것인가, 삭제로 바꿀 것인가. 개인정보·콘텐츠 자산 균형의 제품 결정이다.
3. **ADMIN 역할 부여 방식** — 환경 변수 이메일 매칭의 운영 수용 여부(대안: 수동 승격 + 감사).
4. **이메일 미인증 계정의 정체 정책** — VERIFY_EMAIL 미완료 계정의 만료·정리 규칙이 없다. 유지할 것인가.
