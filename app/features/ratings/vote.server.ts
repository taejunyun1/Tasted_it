import { and, eq, sql } from "drizzle-orm";

import type { FeedbackReason } from "../members/taste-learning.server";
import type { AppDb } from "../../db/client.server";
import {
  currentVotes,
  voteEvents,
  recommendationFeedback,
  tasteLearningStates,
} from "../../db/schema";
import { eligibleVoteCondition } from "./reviewer-publication.server";
import { enqueueRatingRecompute, markRatingStale } from "./recompute.server";
import { recordOperationalAlert } from "../operations/alerts.server";

function invalidateVoteTaste(
  db: AppDb,
  input: { userId: string; eventId: string; now: string; currentEventId?: string },
) {
  const versionToken = crypto.randomUUID();
  return db
    .insert(tasteLearningStates)
    .select(
      db
        .select({
          userId: sql<string>`${input.userId}`.as("user_id"),
          versionToken: sql<string>`${versionToken}`.as("version_token"),
          createdAt: sql<string>`${input.now}`.as("created_at"),
          updatedAt: sql<string>`${input.now}`.as("updated_at"),
        })
        .from(voteEvents)
        .where(and(
          eq(voteEvents.id, input.eventId),
          input.currentEventId ? sql`exists(select 1 from current_votes where event_id=${input.currentEventId} and user_id=${input.userId}) and not exists(select 1 from invalidated_vote_events where vote_event_id=${input.currentEventId})` : undefined,
        )),
    )
    .onConflictDoUpdate({
      target: tasteLearningStates.userId,
      set: { versionToken, updatedAt: input.now },
    });
}

export interface CastVoteInput {
  placeId: string;
  userId: string;
  value: -1 | 1;
  now: string;
  eventId: string;
  feedback?: { reason: FeedbackReason | null };
}

export async function getCurrentVoteState(
  db: AppDb,
  input: Pick<CastVoteInput, "placeId" | "userId">,
): Promise<{ value: -1 | 1; eventId: string } | null> {
  const vote = await db.query.currentVotes.findFirst({
    where: and(
      eq(currentVotes.placeId, input.placeId),
      eq(currentVotes.userId, input.userId),
      eligibleVoteCondition(),
    ),
  });
  return vote?.value === -1 || vote?.value === 1
    ? { value: vote.value, eventId: vote.eventId }
    : null;
}

export async function getCurrentVote(
  db: AppDb,
  input: Pick<CastVoteInput, "placeId" | "userId">,
) {
  return (await getCurrentVoteState(db, input))?.value ?? null;
}

function assertValidVoteInput(input: CastVoteInput) {
  if (input.value !== 1 && input.value !== -1) {
    throw new Error("INVALID_VOTE_VALUE");
  }

  if (
    input.feedback &&
    input.feedback.reason !== null &&
    !["MENU", "DISTANCE", "PRICE", "ATMOSPHERE", "ALREADY_VISITED"].includes(
      input.feedback.reason,
    )
  )
    throw new Error("INVALID_FEEDBACK_REASON");
}

type CurrentVoteRow = typeof currentVotes.$inferSelect;
type VoteEventRow = typeof voteEvents.$inferSelect;

async function applyFeedbackOnlyUpdate(
  db: AppDb,
  input: CastVoteInput,
  previous: CurrentVoteRow | undefined,
  previousEvent: VoteEventRow | undefined | null,
): Promise<boolean> {
  if (
    previous?.value === input.value &&
    previousEvent?.source === "GENERAL" &&
    (await getCurrentVoteState(db, input))?.eventId === previous.eventId
  ) {
    if (!input.feedback) return true;
    const previousFeedback = await db.query.recommendationFeedback.findFirst({
      where: and(
        eq(recommendationFeedback.userId, input.userId),
        eq(recommendationFeedback.placeId, input.placeId),
      ),
    });
    if (previousFeedback?.value === input.value && previousFeedback.reason === input.feedback.reason) return true;
    // A reason edit changes preference feedback, not the vote or its integrity history.
    // Guard the current pointer again inside the transaction so a concurrent vote wins.
    const [changed] = await db.batch([
      db.insert(recommendationFeedback).select(
        db.select({
          userId: sql<string>`${input.userId}`.as("user_id"),
          placeId: sql<string>`${input.placeId}`.as("place_id"),
          value: sql<number>`${input.value}`.as("value"),
          reason: sql<FeedbackReason | null>`${input.feedback.reason}`.as("reason"),
          createdAt: sql<string>`${input.now}`.as("created_at"),
          updatedAt: sql<string>`${input.now}`.as("updated_at"),
        }).from(currentVotes).where(and(
          eq(currentVotes.placeId, input.placeId),
          eq(currentVotes.userId, input.userId),
          eq(currentVotes.eventId, previous.eventId),
          eligibleVoteCondition(),
        )),
      ).onConflictDoUpdate({
        target: [recommendationFeedback.userId, recommendationFeedback.placeId],
        set: { value: input.value, reason: input.feedback.reason, updatedAt: input.now },
      }).returning({ userId: recommendationFeedback.userId }),
      invalidateVoteTaste(db, { ...input, eventId: previous.eventId, currentEventId: previous.eventId }),
    ]);
    if (changed.length !== 1) throw new Error("VOTE_VERSION_CONFLICT");
    return true;
  }
  return false;
}

async function writeVoteChange(db: AppDb, input: CastVoteInput, previous: CurrentVoteRow | undefined) {
  await db.batch([
    db.insert(voteEvents).values({
      id: input.eventId,
      placeId: input.placeId,
      userId: input.userId,
      value: input.value,
      source: "GENERAL",
      eventType: previous ? "CHANGE" : "CREATE",
      previousEventId: previous?.eventId ?? null,
      createdAt: input.now,
    }),
    db
      .insert(currentVotes)
      .values({
        placeId: input.placeId,
        userId: input.userId,
        eventId: input.eventId,
        value: input.value,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: [currentVotes.placeId, currentVotes.userId],
        set: {
          eventId: input.eventId,
          value: input.value,
          updatedAt: input.now,
        },
      }),
    ...(input.feedback
      ? [
          db
            .insert(recommendationFeedback)
            .values({
              userId: input.userId,
              placeId: input.placeId,
              value: input.value,
              reason: input.feedback.reason,
              createdAt: input.now,
              updatedAt: input.now,
            })
            .onConflictDoUpdate({
              target: [
                recommendationFeedback.userId,
                recommendationFeedback.placeId,
              ],
              set: {
                value: input.value,
                reason: input.feedback.reason,
                updatedAt: input.now,
              },
            }),
        ]
      : []),
    invalidateVoteTaste(db, input),
  ]);
}

async function writeVoteWithdrawal(
  db: AppDb,
  input: Pick<CastVoteInput, "placeId" | "userId" | "now" | "eventId"> & { clearFeedback?: boolean },
  previous: CurrentVoteRow,
) {
  await db.batch([
    db.insert(voteEvents).select(
      db
        .select({
          id: sql<string>`${input.eventId}`.as("id"),
          placeId: currentVotes.placeId,
          userId: currentVotes.userId,
          value: currentVotes.value,
          source: sql<"GENERAL">`'GENERAL'`.as("source"),
          reviewId: sql<null>`null`.as("review_id"),
          reviewVersion: sql<null>`null`.as("review_version"),
          eventType: sql<"WITHDRAW">`'WITHDRAW'`.as("event_type"),
          previousEventId: currentVotes.eventId,
          createdAt: sql<string>`${input.now}`.as("created_at"),
        })
        .from(currentVotes)
        .where(
          and(
            eq(currentVotes.placeId, input.placeId),
            eq(currentVotes.userId, input.userId),
            eq(currentVotes.eventId, previous.eventId),
          ),
        ),
    ),
    ...(input.clearFeedback
      ? [
          db
            .delete(recommendationFeedback)
            .where(
              and(
                eq(recommendationFeedback.userId, input.userId),
                eq(recommendationFeedback.placeId, input.placeId),
                sql`exists(select 1 from vote_events where id=${input.eventId})`,
              ),
            ),
        ]
      : []),
    db
      .delete(currentVotes)
      .where(
        and(
          eq(currentVotes.placeId, input.placeId),
          eq(currentVotes.userId, input.userId),
          eq(currentVotes.eventId, previous.eventId),
          sql`exists(select 1 from vote_events where id=${input.eventId})`,
        ),
      ),
    invalidateVoteTaste(db, input),
  ]);
  if (
    !(await db.query.voteEvents.findFirst({
      where: eq(voteEvents.id, input.eventId),
    }))
  )
    throw new Error("VOTE_VERSION_CONFLICT");
}

async function enqueueWithdrawalRecompute(
  db: AppDb,
  input: Pick<CastVoteInput, "placeId" | "now">,
) {
  try {
    await enqueueRatingRecompute(db, {
      placeId: input.placeId,
      reason: "VOTE_WITHDRAWN",
      now: input.now,
    });
  } catch (error) {
    if (!(error instanceof Error) || (error.message !== "ACTIVE_RATING_CONFIG_NOT_FOUND" && error.message !== "RATING_CONFIG_CHANGED")) throw error;
    await recordOperationalAlert(db, {
      alertType: "RATING_RECOMPUTE",
      sourceId: "ACTIVE_RATING_CONFIG_NOT_FOUND",
      message: "반응 철회는 저장했지만 활성 평가 설정을 확인할 수 없어 재계산을 접수하지 못했습니다.",
      details: { code: error.message },
      now: input.now,
    });
  }
}

export async function castVote(db: AppDb, input: CastVoteInput): Promise<void> {
  assertValidVoteInput(input);
  const previous = await db.query.currentVotes.findFirst({
    where: and(
      eq(currentVotes.placeId, input.placeId),
      eq(currentVotes.userId, input.userId),
    ),
  });

  const previousEvent = previous
    ? await db.query.voteEvents.findFirst({
        where: eq(voteEvents.id, previous.eventId),
      })
    : null;
  if (await applyFeedbackOnlyUpdate(db, input, previous, previousEvent)) return;

  await writeVoteChange(db, input, previous);
  await markRatingStale(db, input.placeId, input.now);
  await enqueueRatingRecompute(db, {
    placeId: input.placeId,
    reason: "VOTE_CHANGED",
    now: input.now,
  });
}

export async function withdrawVote(
  db: AppDb,
  input: Pick<CastVoteInput, "placeId" | "userId" | "now" | "eventId"> & {
    clearFeedback?: boolean;
    expectedEventId?: string;
  },
): Promise<boolean> {
  const previous = await db.query.currentVotes.findFirst({
    where: and(
      eq(currentVotes.placeId, input.placeId),
      eq(currentVotes.userId, input.userId),
    ),
  });
  if (!previous) {
    if (input.expectedEventId) throw new Error("VOTE_VERSION_CONFLICT");
    return false;
  }
  if (input.expectedEventId && input.expectedEventId !== previous.eventId)
    throw new Error("VOTE_VERSION_CONFLICT");

  await writeVoteWithdrawal(db, input, previous);
  await markRatingStale(db, input.placeId, input.now);
  await enqueueWithdrawalRecompute(db, input);
  return true;
}
