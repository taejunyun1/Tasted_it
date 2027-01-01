import { and, or, sql } from "drizzle-orm";
import { businessLicenseExclusions, businessLicenses, placeSourceLinks, places } from "../../db/schema";

// The non-restaurant match flags are precomputed at write time by the
// venue_visibility_*_flag triggers (0070). Evaluating the whitespace-stripping
// replace pipeline plus the json_each vocabulary scans here instead cost most of
// every browse/recommendation query: production measurement 2026-12-20 showed the
// place-name scan alone at 76.9ms / 93k rows read across 2,739 published places.
// The columns stay out of the drizzle schema on purpose: they are a database-side
// derived cache, and keeping them out of drizzle inserts/selects is what allows
// rehearsal tests pinned to historical schemas to keep inserting fixture rows.
export function publicVenueVisibilityCondition() {
  const nameDoesNotMatch = sql<boolean>`places.non_restaurant_name_match = 0`;
  const hasAdminOverride = sql<boolean>`exists (
    select 1 from ${placeSourceLinks}
    inner join ${businessLicenseExclusions}
      on ${businessLicenseExclusions.businessLicenseId} = ${placeSourceLinks.businessLicenseId}
    where ${placeSourceLinks.placeId} = ${places.id}
      and ${businessLicenseExclusions.status} = 'OVERRIDDEN'
  )`;
  const hasNoUnapprovedSourceMatch = sql<boolean>`not exists (
    select 1 from ${placeSourceLinks}
    inner join ${businessLicenses}
      on ${businessLicenses.id} = ${placeSourceLinks.businessLicenseId}
    left join ${businessLicenseExclusions}
      on ${businessLicenseExclusions.businessLicenseId} = ${businessLicenses.id}
    where ${placeSourceLinks.placeId} = ${places.id}
      and (${businessLicenseExclusions.status} is null or ${businessLicenseExclusions.status} <> 'OVERRIDDEN')
      and business_licenses.non_restaurant_source_match = 1
  )`;
  return and(or(nameDoesNotMatch, hasAdminOverride), hasNoUnapprovedSourceMatch)!;
}

// Temp-owned beta places are an internal review lane; reused canonical places stay public.
export function notTempOwnedCondition() {
  return sql`not exists (select 1 from temp_catalog_entries t join temp_catalog_batches b on b.id=t.batch_id where t.place_id=${places.id} and t.owns_place=1 and b.status='PUBLISHED')`;
}
