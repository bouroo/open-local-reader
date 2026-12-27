import { describe, expect, test } from "bun:test";
import { comixChapterId, isComixUrl, patchComixClientScript } from "./comix";

describe("isComixUrl", () => {
  test("recognizes comix.li and its mirrors", () => {
    expect(isComixUrl("https://comix.li/title/80d0m-x/10464694-chapter-1")).toBe(true);
    expect(isComixUrl("https://comix.st/title/abc/1-chapter-2")).toBe(true);
    expect(isComixUrl("https://comix.ws/title/abc/1-chapter-2")).toBe(true);
    expect(isComixUrl("https://comix.to/title/abc/1-chapter-2")).toBe(true);
  });

  test("rejects other hosts", () => {
    expect(isComixUrl("https://example.com/title/abc/1-chapter-2")).toBe(false);
    expect(isComixUrl("not a url")).toBe(false);
  });
});

describe("comixChapterId", () => {
  test("reads the numeric chapter id from the URL", () => {
    expect(
      comixChapterId("https://comix.li/title/80d0m-my-possession/10464694-chapter-1"),
    ).toBe("10464694");
    expect(comixChapterId("https://comix.li/title/80d0m-my-possession/10464694")).toBeNull();
  });
});

describe("patchComixClientScript", () => {
  const source =
    'try{location,Object.defineProperty(vmF7_5c6f15,"location",{"get":function(){return location},"set":function(F0){location=F0},"configurable":!0})}catch(vmCW){}' +
    'try{window,Object.defineProperty(vmF7_5c6f15,"window",{"get":function(){return window},"set":function(F0){window=F0},"configurable":!0})}catch(vmC9){}';

  test("points the sandboxed location and window back at the Comix host", () => {
    const patched = patchComixClientScript(source, "comix.li");
    expect(patched).toContain('hostname:"comix.li"');
    expect(patched).toContain('"get":function(){return __comixLoc}');
    expect(patched).toContain('"get":function(){return __comixWindow(window)}');
    expect(patched).not.toContain('"get":function(){return location}');
  });

  test("fails loudly when the client script shape changes", () => {
    expect(() => patchComixClientScript("var a=1;", "comix.li")).toThrow(
      "client script no longer matches",
    );
  });
});
