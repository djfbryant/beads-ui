import { describe, expect, it } from "vitest";
import { LOCAL_ISSUES_REFRESH_MS, SERVER_ISSUES_FALLBACK_REFRESH_MS } from "./refreshPolicy";

describe("issues refresh policy", () => {
  it("keeps local folder changes visible within about one second", () => {
    expect(LOCAL_ISSUES_REFRESH_MS).toBeLessThanOrEqual(1000);
  });

  it("does not rely only on SSE for server folder changes", () => {
    expect(SERVER_ISSUES_FALLBACK_REFRESH_MS).toBeLessThanOrEqual(1000);
  });
});

