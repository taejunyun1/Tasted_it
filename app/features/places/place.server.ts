import { and, asc, desc, eq, gte, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { BatchItem } from "drizzle-orm/batch";

import type { AppDb } from "../../db/client.server";
import {
  categories,
  currentVotes,
  voteEvents,
  placeCategories,
  placeLivenessStates,
  placeHoursObservations,
  placeParkingObservations,
  placePhoneObservations,
  placeOperatingHours,
  placeSlugRedirects,
  places,
} from "../../db/schema";
import { applyRatingSnapshotData, attachLatestNonStaleRatingSnapshots, buildRatingSnapshotQueries, ratingSnapshotDataFromRows } from "../ratings/recompute.server";
import { eligibleVoteCondition } from "../ratings/reviewer-publication.server";
import type {
  AdminPlaceSummary,
  PlaceDetail,
  PlaceFilters,
  PlaceImportRow,
  PlaceSummary,
} from "./place.types";
import { publicVenueVisibilityCondition } from "./public-venue-visibility.server";
import { attachTempCatalog } from "../temp-catalog/temp-catalog.server";
import { PUBLIC_PLACE_PAGE_SIZE } from "./public-place-pagination";
import { informationDate, publicObservedHours, publicObservedParking, publicObservedPhone, publicOperatingDays } from "./public-information";
import { reviewedPlacePhotoOriginal } from "../poi-media/photo-original-sources";
import { VISUAL_IMAGE_OBJECT_POSITIONS } from "../poi-media/visual-image-focal-points";

interface UpsertPlaceInput {
  id: string;
  row: PlaceImportRow;
  now: string;
}

export async function listAdminPlaces(db: AppDb): Promise<AdminPlaceSummary[]> {
  return db
    .select({
      id: places.id,
      slug: places.slug,
      name: places.name,
      status: places.status,
      categoryName: categories.name,
      updatedAt: places.updatedAt,
    })
    .from(places)
    .innerJoin(placeCategories, eq(placeCategories.placeId, places.id))
    .innerJoin(categories, eq(categories.id, placeCategories.categoryId))
    .where(eq(placeCategories.isPrimary, true))
    .orderBy(asc(places.name), asc(places.id));
}

export async function importPlaceRows(
  db: AppDb,
  input: { rows: PlaceImportRow[]; ids: string[]; now: string },
): Promise<void> {
  if (input.rows.length !== input.ids.length) {
    throw new Error("PLACE_IMPORT_ID_COUNT_MISMATCH");
  }

  const statements: BatchItem<"sqlite">[] = [];
  for (const [index, row] of input.rows.entries()) {
    const [existing, category] = await Promise.all([
      db.query.places.findFirst({ where: eq(places.slug, row.slug) }),
      db.query.categories.findFirst({
        where: eq(categories.slug, row.primaryCategory),
      }),
    ]);
    if (!category)
      throw new Error(`PRIMARY_CATEGORY_NOT_FOUND:${row.primaryCategory}`);

    const id = existing?.id ?? input.ids[index];
    const values = {
      id,
      slug: row.slug,
      name: row.name,
      status: row.status,
      address: row.address,
      neighborhood: row.neighborhood,
      latitude: row.latitude,
      longitude: row.longitude,
      phone: row.phone,
      parkingSummary: row.parkingSummary,
      heroImageUrl: row.heroImageUrl,
      kakaoPlaceId: row.kakaoPlaceId,
      searchText: row.searchText,
      createdAt: existing?.createdAt ?? input.now,
      updatedAt: input.now,
    };

    statements.push(
      db
        .insert(places)
        .values(values)
        .onConflictDoUpdate({
          target: places.slug,
          set: {
            name: values.name,
            status: values.status,
            address: values.address,
            neighborhood: values.neighborhood,
            latitude: values.latitude,
            longitude: values.longitude,
            phone: values.phone,
            parkingSummary: values.parkingSummary,
            heroImageUrl: values.heroImageUrl,
            kakaoPlaceId: values.kakaoPlaceId,
            searchText: values.searchText,
            updatedAt: values.updatedAt,
          },
        }),
      ...(existing
        ? [
            db
              .update(placeCategories)
              .set({ isPrimary: false })
              .where(eq(placeCategories.placeId, id)),
          ]
        : []),
      db
        .insert(placeCategories)
        .values({ placeId: id, categoryId: category.id, isPrimary: true })
        .onConflictDoUpdate({
          target: [placeCategories.placeId, placeCategories.categoryId],
          set: { isPrimary: true },
        }),
    );
  }

  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

function publicFilterConditions(filters: PlaceFilters, slug?: string) {
  const conditions: SQL[] = [];
  if (filters.tempOnly) {
    conditions.push(sql`exists (select 1 from temp_catalog_entries t join temp_catalog_batches b on b.id=t.batch_id where t.place_id=${places.id} and b.status='PUBLISHED')`);
  } else if (filters.excludeTempCatalog) {
    // Temp-owned beta places are an internal review lane; reused canonical places stay public.
    conditions.push(sql`not exists (select 1 from temp_catalog_entries t join temp_catalog_batches b on b.id=t.batch_id where t.place_id=${places.id} and t.owns_place=1 and b.status='PUBLISHED')`);
  }

  if (slug) conditions.push(eq(places.slug, slug));
  if (filters.categorySlug) {
    conditions.push(eq(categories.slug, filters.categorySlug));
  }
  if (filters.query?.trim()) {
    const value = filters.query.trim().toLocaleLowerCase("ko-KR");
    // Search text is literal, not SQL wildcard syntax. instr also avoids D1's
    // LIKE-pattern length limit while keeping ASCII case-insensitive matching.
    conditions.push(
      or(
        sql`instr(lower(${places.searchText}), ${value}) > 0`,
        sql`instr(lower(${places.name}), ${value}) > 0`,
        sql`instr(lower(${places.address}), ${value}) > 0`,
      )!,
    );
  }
  if (filters.bbox) {
    const [west, south, east, north] = filters.bbox;
    conditions.push(
      gte(places.longitude, west),
      lte(places.longitude, east),
      gte(places.latitude, south),
      lte(places.latitude, north),
    );
  }

  return and(...conditions);
}

export function publicConditions(filters: PlaceFilters, slug?: string) {
  return and(
    eq(places.status, "PUBLISHED"),
    eq(placeCategories.isPrimary, true),
    publicVenueVisibilityCondition(),
    publicFilterConditions(filters, slug),
  );
}

function recommendationLivenessCondition() {
  return sql<boolean>`not exists (
    select 1 from ${placeLivenessStates} pls
    where pls.place_id = ${places.id}
      and pls.recommendation_excluded = 1
  )`;
}

type VoteCounts = {
  positive: number;
  negative: number;
  userPositive: number;
  userNegative: number;
  reviewerPositive: number;
  reviewerNegative: number;
};

function buildEligibleVoteCountsQuery(db: AppDb, placeIds: string[]) {
  const ids = [...new Set(placeIds)];
  if (!ids.length) return null;
  return db
    .select({
      placeId: currentVotes.placeId,
      positive: sql<number>`coalesce(sum(case when ${currentVotes.value} = 1 then 1 else 0 end), 0)`,
      negative: sql<number>`coalesce(sum(case when ${currentVotes.value} = -1 then 1 else 0 end), 0)`,
      userPositive: sql<number>`coalesce(sum(case when ${voteEvents.source} = 'GENERAL' and ${currentVotes.value} = 1 then 1 else 0 end), 0)`,
      userNegative: sql<number>`coalesce(sum(case when ${voteEvents.source} = 'GENERAL' and ${currentVotes.value} = -1 then 1 else 0 end), 0)`,
      reviewerPositive: sql<number>`coalesce(sum(case when ${voteEvents.source} = 'REVIEWER' and ${currentVotes.value} = 1 then 1 else 0 end), 0)`,
      reviewerNegative: sql<number>`coalesce(sum(case when ${voteEvents.source} = 'REVIEWER' and ${currentVotes.value} = -1 then 1 else 0 end), 0)`,
    })
    .from(currentVotes)
    .leftJoin(voteEvents, eq(voteEvents.id, currentVotes.eventId))
    .where(and(sql`${currentVotes.placeId} in (select value from json_each(${JSON.stringify(ids)}))`, eligibleVoteCondition()))
    .groupBy(currentVotes.placeId);
}

type EligibleVoteCountRow = {
  placeId: string;
  positive: number;
  negative: number;
  userPositive: number;
  userNegative: number;
  reviewerPositive: number;
  reviewerNegative: number;
};

function voteCountsFromRows(rows: EligibleVoteCountRow[]) {
  return new Map(rows.map((row) => [row.placeId, {
    positive: Number(row.positive),
    negative: Number(row.negative),
    userPositive: Number(row.userPositive),
    userNegative: Number(row.userNegative),
    reviewerPositive: Number(row.reviewerPositive),
    reviewerNegative: Number(row.reviewerNegative),
  }]));
}

async function loadEligibleVoteCounts(db: AppDb, placeIds: string[]) {
  const query = buildEligibleVoteCountsQuery(db, placeIds);
  if (!query) return new Map<string, VoteCounts>();
  return voteCountsFromRows(await query);
}

async function selectPublicPlaces(
  db: AppDb,
  filters: PlaceFilters,
  slug?: string,
  options: {
    maxLimit?: number;
    recommendationCandidates?: boolean;
    recommendationOrder?: boolean;
    offset?: number;
    includeTempCatalog?: boolean;
    withRatingSnapshots?: boolean;
  } = {},
): Promise<PlaceDetail[]> {
  const conditions = [publicConditions(filters, slug)];
  if (options.recommendationCandidates) {
    conditions.push(recommendationLivenessCondition());
  }
  const rows = await db
    .select({
      id: places.id,
      slug: places.slug,
      name: places.name,
      address: places.address,
      neighborhood: places.neighborhood,
      latitude: places.latitude,
      longitude: places.longitude,
      phone: places.phone,
      parkingSummary: places.parkingSummary,
      heroImageUrl: places.heroImageUrl,
      searchText: places.searchText,
      kakaoPlaceId: places.kakaoPlaceId,
      lastVerifiedAt: places.lastVerifiedAt,
      categorySlug: categories.slug,
      categoryName: categories.name,
      categoryEmoji: categories.emoji,
    })
    .from(places)
    .innerJoin(placeCategories, eq(placeCategories.placeId, places.id))
    .innerJoin(categories, eq(categories.id, placeCategories.categoryId))
    .where(and(...conditions))
    .orderBy(
      ...(options.recommendationOrder
        ? [desc(places.lastVerifiedAt), desc(places.updatedAt), asc(places.id)]
        : [asc(places.name), asc(places.id)]),
    )
    .limit(slug ? 1 : Math.min(filters.limit ?? 100, options.maxLimit ?? 100))
    .offset(options.offset ?? 0);
  const details = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    address: row.address,
    neighborhood: row.neighborhood,
    latitude: row.latitude,
    longitude: row.longitude,
    phone: row.phone,
    parkingSummary: row.parkingSummary,
    heroImageUrl: row.heroImageUrl,
    visualImageUrl: row.heroImageUrl ? null : reviewedPlacePhotoOriginal({ id: row.id, name: row.name, address: row.address })?.imageUrl ?? null,
    searchText: row.searchText,
    kakaoPlaceId: row.kakaoPlaceId,
    informationVerifiedOn: informationDate(row.lastVerifiedAt),
    primaryCategory: {
      slug: row.categorySlug,
      name: row.categoryName,
      emoji: row.categoryEmoji,
    },
    positive: 0,
    negative: 0,
    userPositive: 0,
    userNegative: 0,
    reviewerPositive: 0,
    reviewerNegative: 0,
  }));
  // 작은 의존 쿼리들은 D1 batch로 한 왕복에 묶는다 — 프로브 실측에서 병렬 발사는
  // 62-163ms로 분산됐지만 batch는 57-63ms로 왕복 1회 비용만 낸다.
  const ids = rows.map((row) => row.id);
  const votesQuery = buildEligibleVoteCountsQuery(db, ids);
  const snapshotQueries = options.withRatingSnapshots ? buildRatingSnapshotQueries(db, ids) : null;
  const aggregatesPromise = votesQuery && snapshotQueries
    ? db.batch([votesQuery, snapshotQueries.snapshots, snapshotQueries.previousCalculations])
        .then(([voteRows, snapshotRows, previousRows]) => ({
          voteCounts: voteCountsFromRows(voteRows),
          snapshotData: ratingSnapshotDataFromRows(snapshotRows, previousRows),
        }))
    : (votesQuery
        ? votesQuery.then((voteRows) => ({ voteCounts: voteCountsFromRows(voteRows), snapshotData: null }))
        : Promise.resolve({ voteCounts: new Map<string, VoteCounts>(), snapshotData: null }));
  const [{ voteCounts, snapshotData }, tempRows] = await Promise.all([
    aggregatesPromise,
    filters.tempOnly || options.includeTempCatalog ? attachTempCatalog(db, details) : Promise.resolve(details),
  ]);

  const withVotes = tempRows.map((row) => {
    const votes = voteCounts.get(row.id);
    const cardImageUrl = row.heroImageUrl ?? row.visualImageUrl ?? null;
    return {
      ...row,
      imageObjectPosition: cardImageUrl ? (VISUAL_IMAGE_OBJECT_POSITIONS[cardImageUrl] ?? null) : null,
      positive: votes?.positive ?? 0,
      negative: votes?.negative ?? 0,
      userPositive: votes?.userPositive ?? 0,
      userNegative: votes?.userNegative ?? 0,
      reviewerPositive: votes?.reviewerPositive ?? 0,
      reviewerNegative: votes?.reviewerNegative ?? 0,
    };
  });
  return snapshotData ? applyRatingSnapshotData(withVotes, snapshotData) : withVotes;
}

export async function listPlaces(
  db: AppDb,
  filters: PlaceFilters = {},
): Promise<PlaceSummary[]> {
  return selectPublicPlaces(db, filters, undefined, { withRatingSnapshots: true });
}

export async function getPublicPlacePage(db: AppDb, filters: Omit<PlaceFilters, "limit">, page = 1) {
  if (!Number.isSafeInteger(page) || page < 1) throw new Error("PUBLIC_PLACE_PAGE_INVALID");
  // count와 rows는 서로 의존하지 않는다 — D1 왕복 한 회를 없애기 위해 병렬로 발사하고,
  // 드문 범위 초과 페이지의 rows 1회 낭비를 감수한다.
  const [countResult, placeRows] = await Promise.all([
    db.select({ total: sql<number>`count(distinct ${places.id})` })
      .from(places)
      .innerJoin(placeCategories, eq(placeCategories.placeId, places.id))
      .innerJoin(categories, eq(categories.id, placeCategories.categoryId))
      .where(publicConditions(filters)),
    selectPublicPlaces(db, { ...filters, limit: PUBLIC_PLACE_PAGE_SIZE }, undefined, { offset: (page - 1) * PUBLIC_PLACE_PAGE_SIZE, withRatingSnapshots: true }),
  ]);
  const total = Number(countResult[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / PUBLIC_PLACE_PAGE_SIZE));
  const rows = page > totalPages ? [] : placeRows;
  const start = rows.length ? (page - 1) * PUBLIC_PLACE_PAGE_SIZE + 1 : 0;
  return {
    places: rows, total, page, pageSize: PUBLIC_PLACE_PAGE_SIZE, totalPages,
    start, end: start ? start + rows.length - 1 : 0, outOfRange: page > 1 && !rows.length,
  };
}

export async function listRecommendationCandidates(
  db: AppDb,
  filters: PlaceFilters = {},
): Promise<PlaceSummary[]> {
  return selectPublicPlaces(
    db,
    { ...filters, excludeTempCatalog: true, limit: Math.min(filters.limit ?? 500, 500) },
    undefined,
    {
      maxLimit: 500,
      recommendationCandidates: true,
      recommendationOrder: true,
      withRatingSnapshots: true,
    },
  );
}

export async function getPublicPlaceCounts(db: AppDb, filters: PlaceFilters = {}) {
  const [row] = await db.select({
    count: sql<number>`count(distinct case when ${publicFilterConditions({ bbox: filters.bbox }) ?? sql`1`} then ${places.id} end)`,
    overallCount: sql<number>`count(distinct ${places.id})`,
    west: sql<number | null>`min(${places.longitude})`,
    south: sql<number | null>`min(${places.latitude})`,
    east: sql<number | null>`max(${places.longitude})`,
    north: sql<number | null>`max(${places.latitude})`,
  }).from(places)
    .innerJoin(placeCategories, eq(placeCategories.placeId, places.id))
    .innerJoin(categories, eq(categories.id, placeCategories.categoryId))
    .where(publicConditions({ ...filters, bbox: undefined }));
  const count = Number(row?.count ?? 0), overallCount = Number(row?.overallCount ?? 0);
  let overallBounds: [number, number, number, number] | null = null;
  if (overallCount > 0 && row && [row.west, row.south, row.east, row.north].every((value) => typeof value === "number" && Number.isFinite(value))
    && row.west! >= 124 && row.east! <= 132 && row.south! >= 33 && row.north! <= 39) {
    overallBounds = [Math.max(124, row.west! - 0.001), Math.max(33, row.south! - 0.001), Math.min(132, row.east! + 0.001), Math.min(39, row.north! + 0.001)];
  }
  return { count, overallCount, overallBounds };
}

export async function listPublicCategoryGroups(db: AppDb, filters: Omit<PlaceFilters, "categorySlug" | "limit"> = {}) {
  const parents = alias(categories, "category_parents");
  const rows = await db
    .select({
      parentId: parents.id,
      parentSlug: parents.slug,
      parentName: parents.name,
      parentEmoji: parents.emoji,
      parentSort: parents.sortOrder,
      id: categories.id,
      slug: categories.slug,
      name: categories.name,
      emoji: categories.emoji,
      sortOrder: categories.sortOrder,
      count: sql<number>`count(distinct case when ${publicFilterConditions(filters) ?? sql`1`} then ${places.id} end)`,
      overallCount: sql<number>`count(distinct case when ${publicFilterConditions({ ...filters, bbox: undefined }) ?? sql`1`} then ${places.id} end)`,
    })
    .from(categories)
    .innerJoin(parents, eq(parents.id, categories.parentId))
    .innerJoin(
      placeCategories,
      and(
        eq(placeCategories.categoryId, categories.id),
        eq(placeCategories.isPrimary, true),
      ),
    )
    .innerJoin(
      places,
      and(
        eq(places.id, placeCategories.placeId),
        eq(places.status, "PUBLISHED"),
      ),
    )
    .where(
      and(
        eq(categories.isActive, true),
        eq(parents.isActive, true),
        publicConditions({}),
      ),
    )
    .groupBy(categories.id, parents.id)
    .orderBy(asc(parents.sortOrder), asc(categories.sortOrder));
  const groups = new Map<
    string,
    {
      id: string;
      slug: string;
      name: string;
      emoji: string;
      children: Array<{
        id: string;
        slug: string;
        name: string;
        emoji: string;
        count: number;
        overallCount: number;
      }>;
    }
  >();
  for (const row of rows) {
    if (!groups.has(row.parentId))
      groups.set(row.parentId, {
        id: row.parentId,
        slug: row.parentSlug,
        name: row.parentName,
        emoji: row.parentEmoji,
        children: [],
      });
    groups
      .get(row.parentId)!
      .children.push({
        id: row.id,
        slug: row.slug,
        name: row.name,
        emoji: row.emoji,
        count: Number(row.count),
        overallCount: Number(row.overallCount),
      });
  }
  return [...groups.values()];
}

export async function listCorrectionPlaces(db: AppDb): Promise<Array<Pick<PlaceDetail, "id" | "name" | "address">>> {
  return db.select({ id: places.id, name: places.name, address: places.address }).from(places)
    .innerJoin(placeCategories, eq(placeCategories.placeId, places.id))
    .innerJoin(categories, eq(categories.id, placeCategories.categoryId))
    .where(and(publicConditions({}), sql`${places.closedAt} is null`))
    .orderBy(asc(places.name), asc(places.id)).limit(1_000);
}

export async function getPlaceBySlug(
  db: AppDb,
  slug: string,
  options: { includeTempCatalog?: boolean } = {},
): Promise<PlaceDetail> {
  const filters: PlaceFilters = options.includeTempCatalog ? {} : { excludeTempCatalog: true };
  const [place] = await selectPublicPlaces(db, filters, slug, { includeTempCatalog: options.includeTempCatalog });
  if (!place) {
    throw new Response("Place not found", {
      status: 404,
      statusText: "PLACE_NOT_FOUND",
    });
  }
  const [[withRating], hours, observations, parkingObservations, phoneObservations] = await Promise.all([
    attachLatestNonStaleRatingSnapshots(db, [place]),
    db.select({ weekday: placeOperatingHours.weekday, opensAt: placeOperatingHours.opensAt, closesAt: placeOperatingHours.closesAt, isClosed: placeOperatingHours.isClosed, lastVerifiedAt: placeOperatingHours.lastVerifiedAt })
      .from(placeOperatingHours).where(eq(placeOperatingHours.placeId, place.id)),
    db.select({ weekday: placeHoursObservations.weekday, opensAt: placeHoursObservations.opensAt, closesAt: placeHoursObservations.closesAt, isClosed: placeHoursObservations.isClosed, note: placeHoursObservations.note, sourcePublisher: placeHoursObservations.sourcePublisher, sourceUrl: placeHoursObservations.sourceUrl, sourcePublishedAt: placeHoursObservations.sourcePublishedAt, observedAt: placeHoursObservations.observedAt })
      .from(placeHoursObservations).where(eq(placeHoursObservations.placeId, place.id)),
    db.select({ availability: placeParkingObservations.availability, sourcePublisher: placeParkingObservations.sourcePublisher, sourceUrl: placeParkingObservations.sourceUrl, sourcePublishedAt: placeParkingObservations.sourcePublishedAt })
      .from(placeParkingObservations).where(eq(placeParkingObservations.placeId, place.id)),
    db.select({ phone: placePhoneObservations.phone, sourcePublisher: placePhoneObservations.sourcePublisher, sourceUrl: placePhoneObservations.sourceUrl, sourcePublishedAt: placePhoneObservations.sourcePublishedAt })
      .from(placePhoneObservations).where(eq(placePhoneObservations.placeId, place.id)),
  ]);
  const operatingHours = publicOperatingDays(hours);
  return { ...withRating, operatingHours, observedHours: operatingHours.length ? undefined : (publicObservedHours(observations) ?? undefined), observedParking: place.parkingSummary?.trim() ? undefined : (publicObservedParking(parkingObservations) ?? undefined), observedPhone: place.phone?.trim() ? undefined : (publicObservedPhone(phoneObservations) ?? undefined) };
}

export async function resolvePlaceSlugRedirect(
  db: AppDb,
  oldSlug: string,
): Promise<string | null> {
  const [result] = await db
    .select({ slug: places.slug })
    .from(placeSlugRedirects)
    .innerJoin(
      places,
      and(
        eq(places.id, placeSlugRedirects.placeId),
        eq(places.status, "PUBLISHED"),
      ),
    )
    .where(
      and(
        eq(placeSlugRedirects.oldSlug, oldSlug),
        publicVenueVisibilityCondition(),
      ),
    )
    .limit(1);
  return result?.slug ?? null;
}

export async function upsertPlace(
  db: AppDb,
  input: UpsertPlaceInput,
): Promise<{ id: string }> {
  const existing = await db.query.places.findFirst({
    where: eq(places.slug, input.row.slug),
  });
  const category = await db.query.categories.findFirst({
    where: eq(categories.slug, input.row.primaryCategory),
  });
  if (!category) throw new Error("PRIMARY_CATEGORY_NOT_FOUND");

  const id = existing?.id ?? input.id;
  const values = {
    id,
    slug: input.row.slug,
    name: input.row.name,
    status: input.row.status,
    address: input.row.address,
    neighborhood: input.row.neighborhood,
    latitude: input.row.latitude,
    longitude: input.row.longitude,
    phone: input.row.phone,
    parkingSummary: input.row.parkingSummary,
    heroImageUrl: input.row.heroImageUrl,
    kakaoPlaceId: input.row.kakaoPlaceId,
    searchText: input.row.searchText,
    createdAt: existing?.createdAt ?? input.now,
    updatedAt: input.now,
  };

  await db.batch([
    db
      .insert(places)
      .values(values)
      .onConflictDoUpdate({
        target: places.slug,
        set: {
          name: values.name,
          status: values.status,
          address: values.address,
          neighborhood: values.neighborhood,
          latitude: values.latitude,
          longitude: values.longitude,
          phone: values.phone,
          parkingSummary: values.parkingSummary,
          heroImageUrl: values.heroImageUrl,
          kakaoPlaceId: values.kakaoPlaceId,
          searchText: values.searchText,
          updatedAt: values.updatedAt,
        },
      }),
    db
      .insert(placeCategories)
      .values({ placeId: id, categoryId: category.id, isPrimary: true })
      .onConflictDoUpdate({
        target: [placeCategories.placeId, placeCategories.categoryId],
        set: { isPrimary: true },
      }),
  ]);

  return { id };
}

/** The correction chooser uses the same public-place contract as discovery. */
