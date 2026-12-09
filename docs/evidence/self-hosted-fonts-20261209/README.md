# 서체 셀프호스트 검증 (2026-12-09)

## 배경

- 운영은 SUIT를 `cdn.jsdelivr.net/gh/sunn-us/SUIT`에서, IBM Plex Mono·Noto Sans KR을 Google Fonts에서 불러왔다.
- `sunn-us/SUIT` GitHub 저장소는 2025-09-09 제3자가 다시 만든 저장소다(커밋 2개, 별 0). 원작자는 `sun-typeface/SUIT`로 옮겼다.
  - jsdelivr의 `@2.0.6`·`@main` 경로는 이미 `body{background-image:url(<외부 추적 픽셀>)}` CSS를 준다.
  - 운영이 쓰던 버전 미지정 URL만 옛 `2.0.5` 캐시로 해석돼 지금까지 무사했다. 새 버전 태그가 생기면 운영 전 페이지에 임의 CSS가 들어올 수 있었다.

## 파일 출처와 무결성

| 서체 | 출처 | 검증 |
| --- | --- | --- |
| SUIT 400–900 (6개) | `sun-typeface/SUIT` 태그 `v2.0.5` | sha256이 jsdelivr의 `sun-typeface/SUIT@2.0.5`와 운영이 받던 `sunn-us/SUIT@2.0.5` 파일 모두와 일치 |
| IBM Plex Mono 500·600 (분할 10개) | `IBM/plex` 태그 `@ibm/plex-mono@2.5.0` | GitHub git blob SHA 일치. 저작권자 배포본이라 OFL Reserved Font Name 문제 없음 |

`app/styles/fonts/manifest.json`에 파일별 sha256을 고정했고 `tests/unit/self-hosted-fonts.test.ts`가 대조한다. SUIT는 현대 한글 11,172자를 모두 포함해(브라우저 폭 측정으로 확인) Noto Sans KR 웹폰트를 제거해도 한글 fallback이 생기지 않는다.

## 화면 비교 — 픽셀 차이 0

같은 로컬 dev 서버에서 `root.tsx`·CSP 변경만 stash/pop 해 전후를 캡처했다. `document.fonts.ready`까지 기다렸다.

| 화면 | 데스크톱 1440 | 모바일 390 | 서체 출처 전 → 후 |
| --- | ---: | ---: | --- |
| `/` | 0px | 0px | jsdelivr·gstatic → 앱 origin |
| `/places` | 0px | 0px | 〃 |
| `/maps/bar` | 0px | 0px | 〃 |
| `/places/sample-chonnam-ramen` | 0px | 0px | 〃 |

로드된 서체 종류(SUIT 굵기·Plex 굵기)도 화면마다 전후가 같다: `font-hosts-and-faces.json`. 첨부 PNG는 변경 후 화면이다.

## designsrc audit 전후

| cycle | 대상 | fail findings | `external-fonts` | `external-requests` |
| --- | --- | ---: | ---: | ---: |
| `c2-20261209` | `main` `130e1c3f` | 206 | 168 | 24 |
| `c3-20261209-fonts-branch` | 이 브랜치 | 14 | 0 | 0 |

남은 14건은 모두 검색 placeholder 대비(`contrast-text` 12, detect `low-contrast` 2)이며 이 PR 범위 밖이다.
