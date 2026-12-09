# 검색 placeholder 대비 AA 보정 (2026-12-09)

## 원인

- 앱 CSS에는 검색창 placeholder 색 규칙이 없었다. Tailwind 4 preflight의 `::placeholder{color:color-mix(in oklab,currentcolor 50%,transparent)}`가 적용돼 잉크색 50%가 됐고, 대비가 약 3.2:1이었다.
- 지도 패널 검색창(`.map-search-row`)만 `#7b837d`를 따로 썼는데, 흰 배경에서 3.90:1이었다.
- designsrc audit `c2`·`c3`의 남은 fail 14건(`contrast-text` 12, detect `low-contrast` 2)이 전부 이 문제였다.

## 수정

`design-system.css`에 전역 `::placeholder{color:var(--color-ink-subtle)}`를 둔다(unlayered라 preflight의 `@layer base`를 이긴다). 지도 패널의 하드코딩 색은 지웠다. 어두운 배경의 입력창은 없다(어두운 배경은 버튼·칩·탭뿐).

## 측정 — 공개 화면의 placeholder 입력창 전수 (데스크톱·모바일)

| 화면 | 입력 | 전 | 후 |
| --- | --- | ---: | ---: |
| `/places` | `#place-query` (흰 배경) | 3.20:1 | **5.14:1** |
| `/maps/bar` | `#q` (`#f3f4ed`) | 3.16:1 | **4.65:1** |
| `/corrections/new` | 장소 검색 (`#fafbf8`) | 3.21:1 | **4.95:1** |
| `/corrections/new` | `#relation` (흰 배경) | 3.24:1 | **5.14:1** |

원자료: `contrast-before.json`, `contrast-after.json`. 측정 대상 경로는 `/`, `/places`, `/maps/bar`, 상세, `/courses`, `/login`, `/signup`, `/forgot-password`, `/onboarding/taste`, `/suggestions/new`, `/corrections/new`, `/reviewer/apply`이다.

## 화면 비교

같은 dev 서버에서 CSS만 stash/pop 해 8장을 비교했다.

- `/`, 상세: 0px
- `/maps/bar`: 645–647px. 검색창 placeholder 글자 상자 안에만 있다.
- `/places`: 1,010px. 검색창 placeholder 글자 상자 안에만 있다.

확대 비교: `placeholder-before-after.png`(왼쪽 전, 오른쪽 후).
