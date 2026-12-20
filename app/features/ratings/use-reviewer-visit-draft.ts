import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";

import { reviewerPlaceSearchHref, type ReviewerPlaceOption, type ReviewerPlaceResponse } from "./reviewer-place-search";
import { REVIEWER_BADGE_CATALOG, type ReviewerCategoryName, type ReviewerEvaluation } from "./reviewer-visit";

type ReviewerCategory = { id: string; name: string; emoji: string };

export type ReviewerVisitDraft = {
  step: number;
  placeId: string;
  categoryId: string;
  evaluation: ReviewerEvaluation | null;
  badges: string[];
};

const DRAFT_KEY = "retaste:reviewer-visit:v3";

export function removeStoredReviewerVisitDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* 저장소 사용 여부와 본인 기록 접근은 분리한다. */ }
}

type Args = {
  canSubmit: boolean;
  places: ReviewerPlaceOption[];
  categories: ReviewerCategory[];
  pilotPhotoAfterSubmission: boolean;
  publishedReviewId: string | null;
  showToast: (toast: { kind: "info" | "success" | "error"; message: string }) => void;
};

export function useReviewerVisitDraft({ canSubmit, places, categories, pilotPhotoAfterSubmission, publishedReviewId, showToast }: Args) {
  const restoreFetcher = useFetcher<ReviewerPlaceResponse>();
  const [step, setStep] = useState(1);
  const [placeId, setPlaceId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [evaluation, setEvaluation] = useState<ReviewerEvaluation | null>(null);
  const [badges, setBadges] = useState<string[]>([]);
  const [chosenPlace, setChosenPlace] = useState<ReviewerPlaceOption | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [restored, setRestored] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const initialized = useRef(false);
  const restoreSequence = useRef(0);
  const pendingDraft = useRef<{ draft: ReviewerVisitDraft; key: string } | null>(null);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    if (!canSubmit) { setHydrated(true); return; }
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) {
        const draft = JSON.parse(saved) as ReviewerVisitDraft;
        if (typeof draft.placeId === "string" && draft.placeId.length > 0 && draft.placeId.length <= 128 && Array.isArray(draft.badges)) {
          const available = places.find((place) => place.placeId === draft.placeId);
          if (available) applyRestoredDraft(draft, available);
          else { requestDraftPlace(draft); return; }
        }
      }
    } catch {
      removeStoredReviewerVisitDraft();
    }
    setHydrated(true);
  }, [places]);

  useEffect(() => {
    const pending = pendingDraft.current;
    if (!pending || !restoreFetcher.data || restoreFetcher.state !== "idle" || restoreFetcher.data.requestKey !== pending.key) return;
    if (!restoreFetcher.data.ok) { setRestoreError(restoreFetcher.data.message); return; }
    applyRestoredDraft(pending.draft, restoreFetcher.data.selectedPlace);
    pendingDraft.current = null;
    setHydrated(true);
  }, [restoreFetcher.data, restoreFetcher.state]);

  useEffect(() => {
    if (!hydrated || (publishedReviewId && !placeId)) return;
    const draft: ReviewerVisitDraft = { step, placeId, categoryId, evaluation, badges };
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* 입력은 메모리에 유지하고 제출을 막지 않는다. */ }
  }, [badges, categoryId, evaluation, hydrated, placeId, publishedReviewId, step]);

  function requestDraftPlace(draft: ReviewerVisitDraft) {
    const key = `draft-${++restoreSequence.current}`;
    pendingDraft.current = { draft, key };
    setRestoreError("");
    void restoreFetcher.load(reviewerPlaceSearchHref("", key, null, draft.placeId));
  }

  function retryPendingDraft() {
    if (pendingDraft.current) requestDraftPlace(pendingDraft.current.draft);
  }

  function applyRestoredDraft(draft: ReviewerVisitDraft, place: ReviewerPlaceOption | null) {
    const temporaryUnavailable = pilotPhotoAfterSubmission && place?.isTemporary === true;
    const availablePlace = temporaryUnavailable ? null : place;
    const category = categories.find((item) => item.id === draft.categoryId) ?? categories.find((item) => item.id === availablePlace?.categoryId);
    const allowed = category ? REVIEWER_BADGE_CATALOG[category.name as ReviewerCategoryName] ?? [] : [];
    setStep(availablePlace ? Math.max(1, Math.min(5, Number.isInteger(draft.step) ? draft.step : 1)) : 1);
    setPlaceId(availablePlace?.placeId ?? ""); setChosenPlace(availablePlace);
    setCategoryId(category?.id ?? "");
    setEvaluation(["RECOMMEND", "HOLD", "NOT_RECOMMEND"].includes(draft.evaluation ?? "") ? draft.evaluation : null);
    setBadges(draft.badges.filter((badge) => typeof badge === "string" && (allowed as readonly string[]).includes(badge)).slice(0, 2));
    setRestored(Boolean(availablePlace));
    if (!availablePlace) showToast({ kind: "info", message: temporaryUnavailable ? "작성 중이던 TEMP 장소에는 사진을 첨부할 수 없어요. 일반 공개 장소를 선택해 주세요." : "작성 중이던 장소를 더 이상 선택할 수 없어요. 다른 검수 장소를 골라주세요." });
  }

  function resetDraft() {
    pendingDraft.current = null;
    setRestoreError(""); setHydrated(true); setChosenPlace(null);
    removeStoredReviewerVisitDraft();
    setStep(1);
    setPlaceId("");
    setCategoryId("");
    setEvaluation(null);
    setBadges([]);
    setRestored(false);
    setDraftVersion((value) => value + 1);
  }

  return {
    step, setStep,
    placeId, setPlaceId,
    categoryId, setCategoryId,
    evaluation, setEvaluation,
    badges, setBadges,
    chosenPlace, setChosenPlace,
    restoreError,
    restored, setRestored,
    hydrated, setHydrated,
    draftVersion, setDraftVersion,
    restoreState: restoreFetcher.state,
    retryPendingDraft,
    resetDraft,
  };
}
