import { describe, expect, it, vi, beforeEach } from "vitest";

const revalidateTag = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag: (...args: unknown[]) => revalidateTag(...args) }));

// Import erst nach dem Mock
const { createRevalidateHandler } = await import("./revalidate");

/**
 * Zweites Argument von revalidateTag: Next 16 verlangt ein Profil (der
 * Ein-Argument-Aufruf ist dort deprecated); `{ expire: 0 }` = sofort
 * verwerfen, wie das alte Verhalten. Next 14/15 ignorieren das Argument.
 */
const IMMEDIATE = { expire: 0 };

beforeEach(() => revalidateTag.mockClear());

function post(body: unknown, opts: { secret?: string; header?: string } = {}) {
  const url = opts.secret ? `http://x/api?secret=${opts.secret}` : "http://x/api";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.header) headers["x-editkraft-secret"] = opts.header;
  return new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
}

describe("createRevalidateHandler", () => {
  it("500 wenn kein Secret konfiguriert", async () => {
    const handler = createRevalidateHandler({});
    const res = await handler(post({ record: { slug: "a" } }, { header: "x" }));
    expect(res.status).toBe(500);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("401 bei falschem/fehlendem Secret", async () => {
    const handler = createRevalidateHandler({ secret: "geheim" });
    expect((await handler(post({}, { header: "falsch" }))).status).toBe(401);
    expect((await handler(post({}))).status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("revalidiert den Seiten-Tag bei korrektem Secret (Header)", async () => {
    const handler = createRevalidateHandler({ secret: "geheim" });
    const res = await handler(post({ record: { slug: "start" } }, { header: "geheim" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: true, slugs: ["start"] });
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:start", IMMEDIATE);
  });

  it("akzeptiert das Secret auch als Query-Parameter", async () => {
    const handler = createRevalidateHandler({ secret: "geheim" });
    const res = await handler(post({ record: { slug: "x" } }, { secret: "geheim" }));
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:x", IMMEDIATE);
  });

  it("dedupliziert record/old_record slugs", async () => {
    const handler = createRevalidateHandler({ secret: "s" });
    await handler(post({ record: { slug: "a" }, old_record: { slug: "b" } }, { header: "s" }));
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:a", IMMEDIATE);
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:b", IMMEDIATE);
    // je Slug: Seiten-Tag + Collection-Tag des ersten Segments
    expect(revalidateTag).toHaveBeenCalledTimes(4);
  });

  it("custom resolveSlugs wird genutzt", async () => {
    const handler = createRevalidateHandler({
      secret: "s",
      resolveSlugs: () => ["custom"],
    });
    await handler(post({}, { header: "s" }));
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:custom", IMMEDIATE);
  });
});

describe("Globals-Revalidate", () => {
  it("Payload { globals: true } invalidiert den Globals-Tag", async () => {
    const handler = createRevalidateHandler({ secret: "s3cret" });
    const res = await handler(post({ globals: true }, { header: "s3cret" }));
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:globals", IMMEDIATE);
  });

  it("Slugs und Globals zusammen: beide Tags werden invalidiert", async () => {
    const handler = createRevalidateHandler({ secret: "s3cret" });
    await handler(post({ record: { slug: "start" }, globals: true }, { header: "s3cret" }));
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:start", IMMEDIATE);
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:globals", IMMEDIATE);
  });

  it("ohne globals-Flag wird der Globals-Tag NICHT invalidiert", async () => {
    const handler = createRevalidateHandler({ secret: "s3cret" });
    await handler(post({ record: { slug: "start" } }, { header: "s3cret" }));
    expect(revalidateTag).not.toHaveBeenCalledWith("editkraft:globals", IMMEDIATE);
  });
});

describe("Collections-Revalidate", () => {
  it("Item-Publish (Slug `<collection>/<item>`) invalidiert Seiten- UND Collection-Tag", async () => {
    const handler = createRevalidateHandler({ secret: "s" });
    const res = await handler(post({ record: { slug: "blog/hello-world" } }, { header: "s" }));
    // Antwortform bleibt unverändert (abwärtskompatibel).
    expect(await res.json()).toEqual({ revalidated: true, slugs: ["blog/hello-world"] });
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:page:blog/hello-world", IMMEDIATE);
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:collection:blog", IMMEDIATE);
  });

  it("Listen-Revalidate (Slug = Collection-Slug) invalidiert den Collection-Tag genau einmal", async () => {
    const handler = createRevalidateHandler({ secret: "s" });
    await handler(
      post({ record: { slug: "blog" }, old_record: { slug: "blog/alt" } }, { header: "s" }),
    );
    const collectionCalls = revalidateTag.mock.calls.filter(
      (c) => c[0] === "editkraft:collection:blog",
    );
    expect(collectionCalls).toHaveLength(1);
  });

  it("führende Slashes im Slug verfälschen den Collection-Tag nicht", async () => {
    const handler = createRevalidateHandler({ secret: "s" });
    await handler(post({ record: { slug: "/blog/x" } }, { header: "s" }));
    expect(revalidateTag).toHaveBeenCalledWith("editkraft:collection:blog", IMMEDIATE);
  });
});

describe("revalidateTag-Signatur (Next 14/15/16)", () => {
  it("ruft revalidateTag immer mit Profil-Argument auf (kein deprecated Ein-Argument-Aufruf)", async () => {
    const handler = createRevalidateHandler({ secret: "s" });
    await handler(post({ record: { slug: "start" }, globals: true }, { header: "s" }));
    expect(revalidateTag.mock.calls.length).toBeGreaterThan(0);
    for (const call of revalidateTag.mock.calls) {
      expect(call).toHaveLength(2);
      expect(call[1]).toEqual(IMMEDIATE);
    }
  });
});
