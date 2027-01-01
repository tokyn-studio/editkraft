import { z } from "zod";
import { pageContentSchema, type BlockFieldDescriptor } from "./block";

/**
 * postMessage-Protokoll zwischen Preview (Kundenprojekt, `@editkraft/react`) und
 * dem umgebenden Studio-iframe. Der Contract definiert die Message-Typen; die
 * Studio-Seite implementiert das Nachbar-Repo.
 *
 * Richtung:
 *   preview → studio: ek:ready, ek:schema, ek:tree, ek:select, ek:focus-field,
 *                     ek:globals (Deskriptoren + Draft-Werte der Site-Globals),
 *                     ek:update (Inline-Edit im Preview)
 *   studio → preview: ek:select (Selektion setzen), ek:update (Prop-Update)
 *
 * ek:select, ek:update und ek:global-update sind bidirektional
 * (beide Seiten senden/empfangen).
 *
 * Jede Nachricht trägt `channel: "editkraft"` und `v` (Protokollversion), damit
 * fremde postMessages sicher ignoriert werden. Zusätzlich MUSS der Empfänger die
 * Origin prüfen (isAllowedOrigin) – das Protokoll allein authentifiziert nicht.
 */

export const PROTOCOL_VERSION = 1;
export const PROTOCOL_CHANNEL = "editkraft";

const base = { channel: z.literal(PROTOCOL_CHANNEL), v: z.literal(PROTOCOL_VERSION) };

/** Preview ist geladen und bereit (nennt seine Contract-Version). */
export const ekReadyMessage = z.object({
  ...base,
  type: z.literal("ek:ready"),
  schemaVersion: z.string(),
});

/** Ein Block wurde selektiert (in beide Richtungen). */
export const ekSelectMessage = z.object({
  ...base,
  type: z.literal("ek:select"),
  blockId: z.string(),
});

/** Prop-Update für einen Block. Bidirektional: Studio setzt props (Live-Vorschau),
 *  die Preview meldet Inline-Edits mit derselben Payload zurück. */
export const ekUpdateMessage = z.object({
  ...base,
  type: z.literal("ek:update"),
  blockId: z.string(),
  props: z.record(z.string(), z.unknown()),
});

/** Preview meldet den aktuellen Blocktree ans Studio. */
export const ekTreeMessage = z.object({
  ...base,
  type: z.literal("ek:tree"),
  content: pageContentSchema,
});

export type BlockSchemaDescriptor = {
  type: string;
  label: string;
  slots: string[];
  fields: BlockFieldDescriptor[];
};

const blockFieldDescriptorSchema = z
  .object({
    kind: z.enum(["text", "richText", "image", "link", "color", "select", "list", "reference"]),
    key: z.string(),
    optional: z.boolean(),
  })
  .passthrough(); // label, to, item etc. werden mitgeführt

const blockSchemaDescriptorSchema = z.object({
  type: z.string(),
  label: z.string(),
  slots: z.array(z.string()),
  fields: z.array(blockFieldDescriptorSchema),
});

/** Preview → Studio: verfügbare Blöcke samt Feld-Deskriptoren (für die Formulare). */
export const ekSchemaMessage = z.object({
  ...base,
  type: z.literal("ek:schema"),
  blocks: z.array(blockSchemaDescriptorSchema),
});
export type EkSchemaMessage = z.infer<typeof ekSchemaMessage>;

/** Preview → Studio: Nutzer ist in ein Feld gegangen (Inline-Klick / Bild-Klick). */
export const ekFocusFieldMessage = z.object({
  ...base,
  type: z.literal("ek:focus-field"),
  blockId: z.string(),
  fieldKey: z.string(),
});
export type EkFocusFieldMessage = z.infer<typeof ekFocusFieldMessage>;

/** Preview → Studio: Site-Globals — Feld-Deskriptoren + aktuelle (Draft-)Werte.
 *  Wird nur gesendet, wenn das Kundenprojekt Globals konfiguriert hat. */
export const ekGlobalsMessage = z.object({
  ...base,
  type: z.literal("ek:globals"),
  fields: z.array(blockFieldDescriptorSchema),
  values: z.record(z.string(), z.unknown()),
});
export type EkGlobalsMessage = z.infer<typeof ekGlobalsMessage>;

/** Werte-Patch für Site-Globals. Bidirektional: die Preview meldet Inline-Edits,
 *  das Studio spielt Updates (z. B. nach Undo) mit derselben Payload zurück. */
export const ekGlobalUpdateMessage = z.object({
  ...base,
  type: z.literal("ek:global-update"),
  values: z.record(z.string(), z.unknown()),
});
export type EkGlobalUpdateMessage = z.infer<typeof ekGlobalUpdateMessage>;

// --- Git-Modus -------------------------------------------------------------
// Zweiter Content-Modus: das GitHub-Repo des Kunden bleibt Single Source of
// Truth. Die Site-Bridge (`@editkraft/react/source`) meldet Text-/Bild-Edits
// samt Quelltext-Position (`loc` = "<pfad>:<zeile>:<spalte>" aus `data-ek-loc`),
// das Studio committet sie auf einen Draft-Branch.
//
//   site → studio: ek:git-ready, ek:git-navigated, ek:git-text-edit, ek:git-rich-edit,
//                  ek:git-image-pick, ek:git-scroll, ek:git-key,
//                  ek:git-list-op, ek:git-section-op (Struktur: Listen und Sektionen),
//                  ek:git-lists (welche Listen lassen sich ändern?)
//   studio → site: ek:git-hello (Handshake), ek:git-image-set, ek:git-revert,
//                  ek:git-mark-unresolvable, ek:git-get-scroll, ek:git-set-scroll,
//                  ek:git-structure (Listen-/Sektions-Werkzeuge ein-/ausschalten),
//                  ek:git-list-tools (Antwort auf ek:git-lists)

/** Studio → Site: Handshake. Die Site antwortet mit `ek:git-ready`. */
export const ekGitHelloMessage = z.object({
  ...base,
  type: z.literal("ek:git-hello"),
});
export type EkGitHelloMessage = z.infer<typeof ekGitHelloMessage>;

/** Site → Studio: Bridge aktiv. `annotated` = Anzahl der `[data-ek-loc]`-Elemente. */
export const ekGitReadyMessage = z.object({
  ...base,
  type: z.literal("ek:git-ready"),
  pathname: z.string(),
  annotated: z.number().int().nonnegative(),
});
export type EkGitReadyMessage = z.infer<typeof ekGitReadyMessage>;

/** Site → Studio: Routenwechsel innerhalb des iframes. */
export const ekGitNavigatedMessage = z.object({
  ...base,
  type: z.literal("ek:git-navigated"),
  pathname: z.string(),
});
export type EkGitNavigatedMessage = z.infer<typeof ekGitNavigatedMessage>;

/** Site → Studio: Text wurde inline geändert. `oldText`/`newText` sind der Text
 *  des Elements, beide auf demselben Weg aus der DOM-Struktur abgeleitet
 *  (Textknoten + `<br>`, nie `innerText`), Whitespace zu einzelnen Leerzeichen
 *  zusammengezogen – sie enthalten nie Zeilenumbrüche.
 *
 *  Optionale Hilfen, um mehrdeutige Treffer im Quelltext aufzulösen. Beide
 *  beschreiben die ORIGINAL-Seite: für lokal bereits geänderte (noch nicht
 *  gespeicherte) Elemente zählt deren Originaltext, nicht der aktuelle DOM-Text.
 *  Formatierte (`data-ek-rich`) und zusammengesetzte (`data-ek-mixed`) Elemente
 *  zählen nicht mit.
 *  - `occurrence`: nullbasierte Position des Elements unter allen annotierten
 *    "simple text"-Elementen der Seite mit demselben normalisierten Originaltext
 *    (Dokumentreihenfolge) und deren Gesamtzahl.
 *  - `context`: normalisierter Originaltext (max. 80 Zeichen) des vorherigen /
 *    nächsten annotierten "simple text"-Elements; `null` am Seitenanfang/-ende. */
export const ekGitTextEditMessage = z.object({
  ...base,
  type: z.literal("ek:git-text-edit"),
  editId: z.string(),
  loc: z.string().nullable(),
  pathname: z.string(),
  oldText: z.string(),
  newText: z.string(),
  tag: z.string(),
  occurrence: z
    .object({
      index: z.number().int().nonnegative(),
      total: z.number().int().positive(),
    })
    .optional(),
  context: z
    .object({
      before: z.string().nullable(),
      after: z.string().nullable(),
    })
    .optional(),
});
export type EkGitTextEditMessage = z.infer<typeof ekGitTextEditMessage>;

/** Site → Studio: formatierter Text (`data-ek-rich`, per `dangerouslySetInnerHTML`
 *  gerendert) wurde geändert.
 *
 *  - `oldHtml`: das `innerHTML` des Elements, wie es vor dem Edit im DOM stand –
 *    beim ersten Edit eines Elements exakt das vom Server gelieferte Markup (vor
 *    jeder DOM-Änderung erfasst; das Studio sucht diesen String im Quelltext),
 *    bei jedem weiteren Edit desselben Elements das `newHtml` des vorherigen.
 *  - `newHtml`: kanonische Serialisierung des bearbeiteten Inhalts. Besteht immer
 *    `sanitizeRichHtml` (nur Allowlist-Tags, einziges Attribut `<a href>`); das
 *    Studio prüft serverseitig mit derselben Funktion erneut.
 *  - `oldText` / `newText`: gerenderter Text, Whitespace normalisiert.
 *  - `occurrence`: Position unter allen `data-ek-rich`-Elementen der Seite mit
 *    demselben ORIGINAL-`innerHTML`.
 *  - `context`: Originaltext (max. 80 Zeichen) des vorherigen / nächsten
 *    annotierten "simple text"-Elements; `null` am Seitenanfang/-ende.
 *  - `formattingChanged` (optional, ältere Bridges senden es nicht): `false`, wenn
 *    sich das kanonische neue Markup vom kanonischen alten NUR im Wortlaut
 *    unterscheidet – gleiche Tags in gleicher Reihenfolge, gleiche `href`s, Text an
 *    denselben Stellen. `true`, sobald Tags, Link-Ziele oder die Lage von Text
 *    relativ zu den Tags abweichen. So erkennt das Studio reine Textänderungen,
 *    ohne das Markup selbst zu vergleichen (z. B. wenn die Site einen reinen
 *    String erst beim Rendern in `<p>` verpackt). */
export const ekGitRichEditMessage = z.object({
  ...base,
  type: z.literal("ek:git-rich-edit"),
  editId: z.string(),
  loc: z.string().nullable(),
  pathname: z.string(),
  oldHtml: z.string(),
  newHtml: z.string(),
  oldText: z.string(),
  newText: z.string(),
  tag: z.string(),
  occurrence: z
    .object({
      index: z.number().int().nonnegative(),
      total: z.number().int().positive(),
    })
    .optional(),
  context: z
    .object({
      before: z.string().nullable(),
      after: z.string().nullable(),
    })
    .optional(),
  formattingChanged: z.boolean().optional(),
});
export type EkGitRichEditMessage = z.infer<typeof ekGitRichEditMessage>;

/** Site → Studio: Bild angeklickt – das Studio öffnet die Bildauswahl. */
export const ekGitImagePickMessage = z.object({
  ...base,
  type: z.literal("ek:git-image-pick"),
  editId: z.string(),
  loc: z.string().nullable(),
  pathname: z.string(),
  src: z.string(),
  alt: z.string(),
});
export type EkGitImagePickMessage = z.infer<typeof ekGitImagePickMessage>;

/** Studio → Site: angezeigtes Bild lokal austauschen (Vorschau bis zum Rebuild). */
export const ekGitImageSetMessage = z.object({
  ...base,
  type: z.literal("ek:git-image-set"),
  editId: z.string(),
  src: z.string(),
});
export type EkGitImageSetMessage = z.infer<typeof ekGitImageSetMessage>;

/** Studio → Site: Edit lokal zurücknehmen (alter Text / alter formatierter Text / altes Bild /
 *  Vorschau einer Listen- oder Sektions-Operation). */
export const ekGitRevertMessage = z.object({
  ...base,
  type: z.literal("ek:git-revert"),
  editId: z.string(),
});
export type EkGitRevertMessage = z.infer<typeof ekGitRevertMessage>;

/**
 * Studio → Site: Diese Edits lassen sich keinem Literal im Quelltext zuordnen
 * (Inhalt kommt zur Laufzeit aus API/CMS/Datenbank). Die Bridge nimmt sie lokal
 * zurück und zeigt auf den betroffenen Elementen für den Rest der Sitzung einen
 * Hinweis statt des Editors. Unbekannte `editIds` werden ignoriert. `reason` ist
 * ein kurzer, maschinenlesbarer Grund (z. B. `"no-source-literal"`).
 */
export const ekGitMarkUnresolvableMessage = z.object({
  ...base,
  type: z.literal("ek:git-mark-unresolvable"),
  editIds: z.array(z.string().min(1).max(200)).min(1).max(200),
  reason: z.string().max(200),
});
export type EkGitMarkUnresolvableMessage = z.infer<typeof ekGitMarkUnresolvableMessage>;

/** Studio → Site: aktuelle Scroll-Position erfragen (vor einem Preview-Reload).
 *  Die Site antwortet mit `ek:git-scroll`. */
export const ekGitGetScrollMessage = z.object({
  ...base,
  type: z.literal("ek:git-get-scroll"),
});
export type EkGitGetScrollMessage = z.infer<typeof ekGitGetScrollMessage>;

/** Site → Studio: Scroll-Position des Dokuments in CSS-Pixeln (`window.scrollX/Y`). */
export const ekGitScrollMessage = z.object({
  ...base,
  type: z.literal("ek:git-scroll"),
  x: z.number().finite(),
  y: z.number().finite(),
});
export type EkGitScrollMessage = z.infer<typeof ekGitScrollMessage>;

/** Studio → Site: Scroll-Position setzen (nach einem Preview-Reload). Die Bridge
 *  begrenzt auf die Dokumentgröße, scrollt ohne Animation und wiederholt das
 *  Setzen in den nächsten zwei Animation-Frames (Layout kann noch wachsen). */
export const ekGitSetScrollMessage = z.object({
  ...base,
  type: z.literal("ek:git-set-scroll"),
  x: z.number().finite(),
  y: z.number().finite(),
});
export type EkGitSetScrollMessage = z.infer<typeof ekGitSetScrollMessage>;

/** Site → Studio: Taste, die das Studio auch dann erreichen soll, wenn der Fokus
 *  im iframe liegt. Derzeit nur `Escape`, gedrückt in der Seite, während KEIN
 *  Edit läuft (im Edit bricht Escape den Edit ab und wird nicht gemeldet). */
export const ekGitKeyMessage = z.object({
  ...base,
  type: z.literal("ek:git-key"),
  key: z.literal("Escape"),
});
export type EkGitKeyMessage = z.infer<typeof ekGitKeyMessage>;

// --- Git-Modus: Struktur (Listen und Sektionen) -------------------------------
// Die Bridge zeigt Struktur-Änderungen nur als lokale Vorschau (Knoten
// verschieben/klonen/ausblenden) und meldet sie; das Studio prüft im Quelltext,
// ob die Änderung beweisbar sicher ist, und nimmt sie sonst per `ek:git-revert`
// zurück. `editId` identifiziert die Vorschau für genau dieses Zurücknehmen.
//
// Struktur-Operationen DESSELBEN Containers (einer Liste bzw. der Sektionen einer
// Seite) bauen aufeinander auf: jede zählt ihre Positionen auf dem Stand nach den
// vorherigen. `ek:git-revert` einer Operation nimmt deshalb auch alle späteren
// desselben Containers zurück – das Studio verwirft sie ebenso.

/**
 * Studio → Site: Werkzeuge für Listen und Sektionen ein- oder ausschalten.
 * Standard ist AUS: die Bridge zeigt sie erst nach `enabled: true` (Antwort des
 * Studios auf `ek:git-ready`, wenn die Site das Recht vergeben hat). Ein älteres
 * Studio, das Struktur-Operationen nicht versteht, sendet die Nachricht nie.
 *
 * `checked: true`: das Studio beantwortet `ek:git-lists`. Die Bridge fragt dann
 * nach und zeigt an Listen nur, was `ek:git-list-tools` erlaubt. Fehlt das Feld
 * (älteres Studio), zeigt sie an jeder Liste alle Werkzeuge.
 */
export const ekGitStructureMessage = z.object({
  ...base,
  type: z.literal("ek:git-structure"),
  enabled: z.boolean(),
  checked: z.boolean().optional(),
});
export type EkGitStructureMessage = z.infer<typeof ekGitStructureMessage>;

/** Was die Bridge von einem Listeneintrag sieht – zum Abgleich DOM-Index ↔ Array-Index. */
export const ekGitItemFingerprint = z.object({
  /** Bis zu 12 sichtbare Texte des Eintrags (Whitespace normalisiert, je ≤ 200 Zeichen). */
  texts: z.array(z.string().max(200)).max(12),
  /** `src` der Bilder des Eintrags (wie bei `ek:git-image-pick` zurückgeführt). */
  images: z.array(z.string().max(2000)).max(12),
});
export type EkGitItemFingerprint = z.infer<typeof ekGitItemFingerprint>;

/**
 * Site → Studio: die sichtbaren Listen der Seite, nach dem Laden, nach einer
 * Navigation oder wenn neue Listen erscheinen (nur nach `checked: true`).
 * `id` vergibt die Bridge; `listLoc`/`listSrc` wie bei `ek:git-list-op`; `items`
 * = Fingerprints ALLER Einträge in DOM-Reihenfolge. Höchstens 200 Einträge je
 * Nachricht; längere Listen fragt die Bridge nicht an (keine Werkzeuge).
 */
export const ekGitListsMessage = z.object({
  ...base,
  type: z.literal("ek:git-lists"),
  lists: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        listLoc: z.string().min(1).max(500),
        listSrc: z.string().max(80).optional(),
        items: z.array(ekGitItemFingerprint).min(1).max(200),
      }),
    )
    .min(1)
    .max(30),
});
export type EkGitListsMessage = z.infer<typeof ekGitListsMessage>;

/**
 * Studio → Site: Antwort auf `ek:git-lists`. Je Liste, ob ein Eintrag angefügt
 * werden darf, und je Eintrag die erlaubten Änderungen. Nie Gründe, Pfade oder
 * Quelltext. Nur eine Auskunft: beim Speichern prüft das Studio erneut.
 */
export const ekGitListToolsMessage = z.object({
  ...base,
  type: z.literal("ek:git-list-tools"),
  lists: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        add: z.boolean(),
        items: z.array(z.array(z.enum(["move", "duplicate", "remove"])).max(3)).max(200),
      }),
    )
    .max(30),
});
export type EkGitListToolsMessage = z.infer<typeof ekGitListToolsMessage>;

/**
 * Site → Studio: Eintrag einer datengetriebenen Liste (`items.map(…)`) verschoben,
 * dupliziert, entfernt oder hinzugefügt.
 *
 *  - `listLoc`: `data-ek-list` = Position des `.map`-Aufrufs (`<pfad>:<zeile>:<spalte>`
 *    des Bezeichners `map`).
 *  - `listSrc`: `data-ek-list-src` = Text des gemappten Ausdrucks (`items`,
 *    `content.faq`), falls er nur aus Bezeichnern/Punkten/Klammern besteht.
 *  - `index`: nullbasierte Position des Eintrags VOR dieser Operation, gezählt
 *    über die Einträge dieser Liste in DOM-Reihenfolge (inklusive aller noch
 *    nicht gespeicherten Vorschau-Änderungen davor). Bei `add` der letzte
 *    Eintrag (Vorlage); der neue steht danach am Ende.
 *  - `toIndex`: nur `move` – Zielposition (nach dem Verschieben).
 *  - `itemFingerprint`: Texte/Bilder des Eintrags an `index` (Originaltexte, nicht
 *    lokal ungespeicherte Text-Edits).
 *  - `count`: Anzahl der Einträge VOR der Operation.
 *  - `label` (optional): nächste Überschrift, nur für die Anzeige.
 */
export const ekGitListOpMessage = z.object({
  ...base,
  type: z.literal("ek:git-list-op"),
  editId: z.string().min(1).max(200),
  listLoc: z.string().min(1).max(500),
  listSrc: z.string().max(80).optional(),
  route: z.string().max(2000),
  op: z.enum(["move", "duplicate", "remove", "add"]),
  index: z.number().int().nonnegative().max(10_000),
  toIndex: z.number().int().nonnegative().max(10_000).optional(),
  itemFingerprint: ekGitItemFingerprint,
  count: z.number().int().positive().max(10_000),
  label: z.string().max(80).optional(),
});
export type EkGitListOpMessage = z.infer<typeof ekGitListOpMessage>;

/**
 * Site → Studio: Sektion der Seite (direktes Kind von `<main>` bzw. des Elements
 * mit `data-ek-sections`) verschoben, ausgeblendet oder wieder eingeblendet.
 *
 *  - `sectionLoc`: Position des Sektions-Elements im Quelltext der Seite.
 *  - `index` (optional): Position der Sektion vor der Operation, nur für die Anzeige.
 *  - `toIndex`: nur `move` – Zielposition unter den Sektionen.
 *  - `count`: Anzahl der Sektionen des Containers.
 *  - `sectionsKey` (optional): Prüfsumme über Tags, Positionen und Quelltext aller Sektionen
 *    aus der Build-Annotation. Weicht sie vom Quelltext ab, ist die Vorschau
 *    veraltet und das Studio lehnt ab.
 *  - `files` (optional): Dateien, aus denen der sichtbare Inhalt der Sektion stammt
 *    (Pfade der `data-ek-loc`-Werte darin). Eine Komponente trägt selbst keine
 *    Position ins DOM; das Studio prüft hieran, dass das DOM-Element wirklich zur
 *    Komponente an `sectionLoc` gehört.
 *  - `label` (optional): nächste Überschrift, nur für die Anzeige.
 */
export const ekGitSectionOpMessage = z.object({
  ...base,
  type: z.literal("ek:git-section-op"),
  editId: z.string().min(1).max(200),
  sectionLoc: z.string().min(1).max(500),
  route: z.string().max(2000),
  op: z.enum(["move", "hide", "show"]),
  index: z.number().int().nonnegative().max(1000).optional(),
  toIndex: z.number().int().nonnegative().max(1000).optional(),
  count: z.number().int().positive().max(1000),
  sectionsKey: z.string().max(64).optional(),
  files: z.array(z.string().max(400)).max(20).optional(),
  label: z.string().max(80).optional(),
});
export type EkGitSectionOpMessage = z.infer<typeof ekGitSectionOpMessage>;

export const ekMessage = z.discriminatedUnion("type", [
  ekReadyMessage,
  ekSelectMessage,
  ekUpdateMessage,
  ekTreeMessage,
  ekSchemaMessage,
  ekFocusFieldMessage,
  ekGlobalsMessage,
  ekGlobalUpdateMessage,
  ekGitHelloMessage,
  ekGitReadyMessage,
  ekGitNavigatedMessage,
  ekGitTextEditMessage,
  ekGitRichEditMessage,
  ekGitImagePickMessage,
  ekGitImageSetMessage,
  ekGitRevertMessage,
  ekGitMarkUnresolvableMessage,
  ekGitGetScrollMessage,
  ekGitScrollMessage,
  ekGitSetScrollMessage,
  ekGitKeyMessage,
  ekGitListOpMessage,
  ekGitSectionOpMessage,
  ekGitStructureMessage,
  ekGitListsMessage,
  ekGitListToolsMessage,
]);

export type EkReadyMessage = z.infer<typeof ekReadyMessage>;
export type EkSelectMessage = z.infer<typeof ekSelectMessage>;
export type EkUpdateMessage = z.infer<typeof ekUpdateMessage>;
export type EkTreeMessage = z.infer<typeof ekTreeMessage>;
export type EkMessage = z.infer<typeof ekMessage>;

/**
 * Parst und validiert eingehende postMessage-Daten. Gibt die typisierte
 * Nachricht zurück oder null (unbekannt/fremd – niemals werfen, damit fremde
 * Messages die Bridge nicht stören).
 */
export function parseMessage(data: unknown): EkMessage | null {
  const result = ekMessage.safeParse(data);
  return result.success ? result.data : null;
}

/** Baut eine gültige Nachricht (setzt channel/v automatisch). */
export function createMessage<T extends EkMessage["type"]>(
  type: T,
  payload: Omit<Extract<EkMessage, { type: T }>, "type" | "channel" | "v">,
): Extract<EkMessage, { type: T }> {
  return {
    channel: PROTOCOL_CHANNEL,
    v: PROTOCOL_VERSION,
    type,
    ...payload,
  } as Extract<EkMessage, { type: T }>;
}

/**
 * Origin-Check für den Empfänger. `allowed` ist eine exakte Origin
 * (z. B. "https://studio.editkraft.dev") oder eine Liste davon; die erlaubte
 * Studio-Origin kommt aus der ENV des Kundenprojekts.
 */
export function isAllowedOrigin(origin: string, allowed: string | string[]): boolean {
  const list = Array.isArray(allowed) ? allowed : [allowed];
  return list.includes(origin);
}
