# 2026-12-05 Instagram 음식점 통합 목록 반입

담당 Jay/Devin. Issue #596. 이 문서는 2026-12-05 Instagram 통합 원본을 Re:Taste 비공개 장소 반입 형식으로 변환하는 절차와 운영 실행 경계를 고정한다. 실제 원본, 사진, 외부 게시물 URL, 생성된 실데이터 JSON은 저장소에 싣지 않고 로컬 운영 증빙으로만 보관한다.

## 입력과 사진 결정

- 로컬 통합 원본은 8개 출처 5,470행이다. 이름이 없는 1행을 제외한 5,469행을 변환 입력으로 사용했다.
- 입력 생성기는 동일 상호·지점·정규화 주소만 묶어 4,807개 반입 행을 만들었다. 상호가 같아도 주소가 다른 행은 자동 병합하지 않는다.
- 사용자 지시에 따라 별도 사진 권리 검수는 생략하고 기존 Re:Taste 출처 명시 방식으로 갈음한다. 그러나 이번 반입은 사진 파일을 복사하거나 R2에 올리지 않는다. intake의 `photo`는 모두 `NOT_SUPPLIED`다. 공개 장소에 사진을 연결하는 일은 이 문서의 승인 범위가 아니며 별도 PR과 출처·회수 근거가 필요하다.
- 메모에는 출처 계정, 통합 원본 행 수, 매칭된 인허가 관리번호, 대표 원문 URL만 넣는다. 사진 파일 경로와 바이너리는 넣지 않는다.

## 변환 규칙

`scripts/build-instagram-place-intake.mjs`는 `retaste-instagram-place-source-v1` JSON과 지방자치단체 인허가 CSV 디렉터리를 읽어 `retaste-place-intake-v1` 배치를 만든다.

1. 인허가 CSV는 `좌표정보(X/Y)`를 기존 EPSG:5174 → WGS84 변환식으로 변환한다. 유료 지오코딩이나 외부 지도 API는 사용하지 않는다.
2. 우선 원본에 보존된 인허가 관리번호로 매칭하고, 없으면 정규화 상호+도로명/지번주소로만 보수적으로 매칭한다. 매칭되지 않으면 좌표를 추정하지 않고 `REVIEW`로 둔다.
3. 매칭된 인허가의 도로명주소를 반입 주소로 사용한다. 동네는 원본 주소, 인허가 지번주소, 도로명주소 괄호 순으로만 추출한다.
4. 분류는 상호·분류·메뉴의 명시적 음식 표현으로 제한한다. 주점은 `REVIEW`, 식음료가 아니거나 분류 불가는 공개 후보에서 제외한다. 타지역은 `HIDDEN`이다.
5. `인허가상 영업`이 아니거나 좌표·동네·분류가 부족하면 `REVIEW`다. 자동 공개는 하지 않는다.
6. 기존 enrollment 계획이 배치당 최대 100개 후보만 허용하므로 배치당 `CANDIDATE` 100개, 총 1,000행, 1.45MB를 넘지 않게 나눈다.

## 2026-12-05 생성 결과

실데이터 산출물은 `/Users/jaysong/Downloads/instagram_place_intake_build_20261205/`에만 있다. 인허가 CSV는 `/Users/jaysong/Downloads/instagram_intake_localdata_20261205/`에만 있다.

- 변환 입력 5,469행, 정규화 중복 제거 후 4,807행
- 배치 16개
- 변환기 기준 `CANDIDATE` 1,556 / `REVIEW` 3,208 / `HIDDEN` 43
- 최종 `parsePlaceIntake` 기준 `CANDIDATE` 1,554 / `REVIEW` 3,210 / `HIDDEN` 43. 후보가 줄어든 2건은 정규화 후 같은 상호·주소가 한 배치 안에서 겹쳐 `INTAKE_DUPLICATE_REVIEW`로 내려간 것이다.
- 모든 배치는 `parsePlaceIntake`를 통과했고 각 배치 후보는 100개 이하다.

배치 ID는 로컬 `parse-validation.json`에도 기록했다. 운영 실행 전 같은 입력과 해시를 다시 생성해 비교한다.

### 승인 대상 배치 해시

아래 16개 배치만 비공개 staging 대상이다. 파일 한 글자라도 달라지면 실행하지 않는다.

| 배치 | 파일 SHA-256 | 파싱 batchId | 행 | 후보/검토/숨김 |
| --- | --- | --- | ---: | --- |
| 01 | `4e15242b365789b1d442a24fed58f95e28cfa9befa9f6f4631dff78d44a1528c` | `b53b0a15af2318131f6a7d6e6cc03f8428430cb526999381ae6652b802e7f335` | 163 | 100/63/0 |
| 02 | `480ea24ab0e2b7add545c542a970ed7a37dc72f9d7331546ef08a82772d10c0c` | `5caa0da0dc1035b0baf00c2e73afa8e43ea15ff6348e21525687db12314ab753` | 205 | 100/105/0 |
| 03 | `de3b65f419c68cddcfb3c1c813aa003610ce4fc496152330c54c2672aa6be9c6` | `2456ba726edc4e644ccc6cac9601d7646810b1abf8def3aaddf354a178e5ec55` | 248 | 100/148/0 |
| 04 | `7675a09be086665f451d2dcf5e818f074bcaa43bcaa4f522e9ad0e5eb7d7bf77` | `b88d14e262b4a14381fdc62591f7f28c21e502abd621f4b0c4d3040efd5cbbc1` | 178 | 100/75/3 |
| 05 | `996a638f2a6c9b5fbaabec2366cb970742ae71abfaabd2c5094a8d77ef07a996` | `e55ff17c4a3977ebcd722a20ac457c098047530eaaa821e528f1ab1f0997ac8b` | 189 | 98/90/1 |
| 06 | `a5ca23ebdf43da081231a6175a5b87f71b950f7a6a1acf574cdca24ff8053d64` | `4be303a1a3e59386ae0f4b842bb532e5435714e967fe22b06a67ef9b8b2ce37d` | 217 | 100/117/0 |
| 07 | `7533d51bafa6b43dbfa0031abf5001e7a50bdfbfdadc16008fe8a5bc99b9e3ec` | `ada5d96d21db672c6c435f788826b886c89706abfb3c1f3b53cbb8c9d30d0e52` | 332 | 100/232/0 |
| 08 | `ae4b3302abde328927221cf12048aa34ff917b6c47c646b171d02a72f9cb58fd` | `d308e64d79537212a906a4356f90a2c36ae3c27592f1946906af657fe8f3b986` | 208 | 100/108/0 |
| 09 | `8e4000a9641242685b9c1c1024edc1e42d18125272d00aa4f25fa9a54e115e8f` | `5b8a2b9b94b526b60ee2e62a25728c068f1c486e5757d5f75d4ca1ba08a2ff69` | 204 | 100/104/0 |
| 10 | `1874deb325a281b2b0924e349b24d569fe55591c8090b2e8b995dc15c3dc446a` | `0d72a224a9294a65b5fa5d339a13bbf9d4ae2622abe84cb3ca20206dd4321bd5` | 183 | 100/83/0 |
| 11 | `6c7a7f66290326782bb99597a1a51ef13efd16e78faea6dc6f20a7aa5165628d` | `9449c1b875ff22d2ea808766f56345769aef6fea6ebbe87678020d42345eff0a` | 218 | 100/118/0 |
| 12 | `b5b48be128e9a0744b0204e30c85f69d56ac0ebb114495e458dde168e2b3c71d` | `89c845d829d44901c5ebbe298b9a6b633aa161efffd4afad82bef999b0aa7c11` | 193 | 100/93/0 |
| 13 | `9c22da0c78fb928e5dfafff2e046c9bbbfabb671a73f3efddfac583b02edde6e` | `812ae9d7693aad4898089e8e0a48c4d5f6b319ae1ab8f6bb3f5b69ae304d49e3` | 374 | 100/274/0 |
| 14 | `7a0b0f2f8c9d06ffdf99bbcd8041e623530d4f264372880b5f3c3a6ae53b9c84` | `2c14a707d3af963d2b06de05d04a57ccb7887e0a39107c6a57d27a8020481fd6` | 618 | 100/505/13 |
| 15 | `7b4c6975eb80fc730396527663a53006601817bdca12dffdde58cd78f1a2c843` | `5035d8c8eb657a7c71d59bb4c1d1eacf485a2dec4b39a086694919566d3da42d` | 853 | 100/733/20 |
| 16 | `f4939a9055787afa6152e6397bd48d84ae348e06a7d416d4ca767944d90cf74e` | `b101156e40fb6b41210fc6e479e47551cc298675a90bd74b7b73e6436c2cadc8` | 424 | 56/362/6 |

## 운영 실행 경계

이 PR이 승인하는 운영 쓰기는 병합 뒤 위 표에 고정한 16개 배치의 비공개 staging뿐이다. staging은 `place_intake_batches`와 `place_intake_entries`만 쓰며 공개 장소, 초안, 검수 항목, 사진, R2를 쓰지 않는다. 검수 등록과 그 후속 공개는 아래 조건을 충족한 별도 승인 실행서에서만 진행한다.

1. 대상 Worker·D1 계정과 ID, Time Travel 복구 지점, 최신 migration 적용 상태를 확인한다.
2. 16개 배치를 순서대로 `stagePrivatePlaceIntake`에 넣고 각 `batchId`, 행 수, `READY` 상태, 재실행 `EXISTING`을 확인한다. 이 단계는 비공개 `place_intake_batches`와 `place_intake_entries`만 쓴다.
3. 검수 등록은 자동 CREATE만으로 진행하지 않는다. 기존 장소, 기존 public-data license, 기존 review work item과의 중복을 운영 읽기 전용으로 먼저 대조하고 LINK/CREATE/제외를 배치별로 고정한다. 각 계획은 `retaste-intake-enrollment-v1`, 최대 100개 entry, 배치의 모든 `CANDIDATE`를 정확히 한 번씩 포함해야 한다.
4. 계획 SHA-256, 배치 파일 SHA-256, 배치 ID, LINK/CREATE/제외 건수, 지정 ADMIN을 실행 PR 또는 승인 기록에 고정한다. 고정되지 않은 대량 CREATE는 금지한다.
5. 신규 `PUBLISHED` 0을 기본값으로 한다. 공개는 B09 검수와 별도 승인 후에만 진행한다.

## 실패와 rollback

- staging 중 실패하면 같은 파일을 다시 넣기 전에 배치 상태와 행 검증을 읽는다. 동일 입력의 정상 재실행은 `EXISTING`이다.
- enrollment가 실패하면 이미 `READY`인 비공개 보관본은 유지하고, 검수 연결·초안 쓰기가 부분 적용됐는지 감사와 테이블을 읽는다. 재시도는 같은 계획 해시로만 한다.
- 잘못 공개된 장소가 생기면 추가 공개를 중단하고 해당 장소만 B09 회수한다. 비공개 원본, 배치, 감사 기록은 삭제하지 않는다.
- 인허가 스냅샷은 시간이 지나면 바뀔 수 있다. 운영 실행일에 상태나 좌표 근거가 바뀌면 실행을 멈추고 배치를 다시 생성한다.
