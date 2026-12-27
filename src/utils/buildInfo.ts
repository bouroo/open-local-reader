const SHORT_SHA_LENGTH = 7;

export function shortCommitSha(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  return trimmed ? trimmed.slice(0, SHORT_SHA_LENGTH) : "dev";
}

export const buildCommitSha = shortCommitSha(
  typeof __APP_COMMIT_SHA__ === "string" ? __APP_COMMIT_SHA__ : undefined,
);
