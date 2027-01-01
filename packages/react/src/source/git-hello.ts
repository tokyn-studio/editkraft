/**
 * Das Minimum des Git-Protokolls, das der (winzige) Einstieg der Bridge braucht:
 * Kanal/Version und die Prüfung des Handshakes. Bewusst OHNE `@editkraft/schema`
 * (Zod): diese Datei landet im statischen Bundle jeder Seite der Kundenseite.
 * Kanonisch bleiben die Zod-Schemas in `@editkraft/schema` (`protocol.ts`);
 * `git-protocol.test.ts` hält beide deckungsgleich.
 */

export const GIT_PROTOCOL_CHANNEL = "editkraft";
export const GIT_PROTOCOL_VERSION = 1;

/** sessionStorage-Schlüssel: Studio-Origin des letzten Handshakes (überlebt Reloads im iframe). */
export const GIT_SESSION_KEY = "editkraft:git-studio-origin";

/** Trägt `data` den Protokoll-Umschlag (`channel`, `v`) und diesen `type`? */
export function hasGitEnvelope(data: unknown, type?: string): data is Record<string, unknown> {
  if (typeof data !== "object" || data === null) return false;
  const message = data as Record<string, unknown>;
  return (
    message.channel === GIT_PROTOCOL_CHANNEL &&
    message.v === GIT_PROTOCOL_VERSION &&
    (type === undefined ? typeof message.type === "string" : message.type === type)
  );
}

/** `ek:git-hello` – der Handshake des Studios. */
export function isGitHello(data: unknown): boolean {
  return hasGitEnvelope(data, "ek:git-hello");
}

/** `window`-Eintrag des Kerns (`bridge-core.tsx`): überlebt das Neu-Einhängen der Komponente. */
export const GIT_REGISTRY_KEY = "__editkraftGitBridge";
