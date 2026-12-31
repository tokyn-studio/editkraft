import type {
  EkGitGetScrollMessage,
  EkGitHelloMessage,
  EkGitImageSetMessage,
  EkGitMarkUnresolvableMessage,
  EkGitRevertMessage,
  EkGitSetScrollMessage,
  EkGitStructureMessage,
  EkMessage,
} from "@editkraft/schema";
import { GIT_PROTOCOL_CHANNEL, GIT_PROTOCOL_VERSION, hasGitEnvelope } from "./git-hello";

/**
 * Handgeschriebene Prüfungen für die `ek:git-*`-Nachrichten, die die Bridge vom
 * Studio EMPFÄNGT – statt `parseMessage` (Zod) aus `@editkraft/schema`, damit die
 * Bridge kein Zod in die Kundenseite zieht. Die Zod-Schemas bleiben die
 * kanonische Definition; `git-protocol.test.ts` prüft, dass beide dieselben
 * Nachrichten annehmen und ablehnen. Von dort wird nur der TYP importiert.
 */

/** Studio → Site. */
export type GitStudioMessage =
  | EkGitHelloMessage
  | EkGitImageSetMessage
  | EkGitRevertMessage
  | EkGitMarkUnresolvableMessage
  | EkGitGetScrollMessage
  | EkGitSetScrollMessage
  | EkGitStructureMessage;

/** Site → Studio. */
export type GitSiteMessage = Extract<
  EkMessage,
  {
    type:
      | "ek:git-ready"
      | "ek:git-navigated"
      | "ek:git-text-edit"
      | "ek:git-rich-edit"
      | "ek:git-image-pick"
      | "ek:git-scroll"
      | "ek:git-key"
      | "ek:git-list-op"
      | "ek:git-section-op";
  }
>;

const MAX_EDIT_IDS = 200;
const MAX_EDIT_ID_LENGTH = 200;
const MAX_REASON_LENGTH = 200;

const envelope = { channel: GIT_PROTOCOL_CHANNEL, v: GIT_PROTOCOL_VERSION } as const;

/**
 * Prüft eingehende postMessage-Daten. Liefert die Nachricht (nur mit den
 * bekannten Feldern, wie Zod) oder `null` – wirft nie, damit fremde Messages die
 * Bridge nicht stören.
 */
export function parseGitStudioMessage(data: unknown): GitStudioMessage | null {
  if (!hasGitEnvelope(data)) return null;
  switch (data.type) {
    case "ek:git-hello":
      return { ...envelope, type: "ek:git-hello" };
    case "ek:git-image-set":
      if (typeof data.editId !== "string" || typeof data.src !== "string") return null;
      return { ...envelope, type: "ek:git-image-set", editId: data.editId, src: data.src };
    case "ek:git-revert":
      if (typeof data.editId !== "string") return null;
      return { ...envelope, type: "ek:git-revert", editId: data.editId };
    case "ek:git-mark-unresolvable": {
      const { editIds, reason } = data;
      if (typeof reason !== "string" || reason.length > MAX_REASON_LENGTH) return null;
      if (!Array.isArray(editIds) || editIds.length < 1 || editIds.length > MAX_EDIT_IDS) return null;
      const ids: string[] = [];
      // Indexschleife: auch Lücken (`[ , "a"]`) werden als `undefined` geprüft.
      for (let i = 0; i < editIds.length; i++) {
        const id: unknown = editIds[i];
        if (typeof id !== "string" || id.length < 1 || id.length > MAX_EDIT_ID_LENGTH) return null;
        ids.push(id);
      }
      return { ...envelope, type: "ek:git-mark-unresolvable", editIds: ids, reason };
    }
    case "ek:git-get-scroll":
      return { ...envelope, type: "ek:git-get-scroll" };
    case "ek:git-set-scroll": {
      const { x, y } = data;
      // Wie `z.number().finite()`: kein NaN, kein ±Infinity, keine Zahl-Strings.
      if (typeof x !== "number" || typeof y !== "number") return null;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { ...envelope, type: "ek:git-set-scroll", x, y };
    }
    case "ek:git-structure":
      if (typeof data.enabled !== "boolean") return null;
      return { ...envelope, type: "ek:git-structure", enabled: data.enabled };
    default:
      return null;
  }
}

/** Baut eine Nachricht ans Studio (setzt channel/v) – Gegenstück zu `createMessage`. */
export function createGitMessage<T extends GitSiteMessage["type"]>(
  type: T,
  payload: Omit<Extract<GitSiteMessage, { type: T }>, "type" | "channel" | "v">,
): Extract<GitSiteMessage, { type: T }> {
  return { ...envelope, type, ...payload } as Extract<GitSiteMessage, { type: T }>;
}
