import { describe, expect, test } from "bun:test";
import { buildCommitSha, shortCommitSha } from "./buildInfo";

describe("shortCommitSha", () => {
  test("truncates a full sha to seven characters", () => {
    expect(shortCommitSha("0c543d1abcdef1234567890abcdef1234567890ab")).toBe("0c543d1");
  });

  test("trims input and falls back to dev when empty", () => {
    expect(shortCommitSha("  abc1234  ")).toBe("abc1234");
    expect(shortCommitSha("")).toBe("dev");
    expect(shortCommitSha(undefined)).toBe("dev");
  });
});

describe("buildCommitSha", () => {
  test("falls back to dev when no build sha is injected", () => {
    expect(buildCommitSha).toBe("dev");
  });
});
