import { useEffect, useRef } from "react";

import type { OnboardingStep } from "./onboarding";

export function useOnboardingSelectionPersist(
  step: OnboardingStep,
  initialState: { selectionEpoch: number; selectionRevision: number },
) {
  const formRef = useRef<HTMLFormElement>(null);
  const selectionRevisionInput = useRef<HTMLInputElement>(null);
  const selectionDirty = useRef(false);
  const selectionRevision = useRef(initialState.selectionRevision);
  const selectionEpoch = useRef(initialState.selectionEpoch);
  if (selectionEpoch.current !== initialState.selectionEpoch) {
    selectionEpoch.current = initialState.selectionEpoch;
    selectionRevision.current = initialState.selectionRevision;
  }

  useEffect(() => {
    const persistCurrentSelection = () => {
      if (!selectionDirty.current || !formRef.current) return;
      const form = new FormData(formRef.current);
      form.set("intent", "SAVE_SELECTION");
      form.set("targetStep", step);
      form.set("direction", "FORWARD");
      const nextRevision = selectionRevision.current + 1;
      form.set("selectionRevision", String(nextRevision));
      if (navigator.sendBeacon(window.location.href, form)) {
        selectionRevision.current = nextRevision;
        selectionDirty.current = false;
      }
    };
    const persistWhenHidden = () => {
      if (document.visibilityState === "hidden") persistCurrentSelection();
    };
    window.addEventListener("pagehide", persistCurrentSelection);
    document.addEventListener("visibilitychange", persistWhenHidden);
    return () => {
      window.removeEventListener("pagehide", persistCurrentSelection);
      document.removeEventListener("visibilitychange", persistWhenHidden);
    };
  }, [step]);

  const markDirty = () => {
    selectionDirty.current = true;
  };
  const handleSubmit = () => {
    selectionRevision.current += 1;
    if (selectionRevisionInput.current) {
      selectionRevisionInput.current.value = String(selectionRevision.current);
    }
    selectionDirty.current = false;
  };
  return { formRef, selectionRevisionInput, markDirty, handleSubmit };
}
