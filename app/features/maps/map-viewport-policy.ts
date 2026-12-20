/** Bounds delivery policy: pending viewport-intent users get their bounds
 * committed only after an explicit intent, committed users immediately. */
export function mapBoundsDeliveryTarget(input: {
  deferBounds: boolean;
  viewportDirty: boolean;
}): "ignore" | "pending" | "committed" {
  if (!input.deferBounds) return "committed";
  return input.viewportDirty ? "pending" : "ignore";
}

const MAP_PAN_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** Arrow-key pans count as viewport intent only when they come from the map
 * canvas itself, not from a control inside it, and are unmodified. */
export function isMapKeyboardPan(event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing">, input: { insideMap: boolean; fromControl: boolean }) {
  return input.insideMap && !input.fromControl && MAP_PAN_KEYS.has(event.key)
    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing;
}
