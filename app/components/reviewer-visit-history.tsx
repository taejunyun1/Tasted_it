import { Link } from "react-router";

import { OwnerVisitActions, reviewerVisitStatusLabels, type ReviewerVisitStatus } from "./reviewer-visit-moderation";
import { REVIEWER_EVALUATION_LABELS } from "../features/ratings/reviewer-visit";

export type ReviewerVisitHistoryEntry = {
  id: string;
  placeId: string;
  placeSlug: string;
  placeName: string;
  categoryId: string;
  categoryName: string;
  evaluation: "RECOMMEND" | "HOLD" | "NOT_RECOMMEND";
  badgesJson: string;
  photoCount: number;
  goldenPickEventId: string | null;
  version: number;
  publishedAt: string;
  isCurrent?: boolean; goldenRequested?: boolean; goldenReason?: string | null; cleanupPending?: boolean;
  status?: ReviewerVisitStatus;
  reviewReason?: string | null;
  visitedOn?: string | null;
  visitNote?: string | null;
  disclosure?: string | null;
  photos: Array<{ id: string; url: string; position?: number; takenOn?: string | null; rightsBasis?: string | null; rightsNote?: string | null; caption?: string | null; privacyChecked?: boolean }>;
};

const publishedDateFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export function formatReviewerPublishedDate(value: string) {
  return publishedDateFormatter.format(new Date(value));
}

function parseBadges(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

type Props = {
  history: ReviewerVisitHistoryEntry[];
  historyNextHref?: string | null;
  historyHasCursor?: boolean;
  canSubmit: boolean;
  pilotPhotoReviewIds: string[];
};

export function ReviewerVisitHistory({ history, historyNextHref = null, historyHasCursor = false, canSubmit, pilotPhotoReviewIds }: Props) {
  return (
    <section className="reviewer-history" aria-labelledby="reviewer-history-title">
      <div><p className="eyebrow">내 제출 기록</p><h2 id="reviewer-history-title">내 제출 기록</h2></div>
      <nav className="reviewer-moderation-filters" aria-label="내 제출 기록 페이지">
        {historyHasCursor && <Link to="/reviewer/ratings">최근 기록으로</Link>}
        {historyNextHref && <Link to={historyNextHref}>이전 제출 기록</Link>}
      </nav>
      {history.length ? <div className="reviewer-history-list">{history.map((review) => {
        const reviewBadges = parseBadges(review.badgesJson).slice(0, 2);
        const firstPhoto = review.photos[0];
        const hasPilotPhotoLink = pilotPhotoReviewIds.includes(review.id);
        return (
          <article className="reviewer-history-row" data-has-photo={firstPhoto ? "true" : undefined} key={review.id} id={`review-${review.id}`}>
            {firstPhoto ? <img className="reviewer-history-thumb" src={firstPhoto.url} alt="" loading="lazy" /> : null}
            <div className="reviewer-history-main">
              <div className="reviewer-history-meta">
                <span className="reviewer-moderation-status">{reviewerVisitStatusLabels[review.status ?? "LEGACY_UNREVIEWED"]}</span>
                <span>{review.isCurrent ? "현재 제출 기록" : "이전 방문 기록"}</span>
                <span className="reviewer-history-evaluation">{REVIEWER_EVALUATION_LABELS[review.evaluation]}</span>
                {review.goldenPickEventId ? <span className="reviewer-history-golden">Golden Pick</span> : null}
              </div>
              <h3><Link className="reviewer-history-place-link" to={`/places/${review.placeSlug}`}>{review.placeName}</Link></h3>
              <p>{review.categoryName}</p>
              {reviewBadges.length ? <div className="reviewer-history-badges" aria-label={`${review.placeName} 맛 배지`}>
                {reviewBadges.map((badge) => <i key={badge}>{badge}</i>)}
              </div> : null}
            </div>
            <div className="reviewer-history-summary">
              {hasPilotPhotoLink && <Link className="reviewer-history-place-link" to={`/reviewer/pilot-photo/${encodeURIComponent(review.id)}`}>직접인증 사진 관리</Link>}
              {(!hasPilotPhotoLink || review.photos.length > 0) && <span className="reviewer-history-photo-count">{review.photos.length ? `사진 ${review.photos.length}장` : "사진 없음"}</span>}
              <time dateTime={review.publishedAt}>{formatReviewerPublishedDate(review.publishedAt)}</time>
            </div>
            {review.reviewReason && <p className="reviewer-moderation-reason">검수 사유: {review.reviewReason}</p>}
            <OwnerVisitActions key={`${review.id}-${review.version}`} review={review} canEdit={canSubmit} />
          </article>
        );
      })}</div> : <p className="reviewer-empty">아직 제출한 방문 리뷰가 없어요. 첫 기록을 남겨보세요.</p>}
    </section>
  );
}
