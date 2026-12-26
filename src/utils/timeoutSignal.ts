export interface TimeoutScope {
  signal: AbortSignal;
  didTimeout: () => boolean;
  dispose: () => void;
}

// Combines an optional caller AbortSignal with a hard timeout without relying on
// AbortSignal.any / AbortSignal.timeout (unavailable in ES2022 targets).
export function createTimeoutScope(timeoutMs: number, parent?: AbortSignal | null): TimeoutScope {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      parent.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}
