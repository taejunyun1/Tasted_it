# 디자인 토큰 alias 전환 시각 검증 (2026-12-09)

## 방법

- 같은 로컬 dev 서버(`pnpm dev`, local D1 seed)에서 CSS 변경분만 `git stash`로 되돌린 상태(전)와 적용한 상태(후)를 Playwright Chromium으로 캡처했다.
- 애니메이션·전환은 캡처 시 끄고 `reducedMotion: reduce`로 고정했다. 픽셀 비교는 PIL `ImageChops.difference`로 했다.
- 로컬에서는 지도 SDK가 로드되지 않아(`지도를 불러오지 못했습니다`) 실제 핀이 렌더되지 않는다. 핀은 홈 화면에 `.map-pin` 픽스처를 주입해 별도로 비교했다.

## 화면 픽셀 비교 — 전후 차이 0

| 화면 | 데스크톱 1440 | 모바일 390 |
| --- | ---: | ---: |
| `/` | 0px | 0px |
| `/places` | 0px | 0px |
| `/maps/bar` | 0px | 0px |
| `/places/sample-chonnam-ramen` | 0px | 0px |

`:root` 계산값도 `--bg/--text/--muted/--border/--accent/--signal/--color-*/--surface-page`가 전후 동일했다. 새로 생긴 값은 `--color-ink-subtle: #667068` 하나다(기존 `--muted` 실효값).

## 지도 핀 — 의도한 통합 변경

`#1f6146`(rgb 31,97,70) 녹색이 `--color-accent`(#2d674d, rgb 45,103,77)로 바뀐 곳만 달라졌다. 알파값은 유지했다.

| 상태 | 속성 | 전 | 후 |
| --- | --- | --- | --- |
| `.influence-medium` | box-shadow | rgba(31,97,70,.25) | accent 25% |
| `.influence-high` | box-shadow | rgba(31,97,70,.38) | accent 38% |
| `.is-selected` (애니메이션 종료값) | box-shadow | rgba(31,97,70,.42) | accent 42% |
| `:hover` | border-color | rgb(31,97,70) | rgb(45,103,77) |
| `:focus-visible` | outline | rgba(31,97,70,.35) | accent 35% |

기본 핀의 테두리·그림자와 선택 핀의 테두리·outline 색은 뒤쪽 atlas 규칙(`--atlas-ink`, `--atlas-tangerine`)이 덮어쓰므로 변화가 없다. 비교 이미지: `pins-before-after.png`(위 전, 아래 후). 계산값: `pins-before.json`, `pins-after.json`.
