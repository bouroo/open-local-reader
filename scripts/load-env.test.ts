import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LLM_DEFAULTS, PROXY_DEFAULTS } from "../functions/api/config";
import { loadEnvFiles, parseEnvFile } from "./load-env";

const repoRoot = join(import.meta.dir, "..");

describe("parseEnvFile", () => {
  test("reads assignments and skips comments", () => {
    const parsed = parseEnvFile(
      ["# a comment", "", "FOO=bar", "  # indented comment", "BAZ=qux"].join("\n"),
    );
    expect(parsed).toEqual({ FOO: "bar", BAZ: "qux" });
  });

  test("supports export prefix and quoted values", () => {
    const parsed = parseEnvFile('export TOKEN="a b c"\nPATH_VALUE=\'x\'\nEMPTY=');
    expect(parsed).toEqual({ TOKEN: "a b c", PATH_VALUE: "x", EMPTY: "" });
  });

  test("keeps the first equals sign in the value", () => {
    expect(parseEnvFile("URL=https://example.test/?a=b")).toEqual({
      URL: "https://example.test/?a=b",
    });
  });

  test("ignores lines without an assignment", () => {
    expect(parseEnvFile("not an assignment\n=novalue")).toEqual({});
  });
});

describe("loadEnvFiles", () => {
  const dir = mkdtempSync(join(tmpdir(), "olt-env-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("applies later files over earlier ones", () => {
    writeFileSync(join(dir, "base.env"), "SHARED=base\nONLY_BASE=base\n");
    writeFileSync(join(dir, "over.env"), "SHARED=over\n");
    const merged = loadEnvFiles(["base.env", "over.env"], dir);
    expect(merged).toEqual({ SHARED: "over", ONLY_BASE: "base" });
  });

  test("never overrides a value already present in the environment", () => {
    writeFileSync(join(dir, "existing.env"), "EXISTING=file\n");
    process.env.EXISTING = "shell";
    try {
      loadEnvFiles(["existing.env"], dir);
      expect(process.env.EXISTING).toBe("shell");
    } finally {
      delete process.env.EXISTING;
    }
  });

  test("missing files are ignored", () => {
    expect(loadEnvFiles(["does-not-exist.env"], dir)).toEqual({});
  });

  test("example.env ships the values the Pages Functions default to", () => {
    const merged = loadEnvFiles(["example.env"], repoRoot);
    expect(merged.PROXY_TIMEOUT_MS).toBe(String(PROXY_DEFAULTS.timeoutMs));
    expect(merged.PROXY_MAX_BYTES).toBe(String(PROXY_DEFAULTS.maxBytes));
    expect(merged.PROXY_MAX_REDIRECTS).toBe(String(PROXY_DEFAULTS.maxRedirects));
    expect(merged.LLM_TIMEOUT_MS).toBe(String(LLM_DEFAULTS.timeoutMs));
    expect(merged.LLM_MAX_REQUEST_BYTES).toBe(String(LLM_DEFAULTS.maxRequestBytes));
    expect(merged.LLM_MAX_REDIRECTS).toBe(String(LLM_DEFAULTS.maxRedirects));
  });

  test("bun test loads the env configuration", () => {
    expect(process.env.PROXY_TIMEOUT_MS).toBeDefined();
    expect(process.env.LLM_TIMEOUT_MS).toBeDefined();
  });
});
