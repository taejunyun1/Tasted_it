import { describe, expect, it } from "vitest";
import { canonicalHostRedirect } from "../../app/features/http/canonical-host";

describe("canonicalHostRedirect", () => {
  it("redirects www to the apex preserving path and query", () => {
    const response = canonicalHostRedirect(new Request("https://www.retaste.dev/places?page=2"));
    expect(response?.status).toBe(301);
    expect(response?.headers.get("location")).toBe("https://retaste.dev/places?page=2");
  });

  it("redirects the bare www root", () => {
    const response = canonicalHostRedirect(new Request("https://www.retaste.dev/"));
    expect(response?.headers.get("location")).toBe("https://retaste.dev/");
  });

  it("passes through the apex and unrelated hosts", () => {
    expect(canonicalHostRedirect(new Request("https://retaste.dev/"))).toBeNull();
    expect(canonicalHostRedirect(new Request("https://retaste-beta.retaste-beta.workers.dev/"))).toBeNull();
    expect(canonicalHostRedirect(new Request("http://localhost:5173/"))).toBeNull();
  });
});
