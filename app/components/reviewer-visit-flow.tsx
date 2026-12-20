import "../styles/reviewer-moderation.css";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, useFetcher } from "react-router";

import { AppToast, type AppToastValue } from "./app-toast";
import { type ReviewerPlaceOption, type ReviewerPlacePage } from "../features/ratings/reviewer-place-search";
import { photoRightsFromForm, reviewerModerationErrorMessage } from "./reviewer-visit-moderation";
import { ReviewerBadgeStep, ReviewerEvaluationStep, ReviewerPhotoStep, ReviewerPlaceStep, ReviewerPreviewStep } from "./reviewer-visit-steps";
import { ReviewerVisitHistory, type ReviewerVisitHistoryEntry } from "./reviewer-visit-history";
import {
  reviewerPhotoErrorMessage,
} from "../features/ratings/reviewer-photo.client";
import { useReviewerVisitDraft } from "../features/ratings/use-reviewer-visit-draft";
import { useReviewerVisitPhotos } from "../features/ratings/use-reviewer-visit-photos";
import {
  REVIEWER_BADGE_CATALOG,
  REVIEWER_EVALUATION_LABELS,
  type ReviewerCategoryName,
} from "../features/ratings/reviewer-visit";

type ReviewerCategory = { id: string; name: string; emoji: string };

type Props = {
  canSubmit?: boolean;
  historyNextHref?: string | null;
  historyHasCursor?: boolean;
  places: ReviewerPlaceOption[];
  placePage?: ReviewerPlacePage;
  categories: ReviewerCategory[];
  history: ReviewerVisitHistoryEntry[];
  goldenQuota: { used: number; limit: number; remaining: number };
  publishedReviewId: string | null;
  photoUploadEnabled: boolean;
  pilotPhotoAfterSubmission?: boolean;
  pilotPhotoReviewIds?: string[];
  notice: "review-submitted" | "review-with-photos-submitted" | "review-updated" | "review-withdrawn" | null;
};

export function ReviewerVisitFlow({ canSubmit = true, historyNextHref = null, historyHasCursor = false, places, placePage, categories, history, goldenQuota, publishedReviewId, photoUploadEnabled, pilotPhotoAfterSubmission = false, pilotPhotoReviewIds = [], notice }: Props) {
  const fetcher = useFetcher<{ ok: false; error: string }>();
  const [categoryQuery, setCategoryQuery] = useState("");
  const [badgeError, setBadgeError] = useState("");
  const submitLockRef = useRef(false);
  const [publishLocked, setPublishLocked] = useState(false);
  const [golden, setGolden] = useState(false);
  const [goldenReason, setGoldenReason] = useState("");
  const [formError, setFormError] = useState("");
  const [toast, setToast] = useState<AppToastValue | null>(() => notice
    ? { kind: "success", message: notice === "review-with-photos-submitted" ? "사진과 리뷰를 검수 요청했어요." : notice === "review-withdrawn" ? "리뷰를 철회했어요." : "리뷰를 검수 요청했어요." }
    : null);

  const draft = useReviewerVisitDraft({
    canSubmit,
    places,
    categories,
    pilotPhotoAfterSubmission,
    publishedReviewId,
    showToast: setToast,
  });
  const {
    step, setStep, placeId, setPlaceId, categoryId, setCategoryId,
    evaluation, setEvaluation, badges, setBadges, chosenPlace, setChosenPlace,
    restoreError, restored, hydrated, draftVersion, setDraftVersion,
    restoreState, retryPendingDraft, resetDraft,
  } = draft;

  const { photos, preparingPhotos, selectPhotos, removePhoto, replacePhotos } = useReviewerVisitPhotos({
    clearFormError: () => setFormError(""),
    showError: (message) => { setFormError(message); setToast({ kind: "error", message }); },
    showInfo: (message) => setToast({ kind: "info", message }),
  });

  const selectedPlace = chosenPlace?.placeId === placeId ? chosenPlace : places.find((place) => place.placeId === placeId) ?? null;
  const selectedTempUnavailable = pilotPhotoAfterSubmission && selectedPlace?.isTemporary === true;
  const initialPlacePage = useMemo(() => placePage ?? { query: "", places, nextCursor: null }, [placePage, places]);
  const selectedCategory = categories.find((category) => category.id === categoryId) ?? null;
  const categoryName = selectedCategory?.name as ReviewerCategoryName | undefined;
  const badgeOptions = categoryName ? REVIEWER_BADGE_CATALOG[categoryName] ?? [] : [];
  const filteredCategories = useMemo(() => {
    const query = categoryQuery.trim().toLocaleLowerCase("ko");
    return categories.filter((category) => !query || `${category.emoji} ${category.name}`.toLocaleLowerCase("ko").includes(query));
  }, [categories, categoryQuery]);

  useEffect(() => {
    if (!publishedReviewId || (notice !== "review-submitted" && notice !== "review-with-photos-submitted")) return;
    discardDraft();
  }, [publishedReviewId, notice]);

  useEffect(() => {
    if (!notice) return;
    setToast({ kind: "success", message: notice === "review-with-photos-submitted" ? "사진과 리뷰를 검수 요청했어요." : notice === "review-withdrawn" ? "리뷰를 철회했어요." : "리뷰를 검수 요청했어요." });
  }, [notice]);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data || fetcher.data.ok !== false) return;
    const message = fetcher.data.error.startsWith("REVIEW_") ? reviewerModerationErrorMessage(fetcher.data.error) : reviewerPhotoErrorMessage(fetcher.data.error);
    setFormError(message);
    setToast({ kind: "error", message });
  }, [fetcher.data, fetcher.state]);

  useEffect(() => {
    if (fetcher.state !== "idle" || !submitLockRef.current) return;
    submitLockRef.current = false;
    setPublishLocked(false);
  }, [fetcher.state]);

  function choosePlace(nextPlace: ReviewerPlaceOption) {
    if (nextPlace.placeId === placeId || (pilotPhotoAfterSubmission && nextPlace.isTemporary)) return;
    if (nextPlace.placeId !== placeId) {
      setEvaluation(null);
      replacePhotos([]);
      setGolden(false);
      setGoldenReason("");
      setDraftVersion((value) => value + 1);
      if (placeId) setToast({ kind: "info", message: "장소를 바꿨어요. 방문 근거와 사진을 다시 확인해 주세요." });
    }
    setPlaceId(nextPlace.placeId);
    setChosenPlace(nextPlace);
    const primary = categories.find((category) => category.id === nextPlace.categoryId);
    setCategoryId(primary?.id ?? "");
    setBadges([]);
    setBadgeError("");
  }

  function chooseCategory(nextCategoryId: string) {
    setCategoryId(nextCategoryId);
    setBadges([]);
    setBadgeError("");
  }

  function toggleBadge(badge: string) {
    if (badges.includes(badge)) {
      setBadges((current) => current.filter((item) => item !== badge));
      setBadgeError("");
      return;
    }
    if (badges.length >= 2) {
      setBadgeError("배지는 최대 2개까지 선택할 수 있어요.");
      return;
    }
    setBadges((current) => [...current, badge]);
    setBadgeError("");
  }

  function discardDraft() {
    resetDraft();
    replacePhotos([]);
    setGolden(false);
    setGoldenReason("");
  }

  function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedTempUnavailable) return;
    if (submitLockRef.current || fetcher.state !== "idle" || preparingPhotos) {
      if (submitLockRef.current) setToast({ kind: "info", message: "리뷰를 제출하고 있어요." });
      return;
    }
    submitLockRef.current = true;
    setPublishLocked(true);
    setFormError("");
    const form = new FormData(event.currentTarget);
    form.delete("photos");
    const orderedPhotos = [...photos].sort((first, second) => first.position - second.position);
    orderedPhotos.forEach((photo) => form.append("photos", photo.file));
    form.set("photoMetadata", JSON.stringify(orderedPhotos.map((photo, position) => { const { photoId: _photoId, ...metadata } = photoRightsFromForm(form, String(photo.position), ""); return { ...metadata, position }; })));
    for (const photo of orderedPhotos) for (const key of ["takenOn", "rightsBasis", "rightsNote", "caption", "privacyChecked"]) form.delete(`${key}-${photo.position}`);
    fetcher.submit(form, { method: "post", encType: "multipart/form-data" });
  }

  const goldenEligible = photoUploadEnabled && photos.length > 0 && badges.length === 2;
  const publishing = publishLocked || fetcher.state !== "idle";
  const canPublishGolden = !golden || (goldenReason.trim().length >= 15 && goldenReason.trim().length <= 100);

  useEffect(() => {
    if (!goldenEligible) setGolden(false);
  }, [goldenEligible]);

  function continueReview() {
    if (step === 4) {
      const photoStep = document.getElementById("review-step-photo")?.closest("section");
      const controls = photoStep?.querySelectorAll("input, select, textarea");
      for (const control of controls ?? []) {
        if ("checkValidity" in control && typeof control.checkValidity === "function" && !control.checkValidity()) {
          if ("reportValidity" in control && typeof control.reportValidity === "function") control.reportValidity();
          return;
        }
      }
    }
    setStep((current) => Math.min(5, current + 1));
  }

  const canContinue = step === 1 ? Boolean(selectedPlace && !selectedTempUnavailable)
    : step === 2 ? Boolean(evaluation)
      : step === 3 ? Boolean(selectedCategory)
        : true;

  useEffect(() => {
    if (!pilotPhotoAfterSubmission || step !== 4) return;
    const heading = document.getElementById("review-step-photo");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "center" });
  }, [pilotPhotoAfterSubmission, step]);

  const canManageReceiptPhoto = publishedReviewId && notice !== "review-withdrawn" && pilotPhotoReviewIds.includes(publishedReviewId);
  const photoStepLabel = pilotPhotoAfterSubmission ? "사진" : "사진·Golden";

  return (
    <main id="main" className="reviewer-publish shell">
      <header className="reviewer-publish__hero">
        <div>
          <p className="eyebrow">REVIEWER / VISIT NOTE</p>
          <h1>{canSubmit ? "방문 리뷰 제출" : "내 방문 리뷰"}</h1>
          <p>직접 확인한 방문 근거와 맛의 핵심을 남겨 주세요. 관리자 승인 전에는 공개되지 않아요.</p>
        </div>
        {canSubmit && !pilotPhotoAfterSubmission && <div className="reviewer-quota" aria-label="Golden Pick 이번 달 사용량">
          <span>GOLDEN PICK</span>
          <strong>이번 달 {goldenQuota.used}/{goldenQuota.limit} 사용</strong>
          <small>{goldenQuota.remaining}개 남음</small>
        </div>}
      </header>

      {publishedReviewId && notice && (
        <section className="reviewer-success" aria-live="polite">
          <span>{notice === "review-withdrawn" ? "철회 완료" : "검수 요청 완료"}</span>
          <strong>{notice === "review-withdrawn" ? "공개 대상에서 제외했어요. 기록은 보존됩니다." : "관리자 검수 후 공개 여부를 안내해요. 아직 추천에 반영되지 않았어요."}</strong>
          {canManageReceiptPhoto
            ? <Link className="inline-flex min-h-11 items-center" to={`/reviewer/pilot-photo/${encodeURIComponent(publishedReviewId)}`}>직접인증 사진 관리</Link>
            : <a href={`#review-${publishedReviewId}`}>제출 기록 보기</a>}
        </section>
      )}
      {restored && !publishedReviewId && (
        <div className="reviewer-draft-banner" role="status">
          <span>작성 중이던 리뷰를 이어서 열었어요.</span>
          <button type="button" onClick={discardDraft}>처음부터</button>
        </div>
      )}

      {!canSubmit && <p className="reviewer-moderation-notice">새 리뷰 제출과 내용 수정은 활동 리뷰어만 할 수 있어요. 본인이 남긴 자료의 상태 확인과 철회·사진 삭제는 아래 제출 기록에서 할 수 있습니다.</p>}
      {canSubmit && <>
      {!hydrated && <p className="reviewer-moderation-notice" role="status">화면 준비 중이에요. 준비가 끝나면 장소를 선택해 주세요.</p>}
      {restoreError && <div role="alert"><p>{restoreError}</p><button type="button" className="reviewer-secondary" disabled={restoreState !== "idle"} onClick={retryPendingDraft}>작성 중인 장소 다시 확인</button><button type="button" className="reviewer-secondary" onClick={discardDraft}>새로 작성</button></div>}
      <nav className="reviewer-steps" aria-label="리뷰 제출 단계">
        {["1. 장소", "2. 평가", "3. 맛 배지", `4. ${photoStepLabel}`, "5. 확인"].map((label, index) => (
          <button key={label} type="button" aria-current={step === index + 1 ? "step" : undefined} disabled={!hydrated || index + 1 > step || publishing || preparingPhotos} onClick={() => setStep(index + 1)}>
            {label}
          </button>
        ))}
      </nav>

      <fetcher.Form method="post" className="reviewer-workspace" encType="multipart/form-data" onSubmit={submitReview} aria-busy={!hydrated || publishing || preparingPhotos}>
        <input type="hidden" name="intent" value="publish-review" />
        <input type="hidden" name="placeId" value={placeId} />
        <input type="hidden" name="categoryId" value={categoryId} />
        <input type="hidden" name="categoryName" value={selectedCategory?.name ?? ""} />
        <input type="hidden" name="evaluation" value={evaluation ?? ""} />
        <input type="hidden" name="golden" value={golden ? "1" : "0"} />
        <input type="hidden" name="goldenReason" value={golden ? goldenReason : ""} />
        {badges.map((badge) => <input key={badge} type="hidden" name="badges" value={badge} />)}

        {formError && <p className="reviewer-form-error" role="alert">{formError}</p>}
        {selectedTempUnavailable && <p className="reviewer-form-error" role="alert">장소 단계에서 사진을 첨부할 수 있는 일반 공개 장소를 다시 선택해 주세요.</p>}

        <fieldset className="reviewer-card-stack" disabled={!hydrated || publishing || preparingPhotos}>
          <ReviewerPlaceStep hidden={step !== 1} initialPlacePage={initialPlacePage} selectedPlace={selectedPlace} pilotPhotoAfterSubmission={pilotPhotoAfterSubmission} onChoose={choosePlace} />
          <ReviewerEvaluationStep hidden={step !== 2} evaluation={evaluation} onChoose={setEvaluation} />
          <ReviewerBadgeStep hidden={step !== 3} categoryQuery={categoryQuery} onCategoryQueryChange={setCategoryQuery} filteredCategories={filteredCategories} categoryId={categoryId} onChooseCategory={chooseCategory} selectedCategory={selectedCategory} badges={badges} badgeOptions={badgeOptions} badgeError={badgeError} onToggleBadge={toggleBadge} />
          <ReviewerPhotoStep hidden={step !== 4} pilotPhotoAfterSubmission={pilotPhotoAfterSubmission} photoUploadEnabled={photoUploadEnabled} preparingPhotos={preparingPhotos} publishing={publishing} photos={photos} onSelectPhotos={(files, input) => void selectPhotos(files, input)} onRemovePhoto={removePhoto} golden={golden} goldenReason={goldenReason} goldenEligible={goldenEligible} onGoldenChange={() => setGolden((current) => !current)} onGoldenReasonChange={setGoldenReason} />
          <ReviewerPreviewStep hidden={step !== 5} selectedPlace={selectedPlace} evaluation={evaluation} golden={golden} goldenReason={goldenReason} selectedCategory={selectedCategory} badges={badges} photoCount={photos.length} pilotPhotoAfterSubmission={pilotPhotoAfterSubmission} draftVersion={draftVersion} />
        </fieldset>

        <aside className="reviewer-live-summary" aria-label="현재 리뷰 요약">
          <p className="eyebrow">LIVE SUMMARY</p>
          <strong>{selectedPlace?.placeName ?? "장소를 먼저 골라주세요"}</strong>
          <span>{evaluation ? REVIEWER_EVALUATION_LABELS[evaluation] : "평가 미선택"} · {selectedCategory?.name ?? "카테고리 미선택"}</span>
          <div>{badges.map((badge) => <i key={badge}>{badge}</i>)}</div>
          <small>{pilotPhotoAfterSubmission ? "사진 첨부 가능 여부는 제출 기록에서 확인해요." : "사진은 자동 저장하지 않으며, 제출할 때만 업로드됩니다."}</small>
        </aside>

        <div className="reviewer-actions">
          <button type="button" className="reviewer-secondary" disabled={step === 1 || publishing || preparingPhotos} onClick={() => setStep((current) => Math.max(1, current - 1))}>이전</button>
          {step < 5 ? (
            <button type="button" className="reviewer-primary" disabled={!canContinue || publishing || preparingPhotos} onClick={continueReview}>
              {step === 1 ? "다음: 평가" : step === 2 ? "다음: 맛 배지" : step === 3 ? `다음: ${photoStepLabel}` : "다음: 확인"}
            </button>
          ) : (
            <button type="submit" className="reviewer-primary" disabled={!selectedPlace || selectedTempUnavailable || !selectedCategory || !evaluation || !canPublishGolden || publishing || preparingPhotos}>{publishing ? "제출 중…" : "검수 요청"}</button>
          )}
        </div>
      </fetcher.Form>
      </>}

      <ReviewerVisitHistory history={history} historyNextHref={historyNextHref} historyHasCursor={historyHasCursor} canSubmit={canSubmit} pilotPhotoReviewIds={pilotPhotoReviewIds} />
      <AppToast toast={toast} onClose={() => setToast(null)} />
    </main>
  );
}
