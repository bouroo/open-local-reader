const PRIVATE_V4 = [
  [10, 0, 0, 0, 255, 0, 0, 0],
  [172, 16, 0, 0, 255, 240, 0, 0],
  [192, 168, 0, 0, 255, 255, 0, 0],
  [169, 254, 0, 0, 255, 255, 0, 0],
];

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  for (const [a, b, c, d, ma, mb, mc, md] of PRIVATE_V4) {
    if (
      (parts[0] & ma) === a &&
      (parts[1] & mb) === b &&
      (parts[2] & mc) === c &&
      (parts[3] & md) === d
    ) {
      return true;
    }
  }
  return false;
}

export type LocalAddressSpace = "loopback" | "local";

// Returns the browser address space a URL targets when it is a local endpoint
// (loopback or private network), or null for public origins.
export function localAddressSpace(endpoint: string): LocalAddressSpace | null {
  let host: string;
  try {
    host = new URL(endpoint).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return null;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host)) {
    return "loopback";
  }
  if (host.endsWith(".local") || isPrivateIpv4(host) || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
    return "local";
  }
  return null;
}

export function localBlockedMessage(endpoint: string, space: LocalAddressSpace): string {
  if (space === "loopback") {
    return `Local endpoint ${endpoint} was blocked by the browser. Allow "Local network"/"Loopback network" access for this site (site settings → permissions) when prompted, and enable CORS on the local server (LM Studio: lms server start --cors; Ollama: OLLAMA_ORIGINS=*).`;
  }
  return `Private-network endpoint ${endpoint} was blocked by the browser. Allow "Local network" access for this site when prompted, and enable CORS on the server (Ollama: OLLAMA_ORIGINS=*).`;
}
