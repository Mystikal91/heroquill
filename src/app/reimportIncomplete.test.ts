// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadContent } from "../content/browser";
import { createCharacter } from "../engine/character";
import { confirmRequest } from "./confirm";
import { character, content } from "./store";
import { importAuroraUrl, packError, reimportPack, userPacks } from "./userPacks";

const BASE = "https://x.test/";

const feat = (name: string, aid: string, source: string) =>
  `<element name="${name}" type="Feat" source="${source}" id="${aid}"><description><p>Told by ${source}.</p></description></element>`;

const elements = (...list: string[]) =>
  `<?xml version="1.0" encoding="utf-8" ?><elements>${list.join("")}</elements>`;

const FILES: Record<string, string> = {
  "all.index": `<?xml version="1.0" encoding="utf-8" ?><index><info><name>Books</name></info><files><file url="old.xml" /><file url="new.xml" /></files></index>`,
  "old.xml": elements(feat("Moonlit Step", "ID_TEST_OLD_FEAT_MOONLIT_STEP", "Old Book")),
  "new.xml": elements(
    feat("Moonlit Step", "ID_TEST_NEW_FEAT_MOONLIT_STEP", "New Book"),
    feat("Sunlit Step", "ID_TEST_NEW_FEAT_SUNLIT_STEP", "New Book"),
  ),
};

/** A site that has the files, but answers with this status for some of them. */
function serve(broken: Record<string, number> = {}) {
  const fetched = vi.fn(async (url: string | URL | Request) => {
    const name = String(url).replace(BASE, "");
    const status = broken[name] ?? (FILES[name] ? 200 : 404);
    return new Response(status === 200 ? FILES[name] : "", { status });
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

const pack = () => {
  const [record] = userPacks.value;
  if (!record) throw new Error("no pack");
  return record;
};

describe("making a pack again when some files do not arrive", () => {
  beforeAll(async () => {
    content.value = await loadContent(["en"]);
    serve();
    await importAuroraUrl(`${BASE}all.index`);
    expect(Object.keys(pack().aids ?? {})).toHaveLength(3);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("leaves the pack and the characters as they were", async () => {
    const before = pack();
    const c = createCharacter("srd51");
    const used = before.aids?.ID_TEST_OLD_FEAT_MOONLIT_STEP ?? "";
    c.feats = [used];
    character.value = c;

    serve({ "old.xml": 503 });
    const stop = confirmRequest.subscribe((r) => r && queueMicrotask(() => r.answer(false)));
    await reimportPack(before);
    stop();
    expect(packError.value).toBe("incomplete");
    expect(pack()).toBe(before);
    expect(character.value.feats).toEqual([used]);

    serve();
    await reimportPack(pack());
    expect(packError.value).toBeUndefined();
    expect(character.value.feats).toEqual([used]);
  });

  it("goes on when the person says so", async () => {
    serve({ "old.xml": 503 });
    const stop = confirmRequest.subscribe((r) => r && queueMicrotask(() => r.answer(true)));
    await reimportPack(pack());
    stop();
    expect(packError.value).toBeUndefined();
    expect(pack().aids?.ID_TEST_OLD_FEAT_MOONLIT_STEP).toBeUndefined();
    serve();
    await reimportPack(pack());
    expect(pack().aids?.ID_TEST_OLD_FEAT_MOONLIT_STEP).toBeDefined();
  });

  it("asks again for a file that did not arrive the first time", async () => {
    const broken: Record<string, number> = { "old.xml": 503 };
    const fetched = serve(broken);
    fetched.mockImplementationOnce(async () => new Response(FILES["all.index"], { status: 200 }));
    setTimeout(() => {
      broken["old.xml"] = 200;
    }, 200);
    await reimportPack(pack());
    expect(packError.value).toBeUndefined();
    expect(pack().aids?.ID_TEST_OLD_FEAT_MOONLIT_STEP).toBeDefined();
  });

  it("goes on without a file the site no longer has", async () => {
    serve({ "old.xml": 404 });
    await reimportPack(pack());
    expect(packError.value).toBeUndefined();
    expect(pack().aids?.ID_TEST_OLD_FEAT_MOONLIT_STEP).toBeUndefined();
  });
});
