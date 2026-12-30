/**
 * ENV-Steuerung der Annotation – gemeinsam für alle Build-Integrationen
 * (`source/next`, `source/vite`), ohne `options.enabled`:
 *
 *  1. `EDITKRAFT_SOURCE=1` → an (explizit, auch auf Production);
 *  2. `EDITKRAFT_SOURCE=0` → aus (explizites Opt-out, auch auf Previews);
 *  3. sonst: an genau auf Preview-Builds der Hoster, die das eindeutig melden:
 *     - Vercel: `VERCEL_ENV === "preview"`;
 *     - Netlify: `NETLIFY === "true"` und `CONTEXT` ist `deploy-preview` oder
 *       `branch-deploy` (`CONTEXT` allein ist ein zu allgemeiner Name);
 *  4. sonst aus – nie auf Production, nie lokal.
 *
 * Cloudflare Pages wird bewusst NICHT automatisch erkannt: `CF_PAGES=1` und
 * `CF_PAGES_BRANCH` verraten nicht, welcher Branch der Production-Branch ist.
 * Dort `EDITKRAFT_SOURCE=1` als Preview-Umgebungsvariable setzen.
 */
export function isEditkraftSourceEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const flag = env.EDITKRAFT_SOURCE?.trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  if (env.VERCEL_ENV === "preview") return true;
  if (env.NETLIFY === "true" && (env.CONTEXT === "deploy-preview" || env.CONTEXT === "branch-deploy")) {
    return true;
  }
  return false;
}
