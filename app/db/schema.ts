import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
export { tempCatalogBatches, tempCatalogEntries } from "../features/temp-catalog/temp-catalog.schema";
export { tempPhotoSupplementBatches, tempPhotoSupplements } from "../features/temp-catalog/temp-photo-supplement.schema";

const timestamps = {
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
};

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  role: text("role", { enum: ["USER", "REVIEWER", "ADMIN"] })
    .notNull()
    .default("USER"),
  passwordHash: text("password_hash"),
  passwordSalt: text("password_salt"),
  emailVerifiedAt: text("email_verified_at"),
  ...timestamps,
});

export const tasteBadges = sqliteTable(
  "taste_badges",
  {
    id: text("id").primaryKey(),
    category: text("category", { enum: ["FOOD", "TASTE", "STYLE"] }).notNull(),
    label: text("label").notNull().unique(),
    headlineNoun: text("headline_noun").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    ...timestamps,
  },
  (table) => [index("taste_badges_category_active_idx").on(table.category, table.isActive, table.sortOrder)],
);

export const userTasteBadges = sqliteTable(
  "user_taste_badges",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    badgeId: text("badge_id").notNull().references(() => tasteBadges.id, { onDelete: "restrict" }),
    source: text("source", { enum: ["USER", "NAVER", "GOOGLE", "INFERRED"] }).notNull(),
    score: real("score").notNull(),
    evidenceJson: text("evidence_json").notNull().default("{}"),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.badgeId, table.source] }),
    index("user_taste_badges_user_score_idx").on(table.userId, table.score),
    index("user_taste_badges_badge_idx").on(table.badgeId),
  ],
);

export const authIdentities = sqliteTable(
  "auth_identities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["GOOGLE", "NAVER"] }).notNull(),
    providerSubject: text("provider_subject").notNull(),
    providerEmail: text("provider_email").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("auth_identities_provider_subject_uidx").on(
      table.provider,
      table.providerSubject,
    ),
    uniqueIndex("auth_identities_provider_user_uidx").on(
      table.provider,
      table.userId,
    ),
    index("auth_identities_user_idx").on(table.userId),
  ],
);

export const oauthRequests = sqliteTable(
  "oauth_requests",
  {
    id: text("id").primaryKey(),
    provider: text("provider", { enum: ["GOOGLE", "NAVER"] })
      .notNull()
      .default("GOOGLE"),
    flow: text("flow", { enum: ["LOGIN", "CONNECT", "DISCONNECT"] })
      .notNull()
      .default("LOGIN"),
    stateHash: text("state_hash").notNull().unique(),
    nonce: text("nonce").notNull(),
    codeVerifier: text("code_verifier"),
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    returnTo: text("return_to").notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("oauth_requests_expiry_idx").on(
      table.expiresAt,
      table.consumedAt,
    ),
  ],
);

export const accountTokens = sqliteTable(
  "account_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    purpose: text("purpose", { enum: ["VERIFY_EMAIL", "RESET_PASSWORD"] }).notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("account_tokens_user_purpose_idx").on(table.userId, table.purpose, table.expiresAt)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  emoji: text("emoji").notNull(),
  parentId: text("parent_id"),
  description: text("description"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  ...timestamps,
});

export const places = sqliteTable(
  "places",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    status: text("status", { enum: ["DRAFT", "PUBLISHED", "HIDDEN"] })
      .notNull()
      .default("DRAFT"),
    address: text("address").notNull(),
    neighborhood: text("neighborhood").notNull(),
    latitude: real("latitude").notNull(),
    longitude: real("longitude").notNull(),
    phone: text("phone"),
    parkingSummary: text("parking_summary"),
    heroImageUrl: text("hero_image_url"),
    kakaoPlaceId: text("kakao_place_id"),
    searchText: text("search_text").notNull(),
    lastVerifiedAt: text("last_verified_at"),
    closedAt: text("closed_at"),
    voteRevision: integer("vote_revision").notNull().default(0),
    ...timestamps,
  },
  (table) => [
    index("places_status_idx").on(table.status),
    index("places_search_text_idx").on(table.searchText),
  ],
);

export const placePoiMedia = sqliteTable(
  "place_poi_media",
  {
    id: text("id").primaryKey().notNull(),
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    state: text("state", { enum: ["STAGED", "PUBLISHED", "WITHDRAWN"] }).notNull().default("STAGED"),
    sourceUrl: text("source_url").notNull(),
    attribution: text("attribution").notNull(),
    rightsBasis: text("rights_basis", { enum: ["OWN_WORK", "MERCHANT_PERMISSION", "KOGL_1", "OPEN_LICENSE"] }).notNull(),
    rightsEvidence: text("rights_evidence").notNull(),
    sha256: text("sha256").notNull(),
    byteSize: integer("byte_size").notNull(),
    contentType: text("content_type", { enum: ["image/jpeg"] }).notNull(),
    reviewedAt: text("reviewed_at").notNull(),
  },
  (table) => [
    index("place_poi_media_public_idx").on(table.placeId, table.state, table.reviewedAt, table.id),
  ],
);

export const placeCategories = sqliteTable(
  "place_categories",
  {
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    isPrimary: integer("is_primary", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  (table) => [
    primaryKey({ columns: [table.placeId, table.categoryId] }),
    index("place_categories_category_place_idx").on(
      table.categoryId,
      table.placeId,
    ),
  ],
);

export const voteEvents = sqliteTable(
  "vote_events",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    value: integer("value").notNull(),
    source: text("source", { enum: ["GENERAL", "REVIEWER", "LEGACY_REVIEWER"] }).notNull().default("GENERAL"),
    reviewId: text("review_id"),
    reviewVersion: integer("review_version"),
    eventType: text("event_type", {
      enum: ["CREATE", "CHANGE", "WITHDRAW"],
    }).notNull(),
    previousEventId: text("previous_event_id"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("vote_events_place_user_idx").on(table.placeId, table.userId),
  ],
);

export const currentVotes = sqliteTable(
  "current_votes",
  {
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => voteEvents.id, { onDelete: "restrict" }),
    value: integer("value").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.placeId, table.userId] })],
);

export const savedPlaces = sqliteTable(
  "saved_places",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.placeId] })],
);

export const businessLicenses = sqliteTable(
  "business_licenses",
  {
    id: text("id").primaryKey(),
    sourceType: text("source_type", { enum: ["GENERAL_RESTAURANT", "REST_CAFE", "BAKERY", "ENTERTAINMENT_BAR"] }).notNull(),
    sourceManagementNo: text("source_management_no").notNull(),
    businessName: text("business_name").notNull(),
    businessSubtype: text("business_subtype"),
    salesStatusCode: text("sales_status_code"),
    salesStatusName: text("sales_status_name"),
    detailStatusCode: text("detail_status_code"),
    detailStatusName: text("detail_status_name"),
    normalizedStatus: text("normalized_status", { enum: ["OPEN", "TEMPORARILY_CLOSED", "CLOSED", "UNKNOWN"] }).notNull(),
    lotAddress: text("lot_address"),
    roadAddress: text("road_address"),
    phone: text("phone"),
    sourceX: real("source_x"),
    sourceY: real("source_y"),
    latitude: real("latitude"),
    longitude: real("longitude"),
    regionCode: text("region_code", { enum: ["GWANGJU", "JEONNAM"] }).notNull(),
    sourceUpdatedAt: text("source_updated_at"),
    rawPayload: text("raw_payload").notNull(),
    reviewStatus: text("review_status", { enum: ["PENDING", "APPROVED", "REJECTED"] }).notNull().default("PENDING"),
    reviewReason: text("review_reason"),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: text("reviewed_at"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("business_licenses_source_idx").on(table.sourceType, table.sourceManagementNo),
    index("business_licenses_candidate_idx").on(table.normalizedStatus, table.reviewStatus),
    index("business_licenses_region_idx").on(table.regionCode),
  ],
);

export const businessLicenseExclusions = sqliteTable(
  "business_license_exclusions",
  {
    businessLicenseId: text("business_license_id").primaryKey().references(() => businessLicenses.id, { onDelete: "cascade" }),
    reason: text("reason", { enum: ["CHAIN_STORE", "ADULT_ENTERTAINMENT", "NOT_RESTAURANT", "ADMIN_EXCEPTION"] }).notNull(),
    exclusionCategory: text("exclusion_category", { enum: ["CHAIN_STORE", "ADULT_ENTERTAINMENT", "BUSINESS_TYPE", "NOT_RESTAURANT", "BAD_OR_DUPLICATE_DATA", "POLICY", "OTHER"] }).notNull(),
    matchedRule: text("matched_rule"),
    chainName: text("chain_name"),
    matchedTerm: text("matched_term"),
    matchedBrand: text("matched_brand"),
    matchedAlias: text("matched_alias"),
    chainScope: text("chain_scope", { enum: ["NATIONAL_CHAIN", "REGIONAL_CHAIN", "LOCAL_CHAIN", "UNKNOWN"] }),
    matchMethod: text("match_method"),
    matchConfidence: real("match_confidence"),
    note: text("note"),
    excludedBy: text("excluded_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status", { enum: ["ACTIVE", "OVERRIDDEN", "CLEARED"] }).notNull(),
    excludedAt: text("excluded_at").notNull(),
    overriddenBy: text("overridden_by").references(() => users.id, { onDelete: "set null" }),
    overriddenAt: text("overridden_at"),
    ...timestamps,
  },
  (table) => [index("business_license_exclusions_status_idx").on(table.status, table.updatedAt)],
);

export const placeSourceLinks = sqliteTable(
  "place_source_links",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    businessLicenseId: text("business_license_id").notNull().unique().references(() => businessLicenses.id, { onDelete: "restrict" }),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("place_source_links_place_idx").on(table.placeId)],
);

export const publicDataSyncRuns = sqliteTable("public_data_sync_runs", {
  id: text("id").primaryKey(),
  sourceType: text("source_type").notNull(),
  regionCode: text("region_code").notNull(),
  addressField: text("address_field").notNull(),
  status: text("status", { enum: ["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] }).notNull(),
  nextPage: integer("next_page").notNull().default(1),
  totalCount: integer("total_count").notNull().default(0),
  fetchedCount: integer("fetched_count").notNull().default(0),
  insertedCount: integer("inserted_count").notNull().default(0),
  updatedCount: integer("updated_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  errorSummary: text("error_summary"),
  attempts: integer("attempts").notNull().default(0),
  leaseId: text("lease_id"),
  leaseExpiresAt: text("lease_expires_at"),
  cancelRequestedAt: text("cancel_requested_at"),
  requestCount: integer("request_count").notNull().default(0),
  retryCount: integer("retry_count").notNull().default(0),
  ...timestamps,
});

export const publicDataSyncGuards = sqliteTable("public_data_sync_guards", {
  id: text("id").primaryKey(), passed: integer("passed").notNull(),
});

export const adminAuditLogs = sqliteTable("admin_audit_logs", {
  id: text("id").primaryKey(),
  actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  beforeState: text("before_state"),
  afterState: text("after_state"),
  createdAt: text("created_at").notNull(),
});

export const naverLocalCategoryVerifications = sqliteTable(
  "naver_local_category_verifications",
  {
    businessLicenseId: text("business_license_id")
      .primaryKey()
      .references(() => businessLicenses.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["VERIFIED", "LIKELY", "AMBIGUOUS", "NO_MATCH", "OUT_OF_SCOPE", "FAILED", "SKIPPED"] }).notNull(),
    mappedCategoryId: text("mapped_category_id").references(() => categories.id, { onDelete: "set null" }),
    matchScore: integer("match_score").notNull(),
    specificityScore: integer("specificity_score").notNull(),
    confidenceScore: integer("confidence_score").notNull(),
    evidenceCodesJson: text("evidence_codes_json").notNull(),
    matchedCategoryPath: text("matched_category_path"),
    ruleVersion: text("rule_version").notNull(),
    inputFingerprint: text("input_fingerprint").notNull(),
    queriedAt: text("queried_at").notNull(),
    expiresAt: text("expires_at"),
    failureCode: text("failure_code"),
    ...timestamps,
  },
  (table) => [
    index("naver_local_category_verifications_status_queried_idx").on(table.status, table.queriedAt),
    index("naver_local_category_verifications_expiry_idx").on(table.expiresAt),
  ],
);

export const naverLocalCategoryRuns = sqliteTable(
  "naver_local_category_runs",
  {
    id: text("id").primaryKey(),
    mode: text("mode", { enum: ["PREVIEW", "APPLY"] }).notNull(),
    scope: text("scope", { enum: ["PENDING", "PUBLISHED"] }).notNull(),
    status: text("status", { enum: ["RUNNING", "COMPLETED", "FAILED", "SKIPPED"] }).notNull(),
    afterBusinessLicenseId: text("after_business_license_id"),
    requestedLimit: integer("requested_limit").notNull(),
    scannedCount: integer("scanned_count").notNull().default(0),
    verifiedCount: integer("verified_count").notNull().default(0),
    changeCount: integer("change_count").notNull().default(0),
    conflictCount: integer("conflict_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    apiCallCount: integer("api_call_count").notNull().default(0),
    regionCode: text("region_code", { enum: ["GWANGJU", "JEONNAM"] }),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    errorCode: text("error_code"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  },
  (table) => [
    index("naver_local_category_runs_status_started_idx").on(table.status, table.startedAt),
    index("naver_local_category_runs_region_started_idx").on(table.regionCode, table.startedAt),
  ],
);

/**
 * v5 is a derived, shadowable classification profile. It deliberately stores
 * only stable category slugs and evidence codes rather than provider payloads.
 */
export const placeCategoryV5Profiles = sqliteTable(
  "place_category_v5_profiles",
  {
    placeId: text("place_id").primaryKey().references(() => places.id, { onDelete: "cascade" }),
    primaryCategorySlug: text("primary_category_slug").notNull(),
    secondaryCategorySlugsJson: text("secondary_category_slugs_json").notNull().default("[]"),
    traitsJson: text("traits_json").notNull().default("[]"),
    foodPlaceScore: integer("food_place_score").notNull(),
    state: text("state", { enum: ["GREEN", "YELLOW", "ORANGE", "RED"] }).notNull(),
    decision: text("decision", { enum: ["AUTO", "MANUAL", "EXCLUDE"] }).notNull(),
    evidenceCodesJson: text("evidence_codes_json").notNull().default("[]"),
    reasonCodesJson: text("reason_codes_json").notNull().default("[]"),
    algorithmVersion: text("algorithm_version").notNull(),
    lastClassifiedAt: text("last_classified_at").notNull(),
    appliedAt: text("applied_at"),
    ...timestamps,
  },
  (table) => [
    index("place_category_v5_state_score_idx").on(table.state, table.foodPlaceScore),
    index("place_category_v5_version_classified_idx").on(table.algorithmVersion, table.lastClassifiedAt),
  ],
);

export const placeCategoryV5Runs = sqliteTable(
  "place_category_v5_runs",
  {
    id: text("id").primaryKey(),
    mode: text("mode", { enum: ["SHADOW", "APPLY_VERIFIED"] }).notNull(),
    status: text("status", { enum: ["RUNNING", "COMPLETED", "FAILED", "SKIPPED"] }).notNull(),
    requestedLimit: integer("requested_limit").notNull(),
    scannedCount: integer("scanned_count").notNull().default(0),
    storedCount: integer("stored_count").notNull().default(0),
    verifiedApplyCount: integer("verified_apply_count").notNull().default(0),
    manualCount: integer("manual_count").notNull().default(0),
    excludedCount: integer("excluded_count").notNull().default(0),
    errorCode: text("error_code"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  },
  (table) => [index("place_category_v5_runs_status_started_idx").on(table.status, table.startedAt)],
);

/** Source-attributed hours observations: what a named external source published, kept separate from administrator-confirmed hours. */
export const placeHoursObservations = sqliteTable(
  "place_hours_observations",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    opensAt: text("opens_at"),
    closesAt: text("closes_at"),
    isClosed: integer("is_closed", { mode: "boolean" }).notNull().default(false),
    note: text("note"),
    sourcePublisher: text("source_publisher").notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceQuote: text("source_quote").notNull(),
    sourcePublishedAt: text("source_published_at"),
    observedAt: text("observed_at").notNull(),
    ...timestamps,
  },
  (table) => [
    index("place_hours_observations_place_idx").on(table.placeId, table.weekday),
    uniqueIndex("place_hours_observations_place_weekday_source_uidx").on(table.placeId, table.weekday, table.sourceUrl),
  ],
);

/** Source-attributed parking observations: what a named external source published about venue parking, kept separate from any confirmed parking information. */
export const placeParkingObservations = sqliteTable(
  "place_parking_observations",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    availability: text("availability").notNull(),
    sourcePublisher: text("source_publisher").notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceQuote: text("source_quote").notNull(),
    sourcePublishedAt: text("source_published_at"),
    observedAt: text("observed_at").notNull(),
    ...timestamps,
  },
  (table) => [
    index("place_parking_observations_place_idx").on(table.placeId),
    uniqueIndex("place_parking_observations_place_source_uidx").on(table.placeId, table.sourceUrl),
  ],
);

/** Source-attributed phone observations: what a named external source published as the venue phone, with provenance. Never a confirmation. */
export const placePhoneObservations = sqliteTable(
  "place_phone_observations",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(),
    sourcePublisher: text("source_publisher").notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceQuote: text("source_quote").notNull(),
    sourcePublishedAt: text("source_published_at"),
    observedAt: text("observed_at").notNull(),
    ...timestamps,
  },
  (table) => [
    index("place_phone_observations_place_idx").on(table.placeId),
    uniqueIndex("place_phone_observations_place_source_uidx").on(table.placeId, table.sourceUrl),
  ],
);

/** Administrator-confirmed hours only. Missing rows deliberately mean UNKNOWN. */
export const placeOperatingHours = sqliteTable(
  "place_operating_hours",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    opensAt: text("opens_at"),
    closesAt: text("closes_at"),
    isClosed: integer("is_closed", { mode: "boolean" }).notNull().default(false),
    verifiedBy: text("verified_by").references(() => users.id, { onDelete: "set null" }),
    lastVerifiedAt: text("last_verified_at").notNull(),
    ...timestamps,
  },
  (table) => [
    index("place_operating_hours_place_weekday_idx").on(table.placeId, table.weekday),
    index("place_operating_hours_verified_idx").on(table.lastVerifiedAt),
  ],
);

export const placeCourseContexts = sqliteTable(
  "place_course_contexts",
  {
    placeId: text("place_id").primaryKey().references(() => places.id, { onDelete: "cascade" }),
    traitsJson: text("traits_json").notNull().default("[]"),
    source: text("source", { enum: ["DERIVED", "MANUAL"] }).notNull(),
    algorithmVersion: text("algorithm_version").notNull(),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (table) => [index("place_course_contexts_source_updated_idx").on(table.source, table.updatedAt)],
);

export const reviewerApplications = sqliteTable(
  "reviewer_applications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["APPLIED", "REVIEWING", "APPROVED", "REJECTED"] }).notNull().default("APPLIED"),
    version: integer("version").notNull().default(0),
    statement: text("statement").notNull(),
    occupation: text("occupation").notNull(),
    tasteDirection: text("taste_direction").notNull(),
    regionCode: text("region_code", { enum: ["GWANGJU", "JEONNAM"] }).notNull(),
    specialtySlugs: text("specialty_slugs").notNull(),
    approvedSuggestionCount: integer("approved_suggestion_count").notNull().default(0),
    overrideReason: text("override_reason"),
    adminNote: text("admin_note"),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: text("reviewed_at"),
    ...timestamps,
  },
  (table) => [
    index("reviewer_applications_user_status_idx").on(table.userId, table.status),
    index("reviewer_applications_status_created_idx").on(table.status, table.createdAt),
  ],
);

export const reviewerProfiles = sqliteTable(
  "reviewer_profiles",
  {
    userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    status: text("status", { enum: ["ACTIVE", "DORMANT", "SUSPENDED"] }).notNull().default("ACTIVE"),
    version: integer("version").notNull().default(0),
    occupation: text("occupation").notNull(),
    tasteDirection: text("taste_direction").notNull(),
    regionCode: text("region_code", { enum: ["GWANGJU", "JEONNAM"] }).notNull(),
    specialtySlugs: text("specialty_slugs").notNull(),
    lastActivityAt: text("last_activity_at").notNull(),
    approvedAt: text("approved_at").notNull(),
    approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
    statusReason: text("status_reason"),
    ...timestamps,
  },
  (table) => [index("reviewer_profiles_status_activity_idx").on(table.status, table.lastActivityAt)],
);

export const ratingConfigs = sqliteTable("rating_configs", {
  id: text("id").primaryKey(),
  algorithmVersion: text("algorithm_version").notNull().unique(),
  minimumVisibleSamples: integer("minimum_visible_samples").notNull(),
  alphaPrior: real("alpha_prior").notNull(),
  betaPrior: real("beta_prior").notNull(),
  reviewerMaxShare: real("reviewer_max_share").notNull(),
  settingsJson: text("settings_json").notNull(),
  activeFrom: text("active_from").notNull(),
  activeUntil: text("active_until"),
  ...timestamps,
});

export const ratingSnapshots = sqliteTable(
  "rating_snapshots",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    configId: text("config_id").notNull().references(() => ratingConfigs.id, { onDelete: "restrict" }),
    inputHash: text("input_hash").notNull(),
    moderationEpoch: integer("moderation_epoch").notNull().default(-1),
    voteRevision: integer("vote_revision").notNull().default(-1),
    overallScore: integer("overall_score"),
    userScore: integer("user_score"),
    reviewerScore: integer("reviewer_score"),
    overallSampleCount: integer("overall_sample_count").notNull(),
    userSampleCount: integer("user_sample_count").notNull(),
    reviewerSampleCount: integer("reviewer_sample_count").notNull(),
    reviewerRawWeight: real("reviewer_raw_weight").notNull(),
    reviewerCombinedWeight: real("reviewer_combined_weight").notNull(),
    reviewerWeightShare: real("reviewer_weight_share").notNull(),
    reasonsJson: text("reasons_json").notNull(),
    isStale: integer("is_stale", { mode: "boolean" }).notNull().default(false),
    computedAt: text("computed_at").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("rating_snapshots_input_idx").on(table.placeId, table.configId, table.inputHash),
    index("rating_snapshots_place_computed_idx").on(table.placeId, table.computedAt),
    index("rating_snapshots_stale_idx").on(table.isStale, table.computedAt),
  ],
);

export const reviewerReliabilitySnapshots = sqliteTable(
  "reviewer_reliability_snapshots",
  {
    id: text("id").primaryKey(),
    reviewerUserId: text("reviewer_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    configId: text("config_id").notNull().references(() => ratingConfigs.id, { onDelete: "restrict" }),
    inputHash: text("input_hash").notNull(),
    moderationEpoch: integer("moderation_epoch").notNull().default(-1),
    eligibleCount: integer("eligible_count").notNull(),
    correctCount: integer("correct_count").notNull(),
    posteriorAccuracy: real("posterior_accuracy").notNull(),
    reliabilityWeight: real("reliability_weight").notNull(),
    calibrationStatus: text("calibration_status", { enum: ["CALIBRATING", "ACTIVE"] }).notNull(),
    computedAt: text("computed_at").notNull(),
  },
  (table) => [index("reviewer_reliability_user_computed_idx").on(table.reviewerUserId, table.computedAt), uniqueIndex("reviewer_reliability_input_idx").on(table.reviewerUserId, table.configId, table.inputHash)],
);

export const reviewerSimilarityEdges = sqliteTable(
  "reviewer_similarity_edges",
  {
    id: text("id").primaryKey(),
    configId: text("config_id").notNull().references(() => ratingConfigs.id, { onDelete: "cascade" }),
    leftReviewerUserId: text("left_reviewer_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    rightReviewerUserId: text("right_reviewer_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    moderationEpoch: integer("moderation_epoch").notNull().default(-1),
    overlapCount: integer("overlap_count").notNull(),
    agreementRate: real("agreement_rate").notNull(),
    clusterId: text("cluster_id").notNull(),
    damping: real("damping").notNull(),
    computedAt: text("computed_at").notNull(),
  },
  (table) => [
    uniqueIndex("reviewer_similarity_pair_config_idx").on(table.configId, table.leftReviewerUserId, table.rightReviewerUserId),
    index("reviewer_similarity_cluster_idx").on(table.clusterId),
  ],
);

export const ratingRecomputeJobs = sqliteTable(
  "rating_recompute_jobs",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").references(() => places.id, { onDelete: "cascade" }),
    configId: text("config_id").notNull().references(() => ratingConfigs.id, { onDelete: "restrict" }),
    scope: text("scope", { enum: ["PLACE", "ALL"] }).notNull(),
    status: text("status", { enum: ["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] }).notNull().default("PENDING"),
    reason: text("reason").notNull(),
    attempts: integer("attempts").notNull().default(0),
    errorSummary: text("error_summary"),
    leaseExpiresAt: text("lease_expires_at"),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
    ...timestamps,
  },
  (table) => [index("rating_recompute_jobs_status_created_idx").on(table.status, table.createdAt)],
);

export const goldenPickEvents = sqliteTable(
  "golden_pick_events",
  {
    id: text("id").primaryKey(),
    reviewerUserId: text("reviewer_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "restrict" }),
    reviewId: text("review_id"),
    reviewVersion: integer("review_version"),
    eventType: text("event_type", { enum: ["GRANT", "WITHDRAW", "EXPIRE"] }).notNull(),
    previousEventId: text("previous_event_id"),
    reason: text("reason"),
    effectiveAt: text("effective_at").notNull(),
    expiresAt: text("expires_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("golden_pick_reviewer_effective_idx").on(table.reviewerUserId, table.effectiveAt), index("golden_pick_place_effective_idx").on(table.placeId, table.effectiveAt)],
);

export const flavorTemplates = sqliteTable(
  "flavor_templates",
  {
    id: text("id").primaryKey(),
    categoryId: text("category_id").notNull().references(() => categories.id, { onDelete: "restrict" }),
    version: text("version").notNull(),
    dimensionsJson: text("dimensions_json").notNull(),
    status: text("status", { enum: ["DRAFT", "ACTIVE", "ARCHIVED"] }).notNull().default("DRAFT"),
    approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: text("approved_at"),
    ...timestamps,
  },
  (table) => [uniqueIndex("flavor_templates_category_version_idx").on(table.categoryId, table.version)],
);

export const flavorRatings = sqliteTable(
  "flavor_ratings",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    reviewerUserId: text("reviewer_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    templateId: text("template_id").notNull().references(() => flavorTemplates.id, { onDelete: "restrict" }),
    reviewId: text("review_id"),
    reviewVersion: integer("review_version"),
    valuesJson: text("values_json").notNull(),
    confidence: text("confidence", { enum: ["LOW", "MEDIUM", "HIGH"] }).notNull(),
    status: text("status", { enum: ["ACTIVE", "WITHDRAWN"] }).notNull().default("ACTIVE"),
    ...timestamps,
  },
  (table) => [uniqueIndex("flavor_ratings_place_reviewer_template_idx").on(table.placeId, table.reviewerUserId, table.templateId)],
);

export const reviewerVisitReviews = sqliteTable(
  "reviewer_visit_reviews",
  {
    id: text("id").primaryKey(),
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "restrict" }),
    reviewerUserId: text("reviewer_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    categoryId: text("category_id").notNull().references(() => categories.id, { onDelete: "restrict" }),
    evaluation: text("evaluation", { enum: ["RECOMMEND", "HOLD", "NOT_RECOMMEND"] }).notNull(),
    badgesJson: text("badges_json").notNull(),
    photoCount: integer("photo_count").notNull().default(0),
    status: text("status", { enum: ["LEGACY_UNREVIEWED", "PENDING", "APPROVED", "CHANGES_REQUESTED", "REJECTED", "WITHDRAWN"] }).notNull().default("LEGACY_UNREVIEWED"),
    isCurrent: integer("is_current", { mode: "boolean" }).notNull().default(false),
    contentVersion: integer("content_version").notNull().default(1),
    approvedContentVersion: integer("approved_content_version"),
    baseEventId: text("base_event_id"),
    submittedAt:text("submitted_at"),
    visitedOn: text("visited_on"),
    visitNote: text("visit_note"),
    disclosure: text("disclosure", { enum: ["NONE", "DECLARED", "UNKNOWN"] }).notNull().default("UNKNOWN"),
    goldenRequested: integer("golden_requested", { mode: "boolean" }).notNull().default(false),
    goldenReason: text("golden_reason"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
    reviewReason: text("review_reason"),
    ruleVersion: text("rule_version"),
    goldenPickEventId: text("golden_pick_event_id").references(() => goldenPickEvents.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    publishedAt: text("published_at").notNull(),
    ...timestamps,
  },
  (table) => [
    index("reviewer_visit_reviews_reviewer_published_idx").on(table.reviewerUserId, table.publishedAt),
    index("reviewer_visit_reviews_place_published_idx").on(table.placeId, table.publishedAt),
    uniqueIndex("reviewer_visit_reviews_golden_event_idx").on(table.goldenPickEventId),
  ],
);

export const reviewerVisitPhotos = sqliteTable(
  "reviewer_visit_photos",
  {
    id: text("id").primaryKey(),
    reviewId: text("review_id").notNull().references(() => reviewerVisitReviews.id, { onDelete: "cascade" }),
    contentVersion: integer("content_version").notNull().default(1),
    takenOn: text("taken_on"),
    rightsBasis: text("rights_basis", { enum: ["OWN_WORK", "PERMISSION"] }),
    rightsNote: text("rights_note"),
    caption: text("caption"),
    privacyChecked: integer("privacy_checked", { mode: "boolean" }).notNull().default(false),
    objectKey: text("object_key").notNull(),
    contentType: text("content_type", { enum: ["image/jpeg"] }).notNull(),
    byteSize: integer("byte_size").notNull(),
    position: integer("position").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("reviewer_visit_photos_object_key_uidx").on(table.objectKey),
    uniqueIndex("reviewer_visit_photos_review_position_uidx").on(table.reviewId, table.position),
    index("reviewer_visit_photos_review_idx").on(table.reviewId, table.position),
  ],
);

// This row intentionally has no review FK: it is written before R2 puts, so
// an R2 object can still be recovered if the following D1 review batch fails.
export const reviewerPhotoCleanupJobs = sqliteTable(
  "reviewer_photo_cleanup_jobs",
  {
    reviewId: text("review_id").primaryKey(),
    purpose: text("purpose", { enum: ["ORPHAN", "DELETE"] }).notNull().default("ORPHAN"),
    objectKeysJson: text("object_keys_json").notNull(),
    nextAttemptAt: text("next_attempt_at").notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
    revision: integer("revision").notNull().default(1),
    status: text("status", { enum: ["PENDING", "RUNNING", "FAILED"] }).notNull().default("PENDING"),
    leaseId: text("lease_id"),
    leaseExpiresAt: text("lease_expires_at"),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [index("reviewer_photo_cleanup_due_idx").on(table.nextAttemptAt, table.createdAt)],
);

export const reviewerPhotoCleanupGuards = sqliteTable("reviewer_photo_cleanup_guards", {
  id: text("id").primaryKey(), passed: integer("passed").notNull(),
});

export const privacyRequests = sqliteTable("privacy_requests", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  kind: text("kind", { enum: ["ACCESS", "CORRECTION", "DELETION", "RESTRICTION"] }).notNull(),
  status: text("status", { enum: ["RECEIVED", "REVIEWING", "POLICY_HOLD", "GUIDANCE_RECORDED"] }).notNull().default("RECEIVED"),
  revision: integer("revision").notNull().default(1),
  decisionCode: text("decision_code", { enum: ["REVIEW_STARTED", "POLICY_UNRESOLVED", "SELF_SERVICE_GUIDANCE"] }),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "restrict" }),
  receivedAt: text("received_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("privacy_request_updated_idx").on(table.updatedAt, table.id)]);

export const rateLimitWindows = sqliteTable(
  "rate_limit_windows",
  {
    bucketHash: text("bucket_hash").notNull(),
    windowStartedAt: text("window_started_at").notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.bucketHash, table.windowStartedAt] }),
    index("rate_limit_windows_started_idx").on(table.windowStartedAt),
  ],
);

export const placeDailyMetrics = sqliteTable(
  "place_daily_metrics",
  {
    placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    metricDate: text("metric_date").notNull(),
    detailViews: integer("detail_views").notNull().default(0),
    directionClicks: integer("direction_clicks").notNull().default(0),
    saveActions: integer("save_actions").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.placeId, table.metricDate] })],
);

export const integrityCases = sqliteTable(
  "integrity_cases",
  {
    id: text("id").primaryKey(),
    signalType: text("signal_type").notNull(),
    subjectType: text("subject_type", { enum: ["USER", "PLACE", "REVIEWER_CLUSTER"] }).notNull(),
    subjectId: text("subject_id").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    status: text("status", { enum: ["OPEN", "REVIEWING", "DISMISSED", "CONFIRMED"] }).notNull().default("OPEN"),
    evidenceJson: text("evidence_json").notNull(),
    resolutionReason: text("resolution_reason"),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: text("reviewed_at"),
    ...timestamps,
  },
  (table) => [index("integrity_cases_status_created_idx").on(table.status, table.createdAt)],
);

export const invalidatedVoteEvents = sqliteTable("invalidated_vote_events", {
  voteEventId: text("vote_event_id").primaryKey().references(() => voteEvents.id, { onDelete: "restrict" }),
  integrityCaseId: text("integrity_case_id").notNull().references(() => integrityCases.id, { onDelete: "restrict" }),
  reason: text("reason").notNull(),
  invalidatedBy: text("invalidated_by").references(() => users.id, { onDelete: "set null" }),
  invalidatedAt: text("invalidated_at").notNull(),
});

export const placeSuggestions = sqliteTable("place_suggestions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  status: text("status", { enum: ["SUBMITTED", "NEEDS_INFO", "REVIEWING", "APPROVED", "REJECTED", "DUPLICATE"] }).notNull().default("SUBMITTED"),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  address: text("address").notNull(),
  normalizedAddress: text("normalized_address").notNull(),
  neighborhood: text("neighborhood").notNull(),
  latitude: real("latitude"),
  longitude: real("longitude"),
  phone: text("phone"),
  categoryId: text("category_id").notNull().references(() => categories.id, { onDelete: "restrict" }),
  description: text("description"),
  duplicateOverrideReason: text("duplicate_override_reason"),
  approvedPlaceId: text("approved_place_id").references(() => places.id, { onDelete: "set null" }),
  reviewReason: text("review_reason"),
  reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: text("reviewed_at"),
  ...timestamps,
}, (table) => [index("place_suggestions_user_status_idx").on(table.userId, table.status), index("place_suggestions_status_created_idx").on(table.status, table.createdAt)]);

export const placeCorrectionRequests = sqliteTable("place_correction_requests", {
  id: text("id").primaryKey(),
  placeId: text("place_id").references(() => places.id, { onDelete: "set null" }),
  requesterUserId: text("requester_user_id").references(() => users.id, { onDelete: "set null" }),
  requesterEmail: text("requester_email").notNull(),
  requesterRelation: text("requester_relation").notNull(),
  requestType: text("request_type", { enum: ["INFORMATION", "MOVED", "TEMPORARILY_CLOSED", "CLOSED", "RIGHTS", "OTHER"] }).notNull(),
  status: text("status", { enum: ["PENDING_VERIFICATION", "SUBMITTED", "REVIEWING", "APPLIED", "REJECTED"] }).notNull().default("PENDING_VERIFICATION"),
  requestedChangesJson: text("requested_changes_json").notNull(),
  evidenceNote: text("evidence_note"),
  verificationTokenHash: text("verification_token_hash").unique(),
  verificationExpiresAt: text("verification_expires_at"),
  verifiedAt: text("verified_at"),
  adminResponse: text("admin_response"),
  reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: text("reviewed_at"),
  ...timestamps,
}, (table) => [index("place_corrections_status_created_idx").on(table.status, table.createdAt), index("place_corrections_place_idx").on(table.placeId)]);

export const placeDuplicateCandidates = sqliteTable("place_duplicate_candidates", {
  id: text("id").primaryKey(),
  suggestionId: text("suggestion_id").references(() => placeSuggestions.id, { onDelete: "cascade" }),
  leftPlaceId: text("left_place_id").references(() => places.id, { onDelete: "cascade" }),
  rightPlaceId: text("right_place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  confidence: text("confidence", { enum: ["EXACT", "HIGH", "MEDIUM"] }).notNull(),
  distanceMeters: real("distance_meters"),
  reasonsJson: text("reasons_json").notNull(),
  status: text("status", { enum: ["OPEN", "DISMISSED", "MERGED"] }).notNull().default("OPEN"),
  resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: text("resolved_at"),
  ...timestamps,
}, (table) => [index("place_duplicates_status_confidence_idx").on(table.status, table.confidence)]);

export const placeSlugRedirects = sqliteTable("place_slug_redirects", {
  oldSlug: text("old_slug").primaryKey(),
  placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
});

export const placeRevisions = sqliteTable("place_revisions", {
  id: text("id").primaryKey(),
  placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action", { enum: ["CREATE_FROM_SUGGESTION", "CORRECTION", "MERGE", "RESTORE", "STATUS_CHANGE"] }).notNull(),
  reason: text("reason").notNull(),
  beforeJson: text("before_json"),
  afterJson: text("after_json").notNull(),
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id"),
  createdAt: text("created_at").notNull(),
}, (table) => [index("place_revisions_place_created_idx").on(table.placeId, table.createdAt)]);

export const placeRevalidationCases = sqliteTable("place_revalidation_cases", {
  id: text("id").primaryKey(),
  placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  reasonType: text("reason_type", { enum: ["CLOSED", "TEMPORARILY_CLOSED", "UNKNOWN", "SOURCE_CONFLICT", "STALE_90D"] }).notNull(),
  status: text("status", { enum: ["OPEN", "REVIEWING", "RESOLVED"] }).notNull().default("OPEN"),
  evidenceJson: text("evidence_json").notNull(),
  resolution: text("resolution"),
  reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: text("reviewed_at"),
  ...timestamps,
}, (table) => [index("place_revalidation_status_reason_idx").on(table.status, table.reasonType), index("place_revalidation_place_reason_idx").on(table.placeId, table.reasonType)]);

export const operationalAlerts = sqliteTable("operational_alerts", {
  id: text("id").primaryKey(), alertType: text("alert_type", { enum: ["PUBLIC_DATA_SYNC", "RATING_RECOMPUTE", "NAVER_LOCAL_SEARCH"] }).notNull(),
  severity: text("severity", { enum: ["WARNING", "ERROR"] }).notNull(), status: text("status", { enum: ["OPEN", "RESOLVED"] }).notNull().default("OPEN"), sourceId: text("source_id"),
  message: text("message").notNull(), detailsJson: text("details_json").notNull(), occurrenceCount: integer("occurrence_count").notNull().default(1), firstOccurredAt: text("first_occurred_at").notNull(), lastOccurredAt: text("last_occurred_at").notNull(),
  resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }), resolvedAt: text("resolved_at"), resolutionNote: text("resolution_note"),
}, (table) => [index("operational_alerts_status_last_idx").on(table.status, table.lastOccurredAt)]);

export const parkingDataSnapshots = sqliteTable("parking_data_snapshots", {
  id: text("id").primaryKey(),
  source: text("source", { enum: ["PARKING", "EV"] }).notNull(),
  status: text("status", { enum: ["STAGING", "ACTIVE", "RETIRED", "FAILED"] }).notNull(),
  sourceReferenceDateMin: text("source_reference_date_min"),
  sourceReferenceDateMax: text("source_reference_date_max"),
  rowCount: integer("row_count").notNull().default(0),
  activatedAt: text("activated_at"),
  ...timestamps,
}, (table) => [index("parking_snapshots_source_status_idx").on(table.source, table.status, table.activatedAt)]);

export const parkingSyncRuns = sqliteTable("parking_sync_runs", {
  id: text("id").primaryKey(),
  source: text("source", { enum: ["PARKING", "EV"] }).notNull(),
  status: text("status", { enum: ["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] }).notNull(),
  attempts: integer("attempts").notNull().default(1),
  leaseVersion: integer("lease_version").notNull().default(0),
  leaseExpiresAt: text("lease_expires_at"),
  snapshotId: text("snapshot_id").references(() => parkingDataSnapshots.id, { onDelete: "set null" }),
  nextPage: integer("next_page").notNull().default(1),
  totalCount: integer("total_count"),
  fetchedCount: integer("fetched_count").notNull().default(0),
  acceptedCount: integer("accepted_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  errorSummary: text("error_summary"),
  ...timestamps,
}, (table) => [index("parking_sync_runs_source_status_idx").on(table.source, table.status, table.finishedAt)]);

export const parkingFacilities = sqliteTable("parking_facilities", {
  id: text("id").primaryKey(),
  snapshotId: text("snapshot_id").notNull().references(() => parkingDataSnapshots.id, { onDelete: "cascade" }),
  sourceManagementNo: text("source_management_no").notNull(),
  name: text("name").notNull(),
  ownershipType: text("ownership_type", { enum: ["PUBLIC", "PRIVATE", "STORE_FREE", "UNKNOWN"] }).notNull(),
  facilityType: text("facility_type", { enum: ["ON_STREET", "OFF_STREET", "ATTACHED", "UNKNOWN"] }).notNull(),
  roadAddress: text("road_address"), lotAddress: text("lot_address"),
  regionCode: text("region_code", { enum: ["GWANGJU", "JEONNAM"] }).notNull(),
  latitude: real("latitude").notNull(), longitude: real("longitude").notNull(), capacity: integer("capacity"), disabledSpaces: integer("disabled_spaces"),
  weekdayOpen: text("weekday_open"), weekdayClose: text("weekday_close"), saturdayOpen: text("saturday_open"), saturdayClose: text("saturday_close"), holidayOpen: text("holiday_open"), holidayClose: text("holiday_close"),
  feeStatus: text("fee_status", { enum: ["FREE", "PAID", "MIXED", "UNKNOWN"] }).notNull(),
  baseMinutes: integer("base_minutes"), baseFee: integer("base_fee"), additionalMinutes: integer("additional_minutes"), additionalFee: integer("additional_fee"), dailyMaxFee: integer("daily_max_fee"),
  paymentMethods: text("payment_methods"),
  publicAccessStatus: text("public_access_status", { enum: ["PUBLIC", "RESTRICTED", "UNKNOWN"] }).notNull(),
  reliabilityGrade: text("reliability_grade", { enum: ["A", "B", "C"] }).notNull(),
  referenceDate: text("reference_date").notNull(), rawPayload: text("raw_payload").notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex("parking_facilities_snapshot_source_idx").on(table.snapshotId, table.sourceManagementNo),
  index("parking_facilities_snapshot_region_geo_idx").on(table.snapshotId, table.regionCode, table.latitude, table.longitude),
  index("parking_facilities_snapshot_grade_idx").on(table.snapshotId, table.reliabilityGrade),
]);

export const evChargingStations = sqliteTable("ev_charging_stations", {
  id: text("id").primaryKey(), snapshotId: text("snapshot_id").notNull().references(() => parkingDataSnapshots.id, { onDelete: "cascade" }), sourceStationId: text("source_station_id").notNull(),
  name: text("name").notNull(), address: text("address"), latitude: real("latitude").notNull(), longitude: real("longitude").notNull(),
  fastChargerCount: integer("fast_charger_count").notNull().default(0), slowChargerCount: integer("slow_charger_count").notNull().default(0), connectorSummary: text("connector_summary"), availableHours: text("available_hours"), userRestriction: text("user_restriction"),
  parkingFeeFree: integer("parking_fee_free", { mode: "boolean" }), isDeleted: integer("is_deleted", { mode: "boolean" }).notNull().default(false), referenceDate: text("reference_date").notNull(), rawPayload: text("raw_payload").notNull(),
  ...timestamps,
}, (table) => [uniqueIndex("ev_stations_snapshot_source_idx").on(table.snapshotId, table.sourceStationId), index("ev_stations_snapshot_geo_idx").on(table.snapshotId, table.latitude, table.longitude)]);

export const parkingEvLinks = sqliteTable("parking_ev_links", {
  parkingFacilityId: text("parking_facility_id").notNull().references(() => parkingFacilities.id, { onDelete: "cascade" }),
  evStationId: text("ev_station_id").notNull().references(() => evChargingStations.id, { onDelete: "cascade" }),
  relationship: text("relationship", { enum: ["ONSITE_CONFIRMED", "NEARBY_ONLY"] }).notNull(), matchMethod: text("match_method").notNull(), confidence: real("confidence").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [primaryKey({ columns: [table.parkingFacilityId, table.evStationId] }), index("parking_ev_links_relationship_idx").on(table.parkingFacilityId, table.relationship)]);

export const guestTasteSessions = sqliteTable("guest_taste_sessions", {
  id: text("id").primaryKey(),
  onboardingVersion: integer("onboarding_version").notNull().default(1),
  selectionEpoch: integer("selection_epoch").notNull().default(0),
  selectionRevision: integer("selection_revision").notNull().default(0),
  locationMode: text("location_mode", { enum: ["DEVICE", "DEFAULT"] }).notNull().default("DEFAULT"),
  completedStepsJson: text("completed_steps_json").notNull().default("[]"),
  completedAt: text("completed_at"),
  skippedAt: text("skipped_at"),
  mergedUserId: text("merged_user_id").references(() => users.id, { onDelete: "set null" }),
  expiresAt: text("expires_at").notNull(),
  ...timestamps,
}, (table) => [index("guest_taste_sessions_expiry_idx").on(table.expiresAt, table.mergedUserId)]);

export const guestTasteBadges = sqliteTable("guest_taste_badges", {
  sessionId: text("session_id").notNull().references(() => guestTasteSessions.id, { onDelete: "cascade" }),
  badgeId: text("badge_id").notNull().references(() => tasteBadges.id, { onDelete: "restrict" }),
  selectedAt: text("selected_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.sessionId, table.badgeId] }),
  index("guest_taste_badges_badge_idx").on(table.badgeId),
]);

export const guestSavedPlaces = sqliteTable("guest_saved_places", {
  sessionId: text("session_id").notNull().references(() => guestTasteSessions.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
}, (table) => [primaryKey({ columns: [table.sessionId, table.placeId] })]);

export const memberSaveChoices = sqliteTable("member_save_choices", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  saved: integer("saved", { mode: "boolean" }).notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.userId, table.placeId] })]);

export const recommendationFeedback = sqliteTable("recommendation_feedback", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
  value: integer("value").notNull(),
  reason: text("reason", { enum: ["MENU", "DISTANCE", "PRICE", "ATMOSPHERE", "ALREADY_VISITED"] }),
  ...timestamps,
}, (table) => [primaryKey({ columns: [table.userId, table.placeId] })]);

export const tasteLearningStates = sqliteTable("taste_learning_states", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  versionToken: text("version_token").notNull(),
  ...timestamps,
});

export const placeLivenessStates = sqliteTable("place_liveness_states", {
  placeId: text("place_id").primaryKey().references(() => places.id, { onDelete: "cascade" }),
  status: text("status", {
    enum: ["VERIFIED", "MONITORING", "SUSPECTED", "HIDDEN"],
  }).notNull().default("MONITORING"),
  kakaoStatus: text("kakao_status", {
    enum: ["MATCHED", "AMBIGUOUS", "NOT_FOUND", "ERROR", "SKIPPED"],
  }).notNull().default("SKIPPED"),
  naverStatus: text("naver_status", {
    enum: ["MATCHED", "AMBIGUOUS", "NOT_FOUND", "ERROR", "SKIPPED"],
  }).notNull().default("SKIPPED"),
  naverMatchScore: real("naver_match_score"),
  naverMappedCategoryId: text("naver_mapped_category_id"),
  naverEvidenceCodesJson: text("naver_evidence_codes_json").notNull().default("[]"),
  naverLastCheckedAt: text("naver_last_checked_at"),
  naverCategoryPath: text("naver_category_path"),
  naverSubjectKey: text("naver_subject_key"),
  matchedKakaoPlaceId: text("matched_kakao_place_id"),
  matchScore: real("match_score"),
  consecutiveNotFound: integer("consecutive_not_found").notNull().default(0),
  firstNotFoundAt: text("first_not_found_at"),
  lastMatchedAt: text("last_matched_at"),
  lastCheckedAt: text("last_checked_at"),
  nextCheckAt: text("next_check_at"),
  recommendationExcluded: integer("recommendation_excluded", { mode: "boolean" })
    .notNull().default(false),
  protectedUntil: text("protected_until"),
  leaseToken: text("lease_token"),
  leaseExpiresAt: text("lease_expires_at"),
  evidenceJson: text("evidence_json").notNull().default("{}"),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("place_liveness_due_idx").on(table.nextCheckAt, table.leaseExpiresAt),
  index("place_liveness_status_idx").on(table.status, table.recommendationExcluded),
]);

export const placeReviewWorkItems = sqliteTable(
  "place_review_work_items",
  {
    id: text("id").primaryKey(),
    businessLicenseId: text("business_license_id").references(() => businessLicenses.id, { onDelete: "cascade" }),
    placeId: text("place_id").references(() => places.id, { onDelete: "cascade" }),
    sourceKind: text("source_kind", {
      enum: ["PUBLIC_DATA", "PLACE_SUGGESTION", "CATEGORY_RECALL", "LIVENESS_RECHECK"],
    }).notNull(),
    stage: text("stage", {
      enum: ["SOURCE_REVIEW", "NAVER_VERIFICATION", "CATEGORY_CONFIRMATION", "DUPLICATE_REVIEW", "FINAL_APPROVAL"],
    }).notNull(),
    status: text("status", { enum: ["ACTIVE", "ON_HOLD", "COMPLETED", "EXCLUDED"] }).notNull().default("ACTIVE"),
    selectedCategoryId: text("selected_category_id").references(() => categories.id, { onDelete: "set null" }),
    categoryOverrideReason: text("category_override_reason"),
    manualEvidenceReason: text("manual_evidence_reason"),
    localDiningEvidenceJson: text("local_dining_evidence_json"),
    stageVersion: integer("stage_version").notNull().default(0),
    claimToken: text("claim_token"),
    claimedBy: text("claimed_by").references(() => users.id, { onDelete: "set null" }),
    claimedAt: text("claimed_at"),
    lastTransitionBy: text("last_transition_by").references(() => users.id, { onDelete: "set null" }),
    lastTransitionAt: text("last_transition_at"),
    holdCode: text("hold_code"),
    holdNote: text("hold_note"),
    completedAt: text("completed_at"),
    ...timestamps,
  },
  (table) => [
    index("place_review_stage_status_updated_idx").on(table.stage, table.status, table.updatedAt, table.id),
    uniqueIndex("place_review_active_business_idx")
      .on(table.businessLicenseId)
      .where(sql`${table.businessLicenseId} is not null and ${table.status} in ('ACTIVE', 'ON_HOLD')`),
    uniqueIndex("place_review_active_place_idx")
      .on(table.placeId)
      .where(sql`${table.placeId} is not null and ${table.status} in ('ACTIVE', 'ON_HOLD')`),
    check(
      "place_review_single_subject_check",
      sql`(${table.businessLicenseId} is not null and ${table.placeId} is null) or (${table.businessLicenseId} is null and ${table.placeId} is not null)`,
    ),
    check("place_review_stage_version_check", sql`${table.stageVersion} >= 0`),
  ],
);

export const placeReviewDuplicateResolutions = sqliteTable(
  "place_review_duplicate_resolutions",
  {
    id: text("id").primaryKey(),
    workItemId: text("work_item_id").notNull().references(() => placeReviewWorkItems.id, { onDelete: "cascade" }),
    candidatePlaceId: text("candidate_place_id").notNull().references(() => places.id, { onDelete: "cascade" }),
    decision: text("decision", { enum: ["LINK_EXISTING", "MERGE", "DISTINCT"] }).notNull(),
    reason: text("reason").notNull(),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: text("reviewed_at").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("place_review_duplicate_resolution_idx").on(table.workItemId, table.candidatePlaceId),
    index("place_review_duplicate_work_idx").on(table.workItemId, table.decision),
  ],
);

export const placeIntakeReviewLinks = sqliteTable("place_intake_review_links", {
  batchId: text("batch_id").notNull(),
  position: integer("position").notNull(),
  workItemId: text("work_item_id").notNull().unique().references(() => placeReviewWorkItems.id, { onDelete: "restrict" }),
  mode: text("mode", { enum: ["LINK", "CREATE"] }).notNull(),
  actorUserId: text("actor_user_id").notNull(),
  enrolledAt: text("enrolled_at").notNull(),
  subjectName: text("subject_name").notNull(),
  subjectAddress: text("subject_address").notNull(),
  subjectLatitude: real("subject_latitude").notNull(),
  subjectLongitude: real("subject_longitude").notNull(),
}, (table) => [primaryKey({ columns: [table.batchId, table.position] })]);

export const productEvents = sqliteTable("product_events", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  guestSessionId: text("guest_session_id").references(() => guestTasteSessions.id, { onDelete: "set null" }),
  eventName: text("event_name").notNull(),
  metadataJson: text("metadata_json").notNull().default("{}"),
  occurredAt: text("occurred_at").notNull(),
}, (table) => [
  index("product_events_name_time_idx").on(table.eventName, table.occurredAt),
  index("product_events_occurred_at_idx").on(table.occurredAt),
  index("product_events_guest_idx").on(table.guestSessionId, table.occurredAt),
  index("product_events_user_idx").on(table.userId, table.occurredAt),
  uniqueIndex("product_events_guest_event_uidx")
    .on(table.guestSessionId, table.eventName)
    .where(sql`${table.guestSessionId} is not null and ${table.eventName} in ('ONBOARDING_STARTED', 'GUEST_CONVERTED')`),
]);

export const studentSeats = sqliteTable("student_seats", {
  code: text("code", { enum: ["A", "B", "C", "D"] }).primaryKey(),
  version: integer("version").notNull().default(0),
  label: text("label").notNull(),
  userId: text("user_id").unique().references(() => users.id, { onDelete: "set null" }),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  canClassifyPlaces: integer("can_classify_places", { mode: "boolean" }).notNull().default(false),
  canClassifyReviews: integer("can_classify_reviews", { mode: "boolean" }).notNull().default(false),
  canRecordQa: integer("can_record_qa", { mode: "boolean" }).notNull().default(true),
  canApproveRegistration: integer("can_approve_registration", { mode: "boolean" }).notNull().default(false),
  expiresAt: text("expires_at").notNull(),
  ...timestamps,
});

export const studentInvitations = sqliteTable("student_invitations", {
  id: text("id").primaryKey(),
  seatCode: text("seat_code", { enum: ["A", "B", "C", "D"] }).notNull().references(() => studentSeats.code, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at"),
  consumedBy: text("consumed_by").references(() => users.id, { onDelete: "set null" }),
  revokedAt: text("revoked_at"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: text("created_at").notNull(),
}, (t) => [
  index("student_invitation_active_seat_idx").on(t.seatCode).where(sql`${t.consumedAt} is null and ${t.revokedAt} is null`),
  index("student_invitation_expiry_idx").on(t.expiresAt),
]);

export const studentTasks = sqliteTable("student_tasks", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["PLACE", "REVIEW", "QA"] }).notNull(),
  targetId: text("target_id").notNull(),
  title: text("title").notNull(),
  assignedSeat: text("assigned_seat", { enum: ["A", "B", "C", "D"] }).notNull().references(() => studentSeats.code),
  checkerSeat: text("checker_seat", { enum: ["A", "B", "C", "D"] }).notNull().references(() => studentSeats.code),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  status: text("status", { enum: ["OPEN", "SUBMITTED", "VERIFIED", "APPROVED", "NEEDS_INFO"] }).notNull().default("OPEN"),
  version: integer("version").notNull().default(0),
  classificationJson: text("classification_json"),
  targetFingerprint: text("target_fingerprint"),
  submittedBy: text("submitted_by").references(() => users.id, { onDelete: "set null" }),
  submittedAt: text("submitted_at"),
  checkedBy: text("checked_by").references(() => users.id, { onDelete: "set null" }),
  checkedAt: text("checked_at"),
  reviewNote: text("review_note"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
}, (t) => [
  index("student_task_assignment_idx").on(t.assignedSeat, t.isActive, t.updatedAt, t.id),
  index("student_task_checker_idx").on(t.checkerSeat, t.isActive, t.status, t.updatedAt, t.id),
  uniqueIndex("student_place_target_idx").on(t.targetId).where(sql`${t.kind} = 'PLACE' and ${t.isActive} = 1`),
  uniqueIndex("student_review_target_idx").on(t.targetId).where(sql`${t.kind} = 'REVIEW' and ${t.isActive} = 1`),
  check("student_task_distinct_checker", sql`${t.assignedSeat} <> ${t.checkerSeat}`),
]);

export const studentTaskRevisions = sqliteTable("student_task_revisions", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => studentTasks.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorSeat: text("actor_seat", { enum: ["A", "B", "C", "D"] }).notNull().references(() => studentSeats.code),
  eventType: text("event_type", { enum: ["SUBMIT", "CHECK", "REGISTRATION_ATTEST"] }).notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("student_task_revision_idx").on(t.taskId, t.version)]);

export const reviewerPublicationState = sqliteTable("reviewer_publication_state", {
  id: text("id").primaryKey(),
  epoch: integer("epoch").notNull().default(0),
});

export const reviewerReviewTransitions = sqliteTable("reviewer_review_transitions", {
  id: text("id").primaryKey(),
  reviewId: text("review_id").notNull().references(() => reviewerVisitReviews.id, { onDelete: "restrict" }),
  expectedVersion: integer("expected_version").notNull(),
  toVersion: integer("to_version").notNull(),
  operation: text("operation", { enum: ["SUBMIT", "EDIT", "MODERATE", "WITHDRAW"] }).notNull(),
  actorUserId: text("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  reason: text("reason").notNull(),
  beforeState: text("before_state"),
  afterState: text("after_state").notNull(),
  ruleVersion: text("rule_version").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [uniqueIndex("reviewer_review_transition_version_uidx").on(table.reviewId, table.toVersion)]);

export const providerDailyQuotas = sqliteTable("provider_daily_quotas", {
  provider: text("provider").notNull(), utcDay: text("utc_day").notNull(),
  legacyTotal: integer("legacy_total").notNull().default(0), legacyGwangju: integer("legacy_gwangju").notNull().default(0), legacyJeonnam: integer("legacy_jeonnam").notNull().default(0),
  reservedTotal: integer("reserved_total").notNull().default(0), reservedGwangju: integer("reserved_gwangju").notNull().default(0), reservedJeonnam: integer("reserved_jeonnam").notNull().default(0),
  baselineAt: text("baseline_at").notNull(), baselineSource: text("baseline_source").notNull(), cutoverState: text("cutover_state").notNull(),
  isCutoverAnchor: integer("is_cutover_anchor", { mode: "boolean" }).notNull().default(false), cutoverVerifiedAt: text("cutover_verified_at"), readyAfterUtcDay: text("ready_after_utc_day"), cutoverReceiptRef: text("cutover_receipt_ref"),
  lastReservationId: text("last_reservation_id"), ...timestamps,
}, (table) => [primaryKey({ columns: [table.provider, table.utcDay] })]);
export const providerCallAttempts = sqliteTable("provider_call_attempts", {
  id: text("id").primaryKey(), provider: text("provider").notNull(), utcDay: text("utc_day").notNull(), regionCode: text("region_code").notNull(), source: text("source").notNull(),
  runId: text("run_id").references(() => naverLocalCategoryRuns.id, { onDelete: "restrict" }), reservedAt: text("reserved_at").notNull(), dispatchStartedAt: text("dispatch_started_at"), finishedAt: text("finished_at"),
  outcome: text("outcome", { enum: ["PENDING", "SUCCEEDED", "FAILED", "UNKNOWN"] }).notNull().default("PENDING"), failureCode: text("failure_code"),
}, (table) => [index("provider_attempts_day_region_idx").on(table.provider, table.utcDay, table.regionCode), index("provider_attempts_run_idx").on(table.runId)]);
