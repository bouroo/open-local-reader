export function errorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as { message?: unknown; status?: unknown };
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message.trim();
    }
    if (typeof rec.status === "number" && rec.status > 0) {
      return `HTTP ${rec.status}`;
    }
    return "Unexpected error";
  }
  const text = String(err ?? "").trim();
  return text || "Unexpected error";
}
