import { collectionTag, globalsTag, pageTag } from "./data";

export interface RevalidateHandlerOptions {
  /** Shared secret; typically process.env.EDITKRAFT_REVALIDATE_SECRET. */
  secret?: string | undefined;
  /**
   * Resolves affected page slugs from the webhook payload.
   * Default: Supabase DB webhook on ek_pages (record/old_record.slug).
   */
  resolveSlugs?: ((payload: unknown) => string[]) | undefined;
}

type WebhookPayload = {
  record?: { slug?: unknown } | null;
  old_record?: { slug?: unknown } | null;
};

function defaultResolveSlugs(payload: unknown): string[] {
  const p = (payload ?? {}) as WebhookPayload;
  const slugs = new Set<string>();
  for (const rec of [p.record, p.old_record]) {
    if (rec && typeof rec.slug === "string" && rec.slug) slugs.add(rec.slug);
  }
  return [...slugs];
}

/**
 * Collection-Slugs, die von den Seiten-Slugs betroffen sein können: das erste
 * Pfadsegment. Das Studio meldet einen Item-Publish als `<collection>/<item>`
 * plus `<collection>` (Listenseite) — beide treffen so den Collection-Tag,
 * ohne dass sich das Webhook-Payload ändern muss. Für gewöhnliche Seiten ist
 * das ein Tag, den niemand benutzt (No-op).
 */
function collectionSlugsOf(slugs: string[]): string[] {
  const out = new Set<string>();
  for (const slug of slugs) {
    const first = slug.split("/").find(Boolean);
    if (first) out.add(first);
  }
  return [...out];
}

/** Length-safe, constant-time-like string comparison (edge-compatible). */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function extractSecret(request: Request): string | null {
  const header = request.headers.get("x-editkraft-secret");
  if (header) return header;
  const url = new URL(request.url);
  return url.searchParams.get("secret");
}

/**
 * Creates a Next route handler (POST) for /api/editkraft/revalidate.
 * Called by a Supabase webhook on publish, secured with a shared secret,
 * and invalidates the ISR tag of the affected page(s) — plus the tag of the
 * collection a slug may belong to (first path segment), so `getCollection` /
 * `getCollectionItem` refresh on statically rendered blog routes too.
 *
 * Responses: 500 (no secret configured), 401 (wrong secret),
 * 200 (revalidated, with the list of slugs).
 */
export function createRevalidateHandler(options: RevalidateHandlerOptions) {
  return async function POST(request: Request): Promise<Response> {
    if (!options.secret) {
      return Response.json(
        { error: "EDITKRAFT_REVALIDATE_SECRET is not configured." },
        { status: 500 },
      );
    }

    const provided = extractSecret(request);
    if (!provided || !safeEqual(provided, options.secret)) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }

    const payload = await request.json().catch(() => null);
    const slugs = (options.resolveSlugs ?? defaultResolveSlugs)(payload);
    // Globals-Publish: das Studio sendet { globals: true } — invalidiert den
    // site-weiten Globals-Tag statt (bzw. zusätzlich zu) einzelnen Seiten.
    const globals = (payload as { globals?: unknown } | null)?.globals === true;
    // Lazy import: next/cache is only pulled at runtime so the static module
    // graph stays clean (e.g. when imported in client-adjacent trees).
    const { revalidateTag } = await import("next/cache");
    // Next 16 verlangt ein zweites Argument (Profil) — der Ein-Argument-Aufruf
    // ist dort deprecated und warnt bei jedem Publish. `{ expire: 0 }` verwirft
    // den Eintrag sofort (= bisheriges Verhalten; ein Webhook braucht kein
    // stale-while-revalidate). Next 14/15 kennen nur `revalidateTag(tag)` und
    // ignorieren das zusätzliche Argument; daher der Cast über beide Signaturen.
    const revalidate = revalidateTag as unknown as (
      tag: string,
      profile: string | { expire?: number },
    ) => void;
    const expireNow = { expire: 0 };
    for (const slug of slugs) {
      revalidate(pageTag(slug), expireNow);
    }
    for (const collection of collectionSlugsOf(slugs)) {
      revalidate(collectionTag(collection), expireNow);
    }
    if (globals) {
      revalidate(globalsTag(), expireNow);
    }

    return Response.json({ revalidated: true, slugs, ...(globals ? { globals: true } : {}) });
  };
}
