# Phone observations review — 2026-12-08

Source-attributed phone observations for 132 places, extracted from the 483
already-validated blog source pages (zero additional API quota) and accepted
after full manual quote review. Applied with `scripts/seed-phone-observations.sql`
against the `place_phone_observations` table (migration 0069, PR #690).

## Pipeline

1. Offline probe over the validated source pages: phone-format candidates
   (`(02|0XX(X))-XXX(X)-XXXX` with digit boundaries) scored by label proximity
   (`전화/연락처/TEL/📞/☎`), place-name proximity, and info-section proximity.
   210 of 483 pages carried candidates; 182 places had no permit-verified phone.
2. Format validation hardened mid-review: `050x` four-digit safe-number prefixes
   must be captured whole (`0507-…`), never as mid-number fragments (`07-…`).
3. Full manual quote review of every candidate (182 places):
   - **132 accepted** — venue info-block listings with the phone beside address
     and hours, cross-checked for consistency when several sources cover the
     same place.
   - **4 rejected**:
     - `다온정` — post reviews a same-named restaurant in Iksan (063 area code);
       the number belongs to that venue, not the Gwangyang place. Flagged:
       upstream page validation passed on insufficient address evidence.
     - `일품대패광주오치점` — aggregation list post; the extracted number belongs
       to the first listed venue (고향보쌈칼국수), not this place.
     - `사계초밥` — food-truck casting context (`문의/섭외`) with two inconsistent
       mobiles across the page.
     - `전통숯불구이촌` — two sources list genuinely conflicting landlines
       (`061-791-9295` vs `061-793-3366`, different rate centres); unresolvable.
4. Consistency rules applied where sources disagreed:
   - Same last-4 digits across a `050x` proxy and a direct number = the proxy
     pair of one working line — accepted as consistent (e.g. 그집 닭한마리).
   - `050x` proxy vs landline without suffix relation = both are valid contact
     paths (proxies forward); the most recent post's number wins, landline
     preferred on ties (2대 원조대가 할매충무김밥 → landline `061-818-0030`).
   - Two distinct proxies (`0504` vs `0507`) — platform-specific safe numbers;
     most recent and majority-cited wins (수완맛있는쌈밥 → `0504-0659-6663`,
     cited by two of three sources).
   - 황금빛백반 — post lists both proxy and landline `062)941-5140`; seeded the
     landline normalized as `062-941-5140`.
5. Cross-contamination scan: zero phones shared across distinct places.
6. Local verification: 132/132 rows insert on a fresh FK-complete database;
   re-apply is a no-op (INSERT OR IGNORE on the (place_id, source_url) key).

## Trust posture

Rows record what a named external source published — they are never a
confirmation. Display shows at most one observed phone per place, only when no
permit-verified phone exists, labeled `· 출처: {publisher}({date} 게시) 기준`
and covered by the uncertainty notice. The production cross-check on 25 places
that already carry permit phones showed extraction accuracy is high: 11 exact
matches and most remaining differences are the same line reached through its
`0507` map proxy (suffix-aligned).
