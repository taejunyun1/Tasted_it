import { useEffect, useRef, useState } from "react";
import { Form } from "react-router";

import {
  defaultOnboardingLocation,
  readOnboardingLocation,
  requestOnboardingLocation,
} from "../../features/onboarding/location.client";
import { onboardingProgress, toggleOnboardingBadge, type OnboardingStep } from "../../features/onboarding/onboarding";
import { useOnboardingSelectionPersist } from "../../features/onboarding/use-onboarding-selection-persist";
import { useOnboardingPreview } from "../../features/onboarding/use-onboarding-preview";
import type { TasteBadgeDefinition } from "../../features/members/profile-taste-badges";
import { OnboardingBadgeSection } from "./onboarding-badge-section";
import { OnboardingPreviewPanel } from "./onboarding-preview-panel";

type InitialState = {
  step: OnboardingStep;
  selectionEpoch: number;
  selectionRevision: number;
  locationMode: "DEVICE" | "DEFAULT";
  foodBadgeIds: string[];
  styleBadgeIds: string[];
};

type Props = {
  initialState: InitialState;
  foodBadges: TasteBadgeDefinition[];
  styleBadges: TasteBadgeDefinition[];
  returnTo: string;
};

export {
  nextOnboardingStep,
  onboardingNavigation,
  onboardingRecommendationPath,
  onboardingPlacesDestination,
} from "../../features/onboarding/onboarding-navigation";
export type { OnboardingNavigationDirection } from "../../features/onboarding/onboarding-navigation";
import {
  STEPS,
  onboardingNavigation,
  onboardingPlacesDestination,
} from "../../features/onboarding/onboarding-navigation";

export function TasteOnboarding({ initialState, foodBadges, styleBadges, returnTo }: Props) {
  const [locationMode, setLocationMode] = useState(initialState.locationMode);
  const [foodBadgeIds, setFoodBadgeIds] = useState(initialState.foodBadgeIds);
  const [styleBadgeIds, setStyleBadgeIds] = useState(initialState.styleBadgeIds);
  const [limitMessage, setLimitMessage] = useState("");
  const returnToInput = useRef<HTMLInputElement>(null);
  const targetStepInput = useRef<HTMLInputElement>(null);
  const directionInput = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const announcedStep = useRef(initialState.step);
  const step = initialState.step;
  const progress = onboardingProgress(step);
  const stepIndex = STEPS.indexOf(step);

  const persist = useOnboardingSelectionPersist(step, initialState);
  const {
    recommendationFetcher, previewLocation, loadPreviewRecommendations, previewPlaces, previewError,
  } = useOnboardingPreview(step);

  useEffect(() => {
    if (announcedStep.current !== step) headingRef.current?.focus();
    announcedStep.current = step;
  }, [step]);


  const toggleFood = (badgeId: string) => {
    const result = toggleOnboardingBadge({ selected: foodBadgeIds, badgeId, maximum: 5 });
    setFoodBadgeIds(result.selected);
    if (result.selected !== foodBadgeIds) persist.markDirty();
  };
  const toggleStyle = (badgeId: string) => {
    const result = toggleOnboardingBadge({ selected: styleBadgeIds, badgeId, maximum: 3 });
    setStyleBadgeIds(result.selected);
    setLimitMessage(result.limitReached ? "최대 3개까지 선택할 수 있어요." : "");
    if (result.selected !== styleBadgeIds) persist.markDirty();
  };
  const useDeviceLocation = async () => {
    const location = await requestOnboardingLocation();
    setLocationMode(location.mode);
    if (location.mode !== locationMode) persist.markDirty();
  };
  const forwardNavigation = onboardingNavigation(step, "FORWARD");
  const preparePreviousStep = () => {
    const previousNavigation = onboardingNavigation(step, "BACK");
    if (targetStepInput.current) targetStepInput.current.value = previousNavigation.targetStep;
    if (directionInput.current) directionInput.current.value = previousNavigation.direction;
  };
  const prepareRecommendationRequest = () => {
    if (!returnToInput.current) return;
    const location = previewLocation.current
      ?? readOnboardingLocation()
      ?? defaultOnboardingLocation();
    returnToInput.current.value = onboardingPlacesDestination(returnTo, location);
  };
  return <main id="main" className="taste-onboarding">
    <section className="taste-onboarding__card" aria-labelledby="taste-onboarding-title">
      <header className="taste-onboarding__header">
        <p className="eyebrow">TASTE SETUP · {progress}/4</p>
        <div
          className="taste-onboarding__progress"
          role="progressbar"
          aria-label="취향 설정 진행"
          aria-valuemin={1}
          aria-valuemax={4}
          aria-valuenow={progress}
          aria-valuetext={`${progress}/4 진행`}
        >
          <span style={{ width: `${progress * 25}%` }} />
        </div>
        <h1 ref={headingRef} id="taste-onboarding-title" tabIndex={-1}>
          {step === "LOCATION" && "지금 가까운 한 끼부터 볼까요?"}
          {step === "FOOD" && "자주 생각나는 메뉴를 골라주세요."}
          {step === "STYLE" && "좋아하는 맛과 식당 분위기는요?"}
          {step === "PREVIEW" && "이 취향으로 추천을 시작할게요."}
        </h1>
      </header>

      <Form
        ref={persist.formRef}
        method="post"
        className="taste-onboarding__form"
        onSubmit={persist.handleSubmit}
      >
        <input type="hidden" name="currentStep" value={forwardNavigation.currentStep} />
        <input ref={targetStepInput} type="hidden" name="targetStep" value={forwardNavigation.targetStep} />
        <input ref={directionInput} type="hidden" name="direction" value={forwardNavigation.direction} />
        <input type="hidden" name="selectionEpoch" value={initialState.selectionEpoch} />
        <input ref={persist.selectionRevisionInput} type="hidden" name="selectionRevision" defaultValue={initialState.selectionRevision} />
        <input type="hidden" name="locationMode" value={locationMode} />
        <input ref={returnToInput} type="hidden" name="returnTo" defaultValue={returnTo} />
        {foodBadgeIds.map((id) => <input key={id} type="hidden" name="foodBadgeId" value={id} />)}
        {styleBadgeIds.map((id) => <input key={id} type="hidden" name="styleBadgeId" value={id} />)}

        {step === "LOCATION" && <div className="taste-onboarding__location">
          <p>위치는 이 브라우저에서만 사용하고 서버에는 저장하지 않아요.</p>
          <button type="button" className="taste-onboarding__location-button" onClick={useDeviceLocation}>
            {locationMode === "DEVICE" ? "현재 위치를 사용 중이에요" : "현재 위치 사용하기"}
          </button>
          <p className="taste-onboarding__selection">{locationMode === "DEVICE" ? "내 주변" : "광주 중심"}에서 추천</p>
        </div>}

        {step === "FOOD" && <OnboardingBadgeSection
          selectedCount={foodBadgeIds.length}
          maximum={5}
          badges={foodBadges}
          selected={foodBadgeIds}
          onToggle={toggleFood}
        />}

        {step === "STYLE" && <OnboardingBadgeSection
          selectedCount={styleBadgeIds.length}
          maximum={3}
          badges={styleBadges}
          selected={styleBadgeIds}
          onToggle={toggleStyle}
          limitMessage={limitMessage}
        />}

        {step === "PREVIEW" && <OnboardingPreviewPanel
          foodCount={foodBadgeIds.length}
          styleCount={styleBadgeIds.length}
          locationMode={locationMode}
          loading={recommendationFetcher.state !== "idle"}
          error={previewError}
          places={previewPlaces}
          onRetry={loadPreviewRecommendations}
        />}
        <div className="taste-onboarding__actions">
          {stepIndex > 0 && <button type="submit" name="intent" value="SAVE_STEP" className="taste-onboarding__secondary" onClick={preparePreviousStep}>이전</button>}
          {step !== "PREVIEW"
            ? <button type="submit" name="intent" value="SAVE_STEP" className="taste-onboarding__primary">계속</button>
            : <button type="submit" name="intent" value="COMPLETE" className="taste-onboarding__primary" onClick={prepareRecommendationRequest}>추천 보러가기</button>}
        </div>
        <button type="submit" name="intent" value="SKIP" className="taste-onboarding__skip">나중에 할게요</button>
      </Form>
    </section>
  </main>;
}
