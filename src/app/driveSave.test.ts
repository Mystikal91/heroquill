// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./driveConfig", () => ({ GOOGLE_CLIENT_ID: "test" }));
import { driveState, saveToDrive } from "./drive";

/** The one file in the Drive: its date, and its text. */
let file: { id: string; modifiedTime: string; text: string } | undefined;
let clock = 0;

const save = (text: string, answer = true) => {
  const replace = vi.fn(async (_written: Date) => answer);
  return saveToDrive(text, replace).then((saved) => ({ saved, asked: replace.mock.calls.length }));
};

describe("saving all the data in the Drive", () => {
  beforeEach(() => {
    localStorage.clear();
    file = undefined;
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: ({ callback }) => ({
            requestAccessToken: () => callback({ access_token: "t" }),
          }),
        },
      },
    };
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
      if (init.method)
        file = {
          id: "f1",
          modifiedTime: new Date(++clock * 1000).toISOString(),
          text: String(init.body),
        };
      return new Response(JSON.stringify(init.method ? file : { files: file ? [file] : [] }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("does not ask for the file this device wrote last", async () => {
    expect(await save("a")).toEqual({ saved: true, asked: 0 });
    expect(await save("b")).toEqual({ saved: true, asked: 0 });
    expect(file?.text).toBe("b");
  });

  it("asks before it replaces one that another device wrote", async () => {
    await save("a");
    file = { id: "f1", modifiedTime: new Date(1e9).toISOString(), text: "other" };
    expect(await save("b", false)).toEqual({ saved: false, asked: 1 });
    expect(file?.text).toBe("other");
    expect(driveState.value).toBe("idle");
    expect(await save("b", true)).toEqual({ saved: true, asked: 1 });
    expect(file?.text).toBe("b");
    expect(await save("c")).toEqual({ saved: true, asked: 0 });
  });

  it("asks on a device that never wrote the one that is there", async () => {
    file = { id: "f1", modifiedTime: new Date(1e9).toISOString(), text: "other" };
    expect(await save("b", false)).toEqual({ saved: false, asked: 1 });
  });
});
