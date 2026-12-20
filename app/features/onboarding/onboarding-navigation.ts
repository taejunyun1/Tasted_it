import {
  minimizeOnboardingBbox,
  type OnboardingLocation,
} from "./location.client";
import type { OnboardingStep } from "./onboarding";

export const STEPS: OnboardingStep[] = ["LOCATION", "FOOD", "STYLE", "PREVIEW"];
export type OnboardingNavigationDirection = "FORWARD" | "BACK";

export function nextOnboardingStep(step: OnboardingStep): OnboardingStep {
  const index = STEPS.indexOf(step);
  return STEPS[Math.min(index + 1, STEPS.length - 1)];
}

export function onboardingNavigation(
  currentStep: OnboardingStep,
  direction: OnboardingNavigationDirection,
) {
  const index = STEPS.indexOf(currentStep);
  const targetIndex = direction === "FORWARD"
    ? Math.min(index + 1, STEPS.length - 1)
    : Math.max(index - 1, 0);
  return { currentStep, targetStep: STEPS[targetIndex], direction };
}

export function onboardingRecommendationPath(location: Pick<OnboardingLocation, "bbox">) {
  const search = new URLSearchParams({ bbox: minimizeOnboardingBbox(location.bbox).join(",") });
  return `/resources/place-recommendations?${search}`;
}

export function onboardingPlacesDestination(
  returnTo: string,
  location: Pick<OnboardingLocation, "bbox">,
) {
  const destination = new URL(returnTo, "https://retaste.invalid");
  destination.searchParams.set("bbox", minimizeOnboardingBbox(location.bbox).join(","));
  return `${destination.pathname}${destination.search}${destination.hash}`;
}
