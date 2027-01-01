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
//                  ek:git-lists (welche Listen lassen sich ändern?),
//                  ek:git-selection, ek:git-geometry, ek:git-outline,
//                  ek:git-shortcut, ek:git-property-edit (Canvas)
//   studio → site: ek:git-hello (Handshake), ek:git-image-set, ek:git-revert,
//                  ek:git-mark-unresolvable, ek:git-get-scroll, ek:git-set-scroll,
//                  ek:git-structure (Listen-/Sektions-Werkzeuge ein-/ausschalten),
//                  ek:git-list-tools (Antwort auf ek:git-lists),
//                  ek:git-canvas, ek:git-select, ek:git-action, ek:git-format,
//                  ek:git-set-text, ek:git-set-property, ek:git-preview-text,
//                  ek:git-get-outline, ek:git-reapply (Canvas)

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
  /**
   * Was diese Bridge zusätzlich kann; ältere senden nichts. `canvas` (`ek:git-canvas`), `move` (`ek:git-move`),
   * `use` / `keys` / `marked` (Felder von `ek:git-canvas`), `restore` (`ek:git-restore`),
   * `redo` (`ek:git-reapply` auch für Listen und Sektionen).
   */
  features: z.array(z.string().min(1).max(40)).max(20).optional(),
  /** Kennung dieser Bridge. Eine andere = neue Bridge: ids und `ek:git-canvas` der alten gelten nicht mehr. */
  instance: z.string().min(1).max(40).optional(),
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
  /** Nur mit `ek:git-canvas`: `id` des Elements (siehe `ek:git-selection`). */
  target: z.string().min(1).max(40).optional(),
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
  /** Nur mit `ek:git-canvas`: `id` des Elements (siehe `ek:git-selection`). */
  target: z.string().min(1).max(40).optional(),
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
 * Studio → Site (Canvas): per `ek:git-revert` Zurückgenommenes wieder zeigen – Text,
 * formatierter Text, Linkziel, Alt-Text, Bild. Die `editId` gilt weiter, es folgt keine
 * neue Edit-Meldung. Bei Listen und Sektionen (Fähigkeit `redo`) folgt die ursprüngliche
 * Meldung (`ek:git-list-op` / `ek:git-section-op`) noch einmal, mit derselben `editId`. Zeigt das Element inzwischen etwas
 * anderes oder ist es weg, ändert sich nichts und `ek:git-selection` nennt `gone`.
 */
export const ekGitReapplyMessage = z.object({
  ...base,
  type: z.literal("ek:git-reapply"),
  editId: z.string(),
});
export type EkGitReapplyMessage = z.infer<typeof ekGitReapplyMessage>;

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

// --- Git-Modus: Canvas (Auswahl-Modell) -----------------------------------------
// Die Seite zeichnet nur Umrandungen (CSS `outline`, bewegt sich ohne Verzug mit
// dem Element), das Studio alle Werkzeuge. Ausgehandelt: die Bridge meldet
// `features: ["canvas"]` im `ek:git-ready`, erst dann sendet das Studio
// `ek:git-canvas { enabled: true }`. Ohne das bleibt die Oberfläche in der Seite.
//
// Arten, Werkzeuge und Gründe sind OFFENE Vokabulare aus stabilen Codes – nie
// Sätze. Ein Studio, das einen Code nicht kennt, zeigt einen allgemeinen Grund
// bzw. lässt das Werkzeug weg; es verwirft die Nachricht nicht.

const canvasId = z.string().min(1).max(40);
const canvasCode = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const EK_GIT_CANVAS_FEATURE = "canvas";

/**
 * Warum sich etwas nicht ändern lässt:
 *  - `assembled`: Text aus mehreren Quellen zusammengesetzt
 *  - `unsupported_markup`: enthält Elemente, die der Editor nicht bearbeiten kann
 *  - `managed_elsewhere`: steht nicht im Quelltext (API, CMS) – vom Studio gemeldet
 *  - `managed_by_developer`: Liste/Sektion lässt sich nicht beweisbar sicher ändern
 *  - `not_annotated`: ohne Quelltext-Position (z. B. Komponente aus node_modules)
 *  - `unsaved_item`: neuer/duplizierter Eintrag, erst nach dem Speichern bearbeitbar
 *  - `save_first`: dieselbe Liste hat an anderer Stelle eine offene Änderung
 *  - `twin`: ein anderer Eintrag sieht gleich aus – erst den Text ändern
 *  - `checking`: Auskunft des Studios steht aus
 *  - `not_enabled`: Listen-/Sektions-Werkzeuge sind nicht eingeschaltet
 *  - `not_supported`: diese Bridge kann die Eigenschaft noch nicht ändern
 */
export const EK_GIT_LOCK_CODES = [
  "assembled",
  "unsupported_markup",
  "managed_elsewhere",
  "managed_by_developer",
  "not_annotated",
  "unsaved_item",
  "save_first",
  "twin",
  "checking",
  "not_enabled",
  "not_supported",
] as const;

const canvasOutlineStyle = z.object({
  /** `#rrggbb` oder `#rrggbbaa`. */
  color: z.string().regex(/^#([0-9a-f]{6}|[0-9a-f]{8})$/i),
  width: z.number().int().min(0).max(12),
  offset: z.number().int().min(-24).max(24),
  style: z.enum(["solid", "dashed", "dotted"]),
});
export type EkGitCanvasOutlineStyle = z.infer<typeof canvasOutlineStyle>;

/**
 * Studio → Site: Canvas ein-/ausschalten und einstellen. Jede Nachricht gilt ganz
 * (fehlende Felder = Vorgabe).
 *  - `editOn`: Vorgabe – ein Mausklick setzt sofort den Cursor, bei Berührung wählt
 *    der erste Tipp aus und der zweite bearbeitet; `"click"` / `"second"` legen eines
 *    davon für beide fest.
 *  - `reveal`: alles Editierbare der Seite umranden, Gesperrtes mit `outline.revealLocked`.
 *  - `use`: die Seite BENUTZEN statt bearbeiten (Cookie-Banner, Akkordeon, Tabs, Menü):
 *    Klicks und Tasten gehören der Seite, Getipptes wird vorher übernommen. Nur
 *    Formulare, Links aus der Site heraus und Downloads bleiben gesperrt
 *    (`message`: `form_blocked`, `leaves_site`, `download_blocked`).
 *  - `keys`: weitere Tasten, die das Studio haben will (`mod+shift+u`; `mod` = Cmd/Strg,
 *    Reihenfolge mod, alt, shift). Gemeldet als `ek:git-shortcut { shortcut: "key", key }`.
 *  - `marked`: ids, deren Lage das Studio laufend braucht (Kommentare, offene Änderungen);
 *    gezeichnet mit `outline.marked`, gemeldet als `marked` in `ek:git-geometry`.
 *  - `stay`: eine Listen-/Sektions-Änderung ist noch nicht gespeichert; sie steht nur in
 *    DIESEM Dokument. Links auf eine andere Seite und Neuladen werden nicht ausgeführt
 *    (`message`: `save_first`).
 *  - `outline`: Aussehen je Zustand. Nur Farbe und Zahlen, nie CSS. `drop` = Einfügelinie
 *    beim Ziehen, `moving` = das gezogene Element.
 */
export const ekGitCanvasMessage = z.object({
  ...base,
  type: z.literal("ek:git-canvas"),
  enabled: z.boolean(),
  editOn: z.enum(["click", "second"]).optional(),
  reveal: z.boolean().optional(),
  use: z.boolean().optional(),
  stay: z.boolean().optional(),
  keys: z.array(z.string().regex(/^(mod\+)?(alt\+)?(shift\+)?[^\s+A-Z]{1,20}$/)).max(40).optional(),
  marked: z.array(canvasId).max(100).optional(),
  outline: z
    .object({
      hover: canvasOutlineStyle.optional(),
      selected: canvasOutlineStyle.optional(),
      editing: canvasOutlineStyle.optional(),
      locked: canvasOutlineStyle.optional(),
      reveal: canvasOutlineStyle.optional(),
      /** Gesperrtes in der Übersicht (`reveal`) bzw. ausgewählt. */
      revealLocked: canvasOutlineStyle.optional(),
      selectedLocked: canvasOutlineStyle.optional(),
      marked: canvasOutlineStyle.optional(),
      moving: canvasOutlineStyle.optional(),
      drop: canvasOutlineStyle.optional(),
    })
    .optional(),
});
export type EkGitCanvasMessage = z.infer<typeof ekGitCanvasMessage>;

/**
 * Studio → Site: Element auswählen (`null` = Auswahl aufheben), auf Wunsch hinscrollen.
 * `focus`: auch den Tastaturfokus dorthin geben – nach einer Wahl mit der TASTATUR
 * (Gliederung), nie bei einer mit der Maus.
 */
export const ekGitSelectMessage = z.object({
  ...base,
  type: z.literal("ek:git-select"),
  id: canvasId.nullable(),
  scroll: z.boolean().optional(),
  focus: z.boolean().optional(),
});
export type EkGitSelectMessage = z.infer<typeof ekGitSelectMessage>;

/**
 * Studio → Site: Werkzeug auf ein Element anwenden.
 *  - `edit` / `done` / `cancel`: Text bearbeiten, übernehmen, verwerfen.
 *  - `hold` / `resume`: gleich bekommt ein Feld des STUDIOS den Fokus – die Sitzung
 *    bleibt offen (die Bridge bestätigt mit `held: true`), bis `resume`, ein
 *    `ek:git-format`, `done` oder `cancel` kommt. Ohne `hold` übernimmt der
 *    Fokusverlust die Änderung.
 *  - `replace`: Bild austauschen (`ek:git-image-pick`); `open`: Link/Button auslösen.
 *  - `up` … `show`: Listeneintrag bzw. Sektion (`ek:git-list-op` / `ek:git-section-op`).
 */
export const ekGitActionMessage = z.object({
  ...base,
  type: z.literal("ek:git-action"),
  id: canvasId,
  action: z.enum([
    "edit", "done", "cancel", "hold", "resume", "replace", "open",
    "up", "down", "duplicate", "remove", "add", "hide", "show",
  ]),
});
export type EkGitActionMessage = z.infer<typeof ekGitActionMessage>;

/**
 * Studio → Site: Listeneintrag bzw. Sektion an eine Stelle verschieben (nullbasiert, nach
 * dem Verschieben) – EINE Operation, ein Undo. Geht, wenn `tools` `move` nennt.
 * `preview: true` verschiebt nichts: die Seite zeichnet nur, wo das Element landen
 * würde (beim Ziehen); `toIndex: null` oder jeder andere Befehl nimmt die Linie weg.
 */
export const ekGitMoveMessage = z.object({
  ...base,
  type: z.literal("ek:git-move"),
  id: canvasId,
  toIndex: z.number().int().nonnegative().max(10_000).nullable(),
  preview: z.boolean().optional(),
});
export type EkGitMoveMessage = z.infer<typeof ekGitMoveMessage>;

/**
 * Studio → Site: nicht gespeicherte TEXTE nach einem Neuladen wieder zeigen. Nur, wo an
 * `loc` genau ein Element noch `oldText` zeigt; die `editId` gilt weiter (Undo per
 * `ek:git-revert`), es folgt keine neue Edit-Meldung. Antwort: `ek:git-restored`.
 */
export const ekGitRestoreMessage = z.object({
  ...base,
  type: z.literal("ek:git-restore"),
  edits: z
    .array(z.object({ editId: z.string().min(1).max(200), loc: z.string().min(1).max(500), oldText: z.string().max(10_000), newText: z.string().max(10_000) }))
    .max(200),
});
export type EkGitRestoreMessage = z.infer<typeof ekGitRestoreMessage>;

/** Site → Studio: diese Edits stehen wieder in der Seite; die übrigen zeigt sie nicht (gespeichert werden sie trotzdem). */
export const ekGitRestoredMessage = z.object({
  ...base,
  type: z.literal("ek:git-restored"),
  edits: z.array(z.object({ editId: z.string().min(1).max(200), target: canvasId })).max(200),
});
export type EkGitRestoredMessage = z.infer<typeof ekGitRestoredMessage>;

/** Studio → Site: Formatierung in der laufenden Sitzung (nur formatierter Text). `value` = Linkziel, leer entfernt den Link. */
export const ekGitFormatMessage = z.object({
  ...base,
  type: z.literal("ek:git-format"),
  command: z.enum(["bold", "italic", "link", "list", "clear"]),
  value: z.string().max(2000).optional(),
});
export type EkGitFormatMessage = z.infer<typeof ekGitFormatMessage>;

/**
 * Studio → Site: Text eines Elements ersetzen (KI-Vorschlag). Wirkt wie getippt:
 * ohne laufende Sitzung folgt ein `ek:git-text-edit` (Undo: `ek:git-revert`), in
 * einer laufenden Sitzung gehört es zu deren Undo-Verlauf. Nie HTML.
 */
export const ekGitSetTextMessage = z.object({
  ...base,
  type: z.literal("ek:git-set-text"),
  id: canvasId,
  text: z.string().max(10_000),
});
export type EkGitSetTextMessage = z.infer<typeof ekGitSetTextMessage>;

const property = z.enum(["href", "alt"]);

/**
 * Studio → Site: Linkziel (`href`) oder Alt-Text (`alt`) ersetzen – des Links um das
 * Element bzw. des Bilds selbst. Geht nur, wenn `link.locked` bzw. `image.altLocked`
 * `null` ist; sonst und bei unsicherem Ziel folgt ein Hinweis (`not_available`,
 * `link_unsafe`) statt einer Änderung. Leerer Alt-Text = dekoratives Bild.
 */
export const ekGitSetPropertyMessage = z.object({
  ...base,
  type: z.literal("ek:git-set-property"),
  id: canvasId,
  prop: property,
  value: z.string().max(2000),
});
export type EkGitSetPropertyMessage = z.infer<typeof ekGitSetPropertyMessage>;

/**
 * Site → Studio: Linkziel oder Alt-Text wurde geändert (Undo: `ek:git-revert`).
 * `loc`/`tag` gehören zum Link (`data-ek-loc`, ohne eigenen Text `data-ek-href`)
 * bzw. Bild, `target` ist das ausgewählte Element. `near`: Text des Links bzw.
 * Adresse des Bilds im Original – benennt den Eintrag, wenn der Wert aus Daten kommt.
 */
export const ekGitPropertyEditMessage = z.object({
  ...base,
  type: z.literal("ek:git-property-edit"),
  editId: z.string().min(1).max(200),
  target: canvasId,
  prop: property,
  loc: z.string().max(500),
  pathname: z.string(),
  tag: z.string().max(40),
  oldValue: z.string().max(2000),
  newValue: z.string().max(2000),
  near: z.string().max(300),
});
export type EkGitPropertyEditMessage = z.infer<typeof ekGitPropertyEditMessage>;

/**
 * Studio → Site: Text nur ZEIGEN (KI-Vorschlag vergleichen), `null` = wieder der eigene.
 * Keine Änderung: nichts wird gemeldet, und jede andere Aktion beendet die Vorschau.
 */
export const ekGitPreviewTextMessage = z.object({
  ...base,
  type: z.literal("ek:git-preview-text"),
  id: canvasId,
  text: z.string().max(10_000).nullable(),
});
export type EkGitPreviewTextMessage = z.infer<typeof ekGitPreviewTextMessage>;

/** Studio → Site: Seitenstruktur erfragen (Antwort: `ek:git-outline`). */
export const ekGitGetOutlineMessage = z.object({
  ...base,
  type: z.literal("ek:git-get-outline"),
});
export type EkGitGetOutlineMessage = z.infer<typeof ekGitGetOutlineMessage>;

/** CSS-Pixel im Viewport der SEITE (`getBoundingClientRect`); bei gedrehten Elementen deren Hüllkasten. */
const canvasRect = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite(),
  h: z.number().finite(),
});
export type EkGitCanvasRect = z.infer<typeof canvasRect>;

/**
 * Wo Linkziel bzw. Alt-Text im Quelltext stehen – dieselben Angaben wie in
 * `ek:git-property-edit`. Damit fragt das Studio vor der Eingabe nach, ob sich
 * die Stelle ändern lässt. Nur bei `selected` und nur, wenn nichts gesperrt ist.
 */
const propertySource = z.object({ loc: z.string().max(500), pathname: z.string().max(2000), tag: z.string().max(40), near: z.string().max(300) });

const canvasNode = z.object({
  /** Gilt für einen Seiten-Load. */
  id: canvasId,
  /** `text`, `rich`, `image`, `item`, `section`. */
  kind: canvasCode,
  tag: z.string().max(40),
  /** Lesbarer Name aus der Seite (Text, Überschrift, Alt-Text); kann leer sein. */
  label: z.string().max(80),
  rect: canvasRect,
  /** Auswählbare Vorfahren, innerster zuerst. */
  ancestors: z.array(z.object({ id: canvasId, kind: canvasCode, label: z.string().max(80) })).max(12),
  /** `ek:git-action`-Werte, die jetzt gehen, dazu `set_text` und (bei `rich`) `bold`, `italic`, `link`, `list`, `clear`. */
  tools: z.array(canvasCode).max(20),
  locked: canvasCode.nullable(),
  /** Quelltext-Position (`data-ek-loc`). Nur Agenturen zeigen. */
  loc: z.string().max(500).optional(),
  /** `item` und `section`: liegen die Geschwister neben- oder untereinander? */
  direction: z.enum(["row", "column"]).optional(),
  /** `item` und `section`: nullbasierte Stelle unter den Geschwistern und deren Anzahl, samt offener Änderungen. */
  index: z.number().int().nonnegative().max(10_000).optional(),
  count: z.number().int().positive().max(10_000).optional(),
  /** (Teil eines) Eintrags, den es nur in der Vorschau gibt: neu oder dupliziert, noch nicht gespeichert. */
  unsaved: z.literal(true).optional(),
  /** Nur `selected`: gerenderte Farben (CSS-Werte), damit sich ein Werkzeug vom Untergrund abhebt. */
  colors: z.object({ text: z.string().max(100), background: z.string().max(100) }).optional(),
  /** Aktueller Text (Whitespace normalisiert); fehlt, wenn er länger als 10 000 Zeichen ist. */
  text: z.string().max(10_000).optional(),
  /** Ziel des Links, der das Element umschließt oder selbst einer ist. */
  link: z.object({ href: z.string().max(2000), locked: canvasCode.nullable(), source: propertySource.optional() }).optional(),
  image: z.object({ src: z.string().max(2000), alt: z.string().max(2000), altLocked: canvasCode.nullable(), source: propertySource.optional() }).optional(),
});
export type EkGitCanvasNode = z.infer<typeof canvasNode>;

/** Site → Studio: was unter dem Zeiger liegt und was ausgewählt ist. Jede Nachricht ersetzt die vorherige. */
export const ekGitSelectionMessage = z.object({
  ...base,
  type: z.literal("ek:git-selection"),
  hover: canvasNode.nullable(),
  selected: canvasNode.nullable(),
  /** Ist `selected` Text oder Bild: der nächste Eintrag darum, den man verschieben oder ergänzen kann. */
  item: canvasNode.optional(),
  /** `selected` wird gerade bearbeitet. */
  editing: z.boolean(),
  /** Nur bei `editing`: der Text unterscheidet sich vom Stand vor der Sitzung. Ein bloßer Klick ist noch keine Änderung. */
  dirty: z.boolean().optional(),
  held: z.boolean(),
  /** Nur bei laufender Sitzung in formatiertem Text. `link` = Ziel an der Cursorposition. */
  format: z
    .object({ bold: z.boolean(), italic: z.boolean(), list: z.boolean(), link: z.string().max(2000).nullable() })
    .optional(),
  /** In der Seite steht gerade die Vorschau aus `ek:git-preview-text`; `text` bleibt der echte. */
  previewing: z.boolean().optional(),
  /** Die Seite wird gerade benutzt, nicht bearbeitet (`use`). */
  using: z.boolean().optional(),
  /** Einmaliger Hinweis zum letzten Befehl (`link_unsafe`, `link_needs_selection`, `composing`, `unreadable`, …). */
  message: canvasCode.optional(),
});
export type EkGitSelectionMessage = z.infer<typeof ekGitSelectionMessage>;

/**
 * Site → Studio: Lage von Hover und Auswahl. `moving: true` kommt einmal, sobald
 * gescrollt oder die Größe geändert wird (Werkzeuge ausblenden), `moving: false`
 * mit den endgültigen Rechtecken, wenn die Seite wieder steht.
 *
 * Nur dann auch `lines` (Textzeilen der Auswahl bzw. das Bild) und `nearby`
 * (Textzeilen, Bedienelemente und Bilder im sichtbaren Bereich): Werkzeuge sollen
 * sie nicht verdecken. ZEILEN statt Blöcke – eine kurze Zeile lässt Platz neben sich.
 * Ebenso `list` bei Eintrag und Sektion (auch für `item` der Auswahl): Fläche aller Geschwister und deren Rechtecke
 * in Reihenfolge – daraus errechnet das Studio beim Ziehen die Zielstelle.
 *
 * `caret`: Cursor der laufenden Sitzung; eine Meldung ohne `lines`/`nearby`/`list` lässt
 * deren letzten Stand gelten. `marked`: Lage der Elemente aus `ek:git-canvas.marked`.
 */
export const ekGitGeometryMessage = z.object({
  ...base,
  type: z.literal("ek:git-geometry"),
  moving: z.boolean(),
  viewport: z.object({ w: z.number().finite(), h: z.number().finite() }),
  hover: canvasRect.nullable(),
  selected: canvasRect.nullable(),
  /** Lage von `item` aus `ek:git-selection`. */
  item: canvasRect.optional(),
  lines: z.array(canvasRect).max(100).optional(),
  nearby: z.array(z.object({ kind: canvasCode, rect: canvasRect })).max(300).optional(),
  list: z.object({ area: canvasRect, slots: z.array(canvasRect).max(200) }).optional(),
  caret: canvasRect.optional(),
  marked: z.array(z.object({ id: canvasId, rect: canvasRect })).max(100).optional(),
});
export type EkGitGeometryMessage = z.infer<typeof ekGitGeometryMessage>;

/** Site → Studio: Aufbau der Seite – nach dem Einschalten, nach einer Navigation und auf `ek:git-get-outline`. */
export const ekGitOutlineMessage = z.object({
  ...base,
  type: z.literal("ek:git-outline"),
  pathname: z.string().max(2000),
  sections: z
    .array(
      z.object({
        id: canvasId,
        tag: z.string().max(40),
        /** Überschrift, `aria-label` oder `id` der Sektion; leer, wenn die Seite keinen Namen hergibt. */
        label: z.string().max(80),
        hidden: z.boolean(),
        tools: z.array(canvasCode).max(20),
        locked: canvasCode.nullable(),
      }),
    )
    .max(100),
  headings: z
    .array(z.object({ id: canvasId, level: z.number().int().min(1).max(6), text: z.string().max(80), section: canvasId.nullable() }))
    .max(200),
  /** Texte und Bilder in Seitenreihenfolge, auch gesperrte (mit Grund). */
  elements: z
    .array(z.object({ id: canvasId, kind: canvasCode, label: z.string().max(80), section: canvasId.nullable(), locked: canvasCode.nullable() }))
    .max(500),
  /** Eine Obergrenze hat gegriffen. */
  truncated: z.boolean(),
});
export type EkGitOutlineMessage = z.infer<typeof ekGitOutlineMessage>;

/**
 * Site → Studio: Tastenkürzel, während die SEITE den Fokus hat (das Studio sähe die
 * Taste sonst nie): `save`, `undo`, `redo`, `menu`, `reveal`, `link`, `tools`.
 * Die Seite kann das vortäuschen: nur umkehrbare, sichtbare Dinge darauf tun –
 * nie speichern oder veröffentlichen, höchstens dorthin führen.
 */
export const ekGitShortcutMessage = z.object({
  ...base,
  type: z.literal("ek:git-shortcut"),
  shortcut: canvasCode,
  /** Nur bei `shortcut: "key"`: die Kombination aus `ek:git-canvas.keys`. */
  key: z.string().max(40).optional(),
});
export type EkGitShortcutMessage = z.infer<typeof ekGitShortcutMessage>;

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
  ekGitReapplyMessage,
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
  ekGitCanvasMessage,
  ekGitSelectMessage,
  ekGitActionMessage,
  ekGitMoveMessage,
  ekGitRestoreMessage,
  ekGitRestoredMessage,
  ekGitFormatMessage,
  ekGitSetTextMessage,
  ekGitSetPropertyMessage,
  ekGitPropertyEditMessage,
  ekGitGetOutlineMessage,
  ekGitSelectionMessage,
  ekGitGeometryMessage,
  ekGitOutlineMessage,
  ekGitPreviewTextMessage,
  ekGitShortcutMessage,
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
