import { describe, expect, test } from "bun:test";
import { localAddressSpace, localBlockedMessage } from "./localEndpoint";

describe("localAddressSpace", () => {
  test("classifies loopback endpoints", () => {
    expect(localAddressSpace("http://127.0.0.1:1234/v1")).toBe("loopback");
    expect(localAddressSpace("http://localhost:11434/v1")).toBe("loopback");
    expect(localAddressSpace("http://[::1]:1234/v1")).toBe("loopback");
  });

  test("classifies private network endpoints", () => {
    expect(localAddressSpace("http://192.168.1.50:1234/v1")).toBe("local");
    expect(localAddressSpace("http://10.0.0.5:1234/v1")).toBe("local");
    expect(localAddressSpace("http://172.16.0.9:1234/v1")).toBe("local");
    expect(localAddressSpace("http://ollama.local:11434/v1")).toBe("local");
  });

  test("returns null for public endpoints", () => {
    expect(localAddressSpace("https://api.openai.com/v1")).toBeNull();
    expect(localAddressSpace("https://ollama.com/v1")).toBeNull();
    expect(localAddressSpace("not a url")).toBeNull();
  });

  test("blocked messages name the endpoint and recovery", () => {
    const msg = localBlockedMessage("http://127.0.0.1:1234/v1", "loopback");
    expect(msg).toContain("http://127.0.0.1:1234/v1");
    expect(msg).toContain("Loopback");
    expect(msg).toContain("--cors");
  });
});
