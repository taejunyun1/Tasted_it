import type { ReviewerPlaceOption, ReviewerPlacePage } from "../features/ratings/reviewer-place-search";
import { REVIEWER_EVALUATION_LABELS, type ReviewerEvaluation } from "../features/ratings/reviewer-visit";
import type { ReviewerVisitPhoto } from "../features/ratings/use-reviewer-visit-photos";
import { ReviewerPlacePicker } from "./reviewer-place-picker";
import { PhotoRightsFields, VisitEvidenceFields } from "./reviewer-visit-moderation";

type ReviewerCategory = { id: string; name: string; emoji: string };

type StepVisibility = { hidden: boolean };

export function ReviewerPlaceStep({ hidden, initialPlacePage, selectedPlace, pilotPhotoAfterSubmission, onChoose }: StepVisibility & {
  initialPlacePage: ReviewerPlacePage;
  selectedPlace: ReviewerPlaceOption | null;
  pilotPhotoAfterSubmission: boolean;
  onChoose: (place: ReviewerPlaceOption) => void;
}) {
  return (
    <section className="reviewer-step-card" hidden={hidden} aria-labelledby="review-step-place">
      <p className="eyebrow">STEP 01 / PLACE</p>
      <h2 id="review-step-place">어디를 다녀오셨나요?</h2>
      <p>{pilotPhotoAfterSubmission ? "직접인증 사진을 첨부할 수 있는 일반 공개 장소를 선택해 주세요." : "검수된 장소를 검색해 선택하세요. 선택한 장소의 대표 카테고리를 먼저 보여드려요."}</p>
      <ReviewerPlacePicker initialPage={initialPlacePage} selectedPlace={selectedPlace} directVerification={pilotPhotoAfterSubmission} onChoose={onChoose} />
    </section>
  );
}

export function ReviewerEvaluationStep({ hidden, evaluation, onChoose }: StepVisibility & {
  evaluation: ReviewerEvaluation | null;
  onChoose: (evaluation: ReviewerEvaluation) => void;
}) {
  return (
    <section className="reviewer-step-card" hidden={hidden} aria-labelledby="review-step-evaluation">
      <p className="eyebrow">STEP 02 / EVALUATION</p>
      <h2 id="review-step-evaluation">이번 방문을 어떻게 판단했나요?</h2>
      <p>다른 리뷰어의 개별 결과를 보지 않고 이번 방문을 판단해 주세요.</p>
      <div className="reviewer-evaluation-grid">
        {([
          ["RECOMMEND", "추천", "다른 사람에게 자신 있게 권할 수 있어요."],
          ["HOLD", "보류", "한 번 더 확인한 뒤 판단하고 싶어요."],
          ["NOT_RECOMMEND", "비추천", "이번 방문에서는 추천하기 어려웠어요."],
        ] as const).map(([value, label, description]) => (
          <button key={value} type="button" aria-label={label} aria-pressed={evaluation === value} onClick={() => onChoose(value)}>
            <strong>{label}</strong><span>{description}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function ReviewerBadgeStep({ hidden, categoryQuery, onCategoryQueryChange, filteredCategories, categoryId, onChooseCategory, selectedCategory, badges, badgeOptions, badgeError, onToggleBadge }: StepVisibility & {
  categoryQuery: string;
  onCategoryQueryChange: (query: string) => void;
  filteredCategories: ReviewerCategory[];
  categoryId: string;
  onChooseCategory: (categoryId: string) => void;
  selectedCategory: ReviewerCategory | null;
  badges: string[];
  badgeOptions: readonly string[];
  badgeError: string;
  onToggleBadge: (badge: string) => void;
}) {
  return (
    <section className="reviewer-step-card" hidden={hidden} aria-labelledby="review-step-badges">
      <p className="eyebrow">STEP 03 / TASTE BADGES</p>
      <h2 id="review-step-badges">맛의 핵심을 골라주세요.</h2>
      <p>카테고리마다 3개만 보여드리고, 그중 최대 2개를 선택할 수 있어요. 선택하지 않아도 제출할 수 있습니다.</p>
      <label className="reviewer-search reviewer-search--category">
        <span>음식 카테고리 검색</span>
        <input value={categoryQuery} onChange={(event) => onCategoryQueryChange(event.target.value)} placeholder="42개 음식 카테고리 검색" />
      </label>
      <div className="reviewer-category-chips" aria-label="음식 카테고리">
        {filteredCategories.map((category) => (
          <button key={category.id} type="button" aria-pressed={categoryId === category.id} onClick={() => onChooseCategory(category.id)}>
            {category.emoji} {category.name}
          </button>
        ))}
      </div>
      {selectedCategory && (
        <div className="reviewer-badge-picker">
          <div><strong>{selectedCategory.emoji} {selectedCategory.name}</strong><span>{badges.length}/2 선택</span></div>
          <div>
            {badgeOptions.map((badge) => (
              <button key={badge} type="button" aria-pressed={badges.includes(badge)} disabled={!badges.includes(badge) && badges.length >= 2} onClick={() => onToggleBadge(badge)}>{badge}</button>
            ))}
          </div>
          <p aria-live="polite" data-complete={!badgeError && badges.length === 2 ? true : undefined}>{badgeError || (badges.length === 2 ? "2개 선택 완료 · 선택한 배지를 해제하면 바꿀 수 있어요." : "")}</p>
        </div>
      )}
    </section>
  );
}

export function ReviewerPhotoStep({ hidden, pilotPhotoAfterSubmission, photoUploadEnabled, preparingPhotos, publishing, photos, onSelectPhotos, onRemovePhoto, golden, goldenReason, goldenEligible, onGoldenChange, onGoldenReasonChange }: StepVisibility & {
  pilotPhotoAfterSubmission: boolean;
  photoUploadEnabled: boolean;
  preparingPhotos: boolean;
  publishing: boolean;
  photos: ReviewerVisitPhoto[];
  onSelectPhotos: (files: File[], input: HTMLInputElement) => void;
  onRemovePhoto: (position: number) => void;
  golden: boolean;
  goldenReason: string;
  goldenEligible: boolean;
  onGoldenChange: () => void;
  onGoldenReasonChange: (reason: string) => void;
}) {
  return (
    <section className="reviewer-step-card" hidden={hidden} aria-labelledby="review-step-photo">
      <p className="eyebrow">{pilotPhotoAfterSubmission ? "STEP 04 / PHOTO" : "STEP 04 / PHOTO & GOLDEN"}</p>
      {pilotPhotoAfterSubmission ? <>
        <h2 id="review-step-photo" tabIndex={-1}>사진은 리뷰 제출 후에 첨부해요.</h2>
        <p>검수를 요청한 뒤 해당 리뷰에 <strong>직접인증 사진 관리</strong>가 표시되면 직접 촬영한 JPEG·PNG·WebP 사진 한 장을 첨부할 수 있어요.</p>
        <p>다른 사람의 얼굴이나 차량 번호, 영수증의 개인정보는 가려 주세요. 리뷰와 사진이 모두 승인되면 장소 상세에 공개돼요.</p>
      </> : <>
      <h2 id="review-step-photo">사진은 선택 사항이에요.</h2>
      <p>얼굴·차량 번호·영수증 개인정보는 올리지 마세요. 선택한 사진은 이 기기에서 JPEG로 다시 준비한 뒤, 리뷰를 제출할 때 저장됩니다. 관리자 승인 전에는 공개되지 않아요.</p>
      {photoUploadEnabled ? <>
        <label className="reviewer-photo-picker" aria-disabled={preparingPhotos || publishing}>
          <strong>{preparingPhotos ? "사진 준비 중" : photos.length ? "사진 교체" : "사진 선택"}</strong>
          <span>최대 5장 · 제출 전에는 이 기기에서만 미리보기</span>
          <input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={preparingPhotos || publishing} onChange={(event) => onSelectPhotos(Array.from(event.currentTarget.files ?? []), event.currentTarget)} />
        </label>
        {photos.length > 0 && <ul className="reviewer-photo-list">{photos.map((photo, index) => <li key={photo.selectionKey}>
          <img src={photo.previewUrl} alt={`제출 전 사진 ${index + 1}`} />
          <span>{index + 1}</span><b>관리자 승인 후 공개</b>
          <button type="button" onClick={() => onRemovePhoto(photo.position)} disabled={publishing}>제거</button>
          <PhotoRightsFields fieldKey={String(photo.position)} number={index + 1} />
        </li>)}</ul>}
      </> : <p className="reviewer-photo-unavailable">사진 업로드 기능을 준비 중이에요. 사진 없이 리뷰는 제출할 수 있어요.</p>}
      <div className="reviewer-golden-disabled">
        <div><span>Golden Pick</span><strong>{goldenEligible ? "이 리뷰를 Golden Pick으로 남길 수 있어요" : "사진 1장과 맛 배지 2개를 먼저 선택해 주세요"}</strong></div>
        <p>Golden Pick은 사진 1장, 맛 배지 정확히 2개, 15–100자 이유와 관리자 승인이 모두 확인된 뒤 반영됩니다.</p>
        <button type="button" aria-pressed={golden} disabled={!goldenEligible || publishing} onClick={onGoldenChange}>Golden Pick 선택</button>
        {golden && <label className="reviewer-golden-reason"><span>Golden Pick 이유</span><textarea value={goldenReason} maxLength={100} minLength={15} onChange={(event) => onGoldenReasonChange(event.target.value)} placeholder="다른 사람에게 꼭 권하고 싶은 이유를 15자 이상 남겨주세요." /></label>}
      </div>
      </>}
    </section>
  );
}

export function ReviewerPreviewStep({ hidden, selectedPlace, evaluation, golden, goldenReason, selectedCategory, badges, photoCount, pilotPhotoAfterSubmission, draftVersion }: StepVisibility & {
  selectedPlace: ReviewerPlaceOption | null;
  evaluation: ReviewerEvaluation | null;
  golden: boolean;
  goldenReason: string;
  selectedCategory: ReviewerCategory | null;
  badges: string[];
  photoCount: number;
  pilotPhotoAfterSubmission: boolean;
  draftVersion: number;
}) {
  return (
    <section className="reviewer-step-card reviewer-preview" hidden={hidden} aria-labelledby="review-step-preview">
      <p className="eyebrow">STEP 05 / PREVIEW</p>
      <h2 id="review-step-preview">제출 전 한 번만 확인해 주세요</h2>
      <dl>
        <div><dt>장소</dt><dd>{selectedPlace?.placeName ?? "선택 전"}</dd></div>
        <div><dt>평가</dt><dd>{evaluation ? REVIEWER_EVALUATION_LABELS[evaluation] : "선택 전"}</dd></div>
        {!pilotPhotoAfterSubmission && <div><dt>Golden Pick</dt><dd>{golden ? "검수 요청함" : "요청하지 않음"}</dd></div>}
        {!pilotPhotoAfterSubmission && golden && <div><dt>Golden Pick 이유</dt><dd>{goldenReason.trim() || "이유를 입력해 주세요."}</dd></div>}
        <div><dt>카테고리</dt><dd>{selectedCategory ? `${selectedCategory.emoji} ${selectedCategory.name}` : "선택 전"}</dd></div>
        <div><dt>맛 배지</dt><dd>{badges.length ? badges.join(" · ") : "선택 안 함"}</dd></div>
        <div><dt>사진</dt><dd>{pilotPhotoAfterSubmission ? "검수 요청 뒤 첨부 가능 여부 확인" : `제출 ${photoCount}장${photoCount ? " · 관리자 승인 후 공개" : ""}`}</dd></div>
      </dl>
      <VisitEvidenceFields key={draftVersion} />
      <p className="reviewer-privacy-note">{pilotPhotoAfterSubmission
        ? "평가와 배지는 관리자 승인 뒤에 공개돼요."
        : "제출만으로 평가·배지·사진·Golden Pick이 공개되거나 추천에 반영되지 않아요. 관리자 검수 결과를 확인해 주세요."}</p>
    </section>
  );
}
