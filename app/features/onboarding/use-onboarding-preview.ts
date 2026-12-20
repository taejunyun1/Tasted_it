import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";

import type { loader as recommendationLoader } from "../../routes/place-recommendations-resource";
import {
  defaultOnboardingLocation,
  readOnboardingLocation,
  type OnboardingLocation,
} from "./location.client";
import type { OnboardingStep } from "./onboarding";
import { onboardingRecommendationPath } from "./onboarding-navigation";

export function useOnboardingPreview(step: OnboardingStep) {
  const recommendationFetcher = useFetcher<typeof recommendationLoader>();
  const previewLocation = useRef<OnboardingLocation | null>(null);

  const loadPreviewRecommendations = () => {
    const location = readOnboardingLocation() ?? defaultOnboardingLocation();
    previewLocation.current = location;
    recommendationFetcher.load(onboardingRecommendationPath(location));
  };

  useEffect(() => {
    if (step === "PREVIEW") loadPreviewRecommendations();
  }, [step]);

  const previewPlaces = recommendationFetcher.data?.ok
    ? recommendationFetcher.data.recommendations.personal.slice(0, 8)
    : [];
  const previewError = recommendationFetcher.data && !recommendationFetcher.data.ok
    ? recommendationFetcher.data.message
    : null;

  return { recommendationFetcher, previewLocation, loadPreviewRecommendations, previewPlaces, previewError };
}
