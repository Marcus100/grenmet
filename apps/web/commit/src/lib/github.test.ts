import { describe, expect, it } from "vitest";
import { GITHUB_REPOSITORY, pullRequestUrl, releaseUrl } from "./github";

describe("github links", () => {
  it("builds pull request and release links from the one repository constant", () => {
    expect(pullRequestUrl(1234)).toBe(
      `https://github.com/${GITHUB_REPOSITORY}/pull/1234`
    );
    expect(releaseUrl("1.22.0")).toBe(
      `https://github.com/${GITHUB_REPOSITORY}/releases/tag/v1.22.0`
    );
  });
});
