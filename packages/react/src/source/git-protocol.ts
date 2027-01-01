import type {
  EkGitActionMessage,
  EkGitCanvasMessage,
  EkGitCanvasOutlineStyle,
  EkGitFormatMessage,
  EkGitGetOutlineMessage,
  EkGitGetScrollMessage,
  EkGitHelloMessage,
  EkGitImageSetMessage,
  EkGitListToolsMessage,
  EkGitMarkUnresolvableMessage,
  EkGitMoveMessage,
  EkGitPreviewTextMessage,
  EkGitReapplyMessage,
  EkGitRestoreMessage,
  EkGitRevertMessage,
  EkGitSelectMessage,
  EkGitSetPropertyMessage,
  EkGitSetScrollMessage,
  EkGitSetTextMessage,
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
  | EkGitReapplyMessage
  | EkGitMarkUnresolvableMessage
  | EkGitGetScrollMessage
  | EkGitSetScrollMessage
  | EkGitStructureMessage
  | EkGitListToolsMessage
  | EkGitCanvasMessage
  | EkGitSelectMessage
  | EkGitActionMessage
  | EkGitMoveMessage
  | EkGitRestoreMessage
  | EkGitFormatMessage
  | EkGitSetTextMessage
  | EkGitSetPropertyMessage
  | EkGitPreviewTextMessage
  | EkGitGetOutlineMessage;

/** Site → Studio. */
export type GitSiteMessage = Extract<
  EkMessage,
  {
    type:
      | "ek:git-ready"
      | "ek:git-navigated"
      | "ek:git-text-edit"
      | "ek:git-rich-edit"
      | "ek:git-property-edit"
      | "ek:git-image-pick"
      | "ek:git-scroll"
      | "ek:git-key"
      | "ek:git-list-op"
      | "ek:git-lists"
      | "ek:git-section-op"
      | "ek:git-restored"
      | "ek:git-selection"
      | "ek:git-geometry"
      | "ek:git-outline"
      | "ek:git-shortcut";
  }
>;

const MAX_EDIT_IDS = 200;
const MAX_EDIT_ID_LENGTH = 200;
const MAX_REASON_LENGTH = 200;

const MAX_LISTS = 30;
const MAX_LIST_ID_LENGTH = 40;
const MAX_LIST_ITEMS = 200;
const TOOLS: readonly unknown[] = ["move", "duplicate", "remove"];

type ListTools = EkGitListToolsMessage["lists"][number];

function parseListTools(data: unknown): ListTools | null {
  if (!isRecord(data) || !isId(data.id) || typeof data.add !== "boolean") return null;
  const items = listOf(data.items, MAX_LIST_ITEMS, (tools) => listOf(tools, TOOLS.length, (tool) => (TOOLS.includes(tool) ? (tool as ListTools["items"][number][number]) : null)));
  return items && { id: data.id, add: data.add, items };
}

const MAX_TEXT = 10_000;
const MAX_VALUE = 2000;
const OUTLINE_STATES = ["hover", "selected", "editing", "locked", "reveal", "revealLocked", "selectedLocked", "marked", "moving", "drop"] as const;
const ACTIONS: readonly unknown[] = [
  "edit", "done", "cancel", "hold", "resume", "replace", "open",
  "up", "down", "duplicate", "remove", "add", "hide", "show",
] satisfies EkGitActionMessage["action"][];
const COMMANDS: readonly unknown[] = ["bold", "italic", "link", "list", "clear"] satisfies EkGitFormatMessage["command"][];

const isRecord = (data: unknown): data is Record<string, unknown> =>
  typeof data === "object" && data !== null && !Array.isArray(data);
const isId = (id: unknown): id is string => typeof id === "string" && id.length >= 1 && id.length <= MAX_LIST_ID_LENGTH;
const isText = (text: unknown, max: number): text is string => typeof text === "string" && text.length <= max;
const isInt = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
/** Optionales Feld: fehlt es, fehlt es auch im Ergebnis (wie bei Zod). */
const pick = <K extends string>(data: Record<string, unknown>, key: K) => (key in data ? { [key]: data[key] } : {});

/** Liste mit Obergrenze; Indexschleife: auch Lücken (`[ , "a"]`) werden geprüft. */
function listOf<T>(data: unknown, max: number, parse: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(data) || data.length > max) return null;
  const parsed: T[] = [];
  for (let i = 0; i < data.length; i++) {
    const entry = parse(data[i]);
    if (entry === null) return null;
    parsed.push(entry);
  }
  return parsed;
}
const KEYS = /^(mod\+)?(alt\+)?(shift\+)?[^\s+A-Z]{1,20}$/;

/** Landet als CSS in der Seite – deshalb nur `#rrggbb`, kleine ganze Zahlen und drei Wörter. */
function parseOutline(data: unknown): EkGitCanvasMessage["outline"] | null {
  if (!isRecord(data)) return null;
  const parsed: Partial<Record<(typeof OUTLINE_STATES)[number], EkGitCanvasOutlineStyle>> = {};
  for (const state of OUTLINE_STATES) {
    const look = data[state];
    if (look === undefined) continue;
    if (!isRecord(look)) return null;
    const { color, width, offset, style } = look;
    if (typeof color !== "string" || !/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) || !isInt(width, 0, 12) || !isInt(offset, -24, 24)) return null;
    if (style !== "solid" && style !== "dashed" && style !== "dotted") return null;
    parsed[state] = { color, width, offset, style };
  }
  return parsed;
}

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
    case "ek:git-reapply":
      if (typeof data.editId !== "string") return null;
      return { ...envelope, type: data.type, editId: data.editId };
    case "ek:git-mark-unresolvable": {
      const { editIds, reason } = data;
      if (typeof reason !== "string" || reason.length > MAX_REASON_LENGTH) return null;
      const ids = listOf(editIds, MAX_EDIT_IDS, (id) => (isText(id, MAX_EDIT_ID_LENGTH) && id ? id : null));
      if (!ids?.length) return null;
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
      if (data.checked !== undefined && typeof data.checked !== "boolean") return null;
      return { ...envelope, type: "ek:git-structure", enabled: data.enabled, ...("checked" in data ? { checked: data.checked } : {}) };
    case "ek:git-list-tools": {
      const lists = listOf(data.lists, MAX_LISTS, parseListTools);
      if (!lists) return null;
      return { ...envelope, type: "ek:git-list-tools", lists };
    }
    case "ek:git-canvas": {
      const { enabled, editOn, reveal, use } = data;
      if (typeof enabled !== "boolean") return null;
      if (editOn !== undefined && editOn !== "click" && editOn !== "second") return null;
      if (reveal !== undefined && typeof reveal !== "boolean") return null;
      if (use !== undefined && typeof use !== "boolean") return null;
      if (data.stay !== undefined && typeof data.stay !== "boolean") return null;
      const keys = data.keys === undefined ? undefined : listOf(data.keys, 40, (key) => (typeof key === "string" && KEYS.test(key) ? key : null));
      const marked = data.marked === undefined ? undefined : listOf(data.marked, 100, (id) => (isId(id) ? id : null));
      if (keys === null || marked === null) return null;
      const outline = data.outline === undefined ? undefined : parseOutline(data.outline);
      if (outline === null) return null;
      return {
        ...envelope,
        type: "ek:git-canvas",
        enabled,
        ...pick(data, "editOn"),
        ...pick(data, "reveal"),
        ...pick(data, "use"),
        ...pick(data, "stay"),
        ...(keys ? { keys } : {}),
        ...(marked ? { marked } : {}),
        ...(outline ? { outline } : {}),
      } as EkGitCanvasMessage;
    }
    case "ek:git-select":
      if (data.id !== null && !isId(data.id)) return null;
      if (data.scroll !== undefined && typeof data.scroll !== "boolean") return null;
      if (data.focus !== undefined && typeof data.focus !== "boolean") return null;
      return { ...envelope, type: "ek:git-select", id: data.id, ...pick(data, "scroll"), ...pick(data, "focus") };
    case "ek:git-action":
      if (!isId(data.id) || !ACTIONS.includes(data.action)) return null;
      return { ...envelope, type: "ek:git-action", id: data.id, action: data.action as EkGitActionMessage["action"] };
    case "ek:git-move":
      if (!isId(data.id) || (data.toIndex !== null && !isInt(data.toIndex, 0, 10_000))) return null;
      if (data.preview !== undefined && typeof data.preview !== "boolean") return null;
      return { ...envelope, type: "ek:git-move", id: data.id, toIndex: data.toIndex as number | null, ...pick(data, "preview") };
    case "ek:git-restore": {
      const edits = listOf(data.edits, MAX_EDIT_IDS, (edit) => {
        if (!isRecord(edit)) return null;
        const { editId, loc, oldText, newText } = edit;
        if (!isText(editId, MAX_EDIT_ID_LENGTH) || !isText(loc, 500) || !editId || !loc || !isText(oldText, MAX_TEXT) || !isText(newText, MAX_TEXT)) return null;
        return { editId, loc, oldText, newText };
      });
      return edits && { ...envelope, type: "ek:git-restore", edits };
    }
    case "ek:git-format":
      if (!COMMANDS.includes(data.command) || (data.value !== undefined && !isText(data.value, MAX_VALUE))) return null;
      return { ...envelope, type: "ek:git-format", command: data.command as EkGitFormatMessage["command"], ...pick(data, "value") };
    case "ek:git-set-text":
      if (!isId(data.id) || !isText(data.text, MAX_TEXT)) return null;
      return { ...envelope, type: "ek:git-set-text", id: data.id, text: data.text };
    case "ek:git-set-property":
      if (!isId(data.id) || (data.prop !== "href" && data.prop !== "alt") || !isText(data.value, MAX_VALUE)) return null;
      return { ...envelope, type: "ek:git-set-property", id: data.id, prop: data.prop, value: data.value };
    case "ek:git-preview-text":
      if (!isId(data.id) || (data.text !== null && !isText(data.text, MAX_TEXT))) return null;
      return { ...envelope, type: "ek:git-preview-text", id: data.id, text: data.text };
    case "ek:git-get-outline":
      return { ...envelope, type: "ek:git-get-outline" };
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
