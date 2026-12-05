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

## 2026-12-05 운영 dedupe 보정과 enrollment 승인

원래 승인 해시는 운영 중복 대조 전 변환 결과였다. 실제 운영 읽기 대조에서 같은 인허가 관리번호의 중복 row와 기존 public-data license가 확인됐고, enrollment는 모든 `CANDIDATE`를 정확히 한 번씩 덮어야 하므로 원래 배치는 실행하지 않는다. 대신 원본 4,807행을 모두 보존하면서 실행 불가·중복 row만 `REVIEW`로 내린 보정 배치 16개를 아래에 고정한다. 이 보정은 공개 후보를 늘리지 않고 줄인다.

- 운영 읽기 스냅샷 SHA-256: `9f8304a6bc53844729533f9d7c949ce4f7d86be062a4e086a93ec4904e27f39a`
- 보정 후 총 row 4,807개, CANDIDATE 1,259개, REVIEW 3,505개, HIDDEN 43개
- enrollment 계획: LINK 590개, CREATE 669개, 자동 PUBLISHED 0개
- 제외/보류 사유: 같은 인허가 중복 207개, 기존 장소 2개, 기존 public-data 상태·이름·좌표·연결 불일치 86개
- LINK subject는 운영 license의 정확한 상호·주소·좌표를 사용한다. 입력 row의 지점 suffix나 부동소수점 비트 표현 차이를 임의 공개명으로 바꾸지 않으며, LINK는 기존 비공개 검수 work item에만 연결한다.
- CREATE는 운영에 같은 인허가 관리번호가 없고 기존 장소 정규화 키가 없는 대표 row만 사용한다. 같은 관리번호의 나머지 row는 `PROD_INTAKE_PERMIT_DUPLICATE`로 내려 수동 검수에 맡긴다.
- 운영 migration 장부에는 0053–0056, 0059–0060이 비적용으로 보이지만 0061–0065는 적용돼 있고 intake trigger/schema가 존재한다. 이들 migration은 이번 반입 경로와 무관하므로 본 승인에서 적용하지 않는다.
- 지정 actor는 ACTIVE verified ADMIN `code-admin`이다.

### 보정 배치와 enrollment 계획 해시

아래 파일 SHA-256과 계획 SHA-256이 정확히 일치하는 경우에만 운영 D1에 staging/enrollment할 수 있다. 각 계획은 해당 배치의 모든 `CANDIDATE`만 포함하며 REVIEW/HIDDEN row는 초안이나 검수 연결을 만들지 않는다.

| 배치 | 파싱 batchId | 배치 파일 SHA-256 | 계획 SHA-256 | 후보/검토/숨김 | LINK/CREATE |
| --- | --- | --- | --- | ---: | ---: |
| part-01-prod-dedupe | `9efe4cc1bce79ae697699b1ba78c93bafd09f832166e5cb82d57c48851c40934` | `4aa2d7a3946714c1d41157578de12791b9f2be59896e8553e9fb9c5e2b25ab9f` | `1b5c43629af8c3e91a26395191ab8837d7a7f1137b00b91bedb123b9ca396ef8` | 93/70/0 | 55/38 |
| part-02-prod-dedupe | `0f36a851292396292c13d3a76113ab606f5a1d933f765e2ca246e218d658783b` | `f806d37d3ba542eaee42e5a56eaea08253cb356f5b2690231c82be840254abad` | `4e7c63d272d5fbe23df55c762f683ae70324b15dbb78d21a4d355c15da69ef5e` | 89/116/0 | 51/38 |
| part-03-prod-dedupe | `316a820159d5ef53dcb13f6f37235620fb5e469b467b21d21b88b96b0cf8eadb` | `7d3fefe1eab03beba536f38e1bd7565b0dc10e6cad6c26cae25e266fd31f4069` | `269d84e3bbe6a41992cb1c16cd9a8d14fa79ecee91f95a036cb8d749dda50e90` | 92/156/0 | 44/48 |
| part-04-prod-dedupe | `05d2b2c239c4a209e5af5709dfeecd5810eb9e2e460edce5462d4823a9911544` | `7ce6e36f9f2419f9ba82f0854789dd96fcf9daf2be35eaff5fafb565e499cb1f` | `ba2894dfe4cd1d0d0738d666c4e478185b5952582851d5a46a34100e1b888082` | 82/93/3 | 35/47 |
| part-05-prod-dedupe | `f6d97b2578c5593ab311b07e6a6763c1ce15951afbdec6a50d08c91b8132944d` | `8a78f51652b911934fe58bd54f280b10a1199d7a10cbf4fd90e1ea2d613d8111` | `505163eea5ff7590f1e0c7b4b0806a2d46ac8aed7e50aa11a26adc2096f74a5f` | 75/113/1 | 34/41 |
| part-06-prod-dedupe | `7a5d18c443506be3581a441497f98461adca615613d81d3d946e4eb8166fabb6` | `d07a8d42a86722371495f8e610a57ff0f5ee2108dd4a8103cc92e576c672980f` | `815db83c3365ce45a96148c36d8e025d365aaabba8214fa91788beaaa82fa77a` | 86/131/0 | 48/38 |
| part-07-prod-dedupe | `f156c931c53f2c16fa8e42244b625ab346bf0ff67e5dddba3e5e2411864698cf` | `42ad44d761c0f88798cf8a74d73c6e455e09e9afa7b21cebc23ee1bd7f18bbad` | `c58b6a7e3ed422de105af67944a3a11e21050ba06f1c68ddaea341276f857b37` | 88/244/0 | 37/51 |
| part-08-prod-dedupe | `71dabc7bb849ff67261d050cb1badbea685e43754f170a5e4cfb15b86659e98d` | `f3a7c96e1a543ed29e1620c25d561e8c94c90557bba73bdd5f60d35b75b38819` | `bc0e430f5b6244b75d74ee6d6e593e4d33e23f8f6918d2c939a75cca485134f7` | 95/113/0 | 50/45 |
| part-09-prod-dedupe | `eed22cbd65899a6558d3edd559e1bcb9dff5386177a3ef3f5df83969b9807fb9` | `ba3232fe77686504d929646db851e847f6b45eb5263aa99fe538ee337a4955ea` | `efa3d6c26e99c85d63c0f299391bba062e1ca279a377072031848294d709d986` | 92/112/0 | 40/52 |
| part-10-prod-dedupe | `5893675f80e88d4c60706ab9e2c54f6209ef65869255b9b9cb5b51cd8a00895e` | `d2c7d9a90073ddc22f1d7d09b956b21d8cbd9f7812546c128995228fa6ba4b61` | `d7f8150e756814ac8f2c447894d2aeb183e56a35a5a57935809c5726ecdf5c7f` | 93/90/0 | 27/66 |
| part-11-prod-dedupe | `6d9999b8a8ea425f3069a3d43956dde73082f5a611823a8607ea597477c18d4d` | `9c10973e128e4d814f69b752ddf3eb132b269439a74ceaeadca73c353f2bf979` | `1ba7dc2506ee19f606e5f3e44bafbd7d58caeaecb2044c0e75ba5834aa801a8b` | 68/150/0 | 16/52 |
| part-12-prod-dedupe | `68565b0c7e0c920fc848c1dbb1812739d1a193145dae13129b0624ea4401f084` | `5064923c6d7506265907fb4046267ab6d54b93308d73f069ba85899e8c84f011` | `573236c89a9eae5a7ac5cdf80cadaaa5e91d72e660cbf62afc871d1179865009` | 67/126/0 | 31/36 |
| part-13-prod-dedupe | `757b02ffe1b6be31942369ae924723bf74eea7113bab8b9f0c09c40b547123db` | `044c7e9244f68b5179fbac3a44cc9b1a11cff2c10af4eea8c3fd26d4747a342d` | `f15909abbe017281721662a1f281d40c645fec39f903c9d6f97fb571f05b2163` | 72/302/0 | 37/35 |
| part-14-prod-dedupe | `f296d7fc9bc64e63f7c7c2a810d91fc4b57580891436088c24b3ba0ec9cd48a0` | `1deffcad13ef1becba2e98feb0c9e4eaf777d7b9b5523dbc2663e7a36e545093` | `441bb14f64f4ff5cc83ca5fb49f075dfe345ef79d373c818ba41611f8c131aa6` | 77/528/13 | 42/35 |
| part-15-prod-dedupe | `c90d90d767108d34d1090fc610746c631e9f351d697b6ed688bf71da140b5890` | `6322e7d90766e9c347330e77a913379d4049d6d568f5c261a8e4a41ab25232c1` | `c134178e5e1a6e947a7539108aa7bbea5681881cbb0afd46c983d4df2f202ba0` | 55/778/20 | 26/29 |
| part-16-prod-dedupe | `96ebb4f999cdcf08b4dadfebe56455660d017c94fcf28d2e080c8cfcb6bcbcff` | `0243bdca566c7dac83611b7faaceb28db209506174d0bbbb09bc87908d6f194a` | `fc25689fa0608d6d344a8f549f0b2b9c82731bce9df38a158d89719747a93b62` | 35/383/6 | 17/18 |

### 승인하는 운영 실행

이 PR 병합은 다음 범위의 운영 D1 쓰기를 승인한다.
1. 위 16개 보정 배치를 production D1의 비공개 `place_intake_batches`/`place_intake_entries`에 staging한다.
2. 위 16개 고정 계획만 `enrollPrivatePlaceIntake`로 실행해 LINK 590건과 CREATE 669건을 비공개 검수 파이프라인에 등록한다.
3. CREATE는 `DRAFT` 장소와 `SOURCE_REVIEW` work item만 만든다. `PUBLISHED` 장소, 공개 사진, R2 object, 외부 API 호출은 0건이다.
4. 실패하면 같은 해시로만 재시도한다. 내용이 바뀌면 실행을 중단하고 새 PR로 다시 고정한다.
5. rollback은 추가 공개가 없으므로 신규 DRAFT/검수 연결을 비공개 상태로 유지하거나 B09 비공개 회수 절차로 정리한다. 비공개 원본·감사 기록은 삭제하지 않는다.
