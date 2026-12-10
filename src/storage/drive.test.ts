import { describe, expect, it } from "vitest";
import {
  DRIVE_FILE_NAME,
  DriveError,
  characterDriveName,
  characterEnding,
  driveFileKind,
  findTransferFile,
  listDriveFiles,
  loadTransferFile,
  saveDriveFile,
  saveTransferFile,
} from "./drive";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** A Drive that holds at most one file, answering as the real one does. */
function fakeDrive(initial?: { id: string; text: string }) {
  let file = initial && { ...initial, modifiedTime: "2026-10-25T10:00:00Z" };
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    calls.push({
      url,
      method: init.method ?? "GET",
      headers,
      body: init.body as string | undefined,
    });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    if (headers.Authorization !== "Bearer good") return new Response("no", { status: 401 });
    if (url.includes("uploadType=multipart")) {
      const text = (init.body as string).split("\r\n").slice(-3)[0] ?? "";
      file = { id: "new1", text, modifiedTime: "2026-10-25T11:00:00Z" };
      return json({ id: file.id, modifiedTime: file.modifiedTime });
    }
    if (url.includes("uploadType=media") && file) {
      file = { ...file, text: init.body as string, modifiedTime: "2026-10-25T12:00:00Z" };
      return json({ id: file.id, modifiedTime: file.modifiedTime });
    }
    if (url.includes("alt=media") && file) return new Response(file.text, { status: 200 });
    if (url.includes("?q=") || url.includes("?")) return json({ files: file ? [file] : [] });
    return new Response("?", { status: 404 });
  }) as typeof fetch;
  return { fetcher, calls };
}

describe("the transfer file in Google Drive", () => {
  it("is made the first time and written over after that", async () => {
    const drive = fakeDrive();
    expect(await findTransferFile("good", drive.fetcher)).toBeUndefined();
    const made = await saveTransferFile("good", '{"a":1}', drive.fetcher);
    expect(made.id).toBe("new1");
    const create = drive.calls.find((c) => c.url.includes("multipart"));
    expect(create?.method).toBe("POST");
    expect(create?.body).toContain(DRIVE_FILE_NAME);
    // The second time the same file is updated, not a second one made.
    const again = await saveTransferFile("good", '{"a":2}', drive.fetcher);
    expect(again.id).toBe("new1");
    const update = drive.calls.filter((c) => c.method === "PATCH");
    expect(update).toHaveLength(1);
    expect(update[0]?.url).toContain("/new1?uploadType=media");
    expect(update[0]?.body).toBe('{"a":2}');
    expect((await loadTransferFile("good", drive.fetcher))?.text).toBe('{"a":2}');
  });

  it("looks only for the file of the app, with the token it was given", async () => {
    const drive = fakeDrive({ id: "f1", text: "x" });
    await findTransferFile("good", drive.fetcher);
    const url = decodeURIComponent(drive.calls[0]?.url ?? "");
    expect(url).toContain(`name='${DRIVE_FILE_NAME}'`);
    expect(drive.calls[0]?.headers.Authorization).toBe("Bearer good");
  });

  it("says there is nothing when no file was saved, and fails clearly when refused", async () => {
    const empty = fakeDrive();
    expect(await loadTransferFile("good", empty.fetcher)).toBeUndefined();
    await expect(loadTransferFile("bad", empty.fetcher)).rejects.toBeInstanceOf(DriveError);
    await expect(loadTransferFile("bad", empty.fetcher)).rejects.toMatchObject({ status: 401 });
  });
});

describe("single characters and the list of files in Google Drive", () => {
  it("names a character's file after it, apart from the whole-account file", () => {
    const name = characterDriveName("Elowen Nightbloom!", "1234abcd-ffff");
    expect(name).toBe("dnd-character-maker-elowen-nightbloom-1234abcd.dndchar.json");
    expect(driveFileKind(name)).toBe("character");
    expect(driveFileKind(DRIVE_FILE_NAME)).toBe("account");
    expect(driveFileKind("holiday.pdf")).toBeUndefined();
    // An unnamed character still gets a usable name.
    expect(characterDriveName("", "zzzz1111")).toBe(
      "dnd-character-maker-character-zzzz1111.dndchar.json",
    );
  });

  it("saves a character under its own name and refuses names that could alter the search", async () => {
    const drive = fakeDrive();
    await saveDriveFile("good", "dnd-character-maker-a-12345678.dndchar.json", "{}", drive.fetcher);
    expect(drive.calls.find((c) => c.url.includes("multipart"))?.body).toContain(
      "dnd-character-maker-a-12345678.dndchar.json",
    );
    await expect(saveDriveFile("good", "x' or name!='", "{}", drive.fetcher)).rejects.toThrow();
  });

  it("writes over the file of a character that was renamed, and renames it", async () => {
    const id = "1234abcd-ffff";
    const files = [
      { id: "x", name: characterDriveName("Aria", "99999999"), modifiedTime: "x" },
      { id: "f1", name: characterDriveName("Elowen", id), modifiedTime: "x" },
    ];
    const calls: { method: string; url: string; body: unknown }[] = [];
    const fetcher = (async (url: string, init: RequestInit = {}) => {
      calls.push({ method: init.method ?? "GET", url, body: init.body });
      const q = new URL(url).searchParams.get("q") ?? "";
      const wanted = /name='([^']+)'/.exec(q)?.[1];
      const found = files.filter((f) => !wanted || f.name === wanted);
      return new Response(
        JSON.stringify(init.method ? { id: "f1", modifiedTime: "y" } : { files: found }),
      );
    }) as unknown as typeof fetch;
    const name = characterDriveName("Elowen the Bold", id);
    await saveDriveFile("good", name, "{}", fetcher, characterEnding(id));
    const written = calls.filter((c) => c.method !== "GET");
    expect(written.map((c) => c.method)).toEqual(["PATCH", "PATCH"]);
    expect(written.every((c) => c.url.includes("/f1?"))).toBe(true);
    expect(written[0]?.body).toBe(JSON.stringify({ name }));
    expect(written[1]?.body).toBe("{}");
    // One that keeps its name is only written over.
    calls.length = 0;
    await saveDriveFile(
      "good",
      characterDriveName("Elowen", id),
      "{}",
      fetcher,
      characterEnding(id),
    );
    expect(calls.map((c) => c.method)).toEqual(["GET", "PATCH"]);
  });

  it("lists only the files that this app can import", async () => {
    const files = [
      { id: "1", name: DRIVE_FILE_NAME, modifiedTime: "2026-10-25T10:00:00Z" },
      { id: "2", name: "dnd-character-maker-a-12345678.dndchar.json", modifiedTime: "x" },
      { id: "3", name: "unrelated.txt", modifiedTime: "x" },
    ];
    const fetcher = (async () =>
      new Response(JSON.stringify({ files }), { status: 200 })) as unknown as typeof fetch;
    const listed = await listDriveFiles("good", fetcher);
    expect(listed.map((f) => f.id)).toEqual(["1", "2"]);
  });
});
