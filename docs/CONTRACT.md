# Editkraft Contract (`@editkraft/schema`)

> **Scope:** the block-tree part of this contract belongs to **classic mode**
> (legacy, supported for existing sites). The `ek:git-*` messages of git mode
> are documented in English in [`GIT-MODE.md`](GIT-MODE.md#message-protocol).

Die verbindliche Schnittstelle zwischen Renderer (`@editkraft/react`), CLI
(`editkraft`) **und dem Studio** (Nachbar-Repo `editkraft-studio`). Nur diese
Datei und `DECISIONS.md` sind für das Studio-Team maßgeblich.

`@editkraft/schema` ist Zod-first, dependency-arm (nur Zod) und ohne
React-/Next-Bezug. Typen werden per `z.infer` abgeleitet.

## Blocktree-Format

Inhalt von `ek_page_versions.content` (JSONB):

```ts
type Block = {
  id: string;          // nanoid, stabil über Edits hinweg
  type: string;        // Key in der Block-Registry des Kundenprojekts
  props: Record<string, unknown>;  // gegen das Zod-Schema des Blocks validiert
  children?: Block[];  // nur bei Blöcken mit Slots
};

type PageContent = {
  schemaVersion: string;  // SemVer des @editkraft/schema, das den Tree schrieb
  blocks: Block[];
};
```

Zod-Schemas: `blockSchema`, `pageContentSchema`. Helper: `emptyPageContent()`.

## Feld-Primitives

Zod-Schemas mit angehängten Metadaten, aus denen das Studio Eingabemasken
generiert. Der Renderer nutzt die Zod-Seite zur Validierung; das Studio liest die
Metadaten über `getFieldMeta(schema)`. Metadaten überleben `.optional()`,
`.nullable()` und `.default()`, **nicht** `.describe()` – Labels kommen aus der
Primitive-Konfiguration.

| Primitive | Wert-Typ | Metadaten (`kind` + Config) |
| --- | --- | --- |
| `ekText({ label?, multiline? })` | `string` | `text` |
| `ekRichText({ label? })` | `string` (sanitisiertes HTML, siehe `sanitizeRichText`) | `richText` |
| `ekImage({ label? })` | `EkImageValue` (`assetId`, `alt?`, `url?`, `width?`, `height?`) | `image` |
| `ekLink({ label? })` | `EkLinkValue` (`href`, `label?`, `external?`) | `link` |
| `ekColor({ label? })` | `string` (Hex `#rrggbb` oder Token) | `color` |
| `ekList(item, { label? })` | `item[]` | `list` (+ `item`-Metadaten) |
| `ekReference({ to, label? })` | `EkReferenceValue` (`id`) | `reference` (+ `to`) |

`getFieldMeta`, `isEkField` sowie die Wert-Schemas `ekImageValue`,
`ekLinkValue`, `ekReferenceValue` sind exportiert.

**Rich-Text-Format:** `ekRichText` speichert ein sanitisiertes HTML-Subset. Die
Allowlist (`RICH_TEXT_ALLOWLIST`: `strong`, `em`, `a[href]`) und die reine Funktion
`sanitizeRichText(html)` sind exportiert; Renderer (Ausgabe) und Inline-Editor
(Eingabe) nutzen denselben Sanitizer. `renderBlocks`/`EditkraftPage` sanitisieren
`richText`-Props automatisch zentral vor der Übergabe an die Block-Komponente –
Block-Autoren bekommen sicheren Output, ohne selbst `sanitizeRichText` aufrufen zu
müssen. `data-ek-field="<key>"` am DOM-Element bindet es an sein Feld und macht es
im Studio direkt editierbar.

## Block-Definition

```ts
const hero = defineBlock({
  type: 'Hero',
  label: 'Hero-Bereich',                 // Anzeige im Studio
  slots: [],                             // benannte children-Slots, z. B. ['columns']
  schema: z.object({
    headline: ekText({ label: 'Überschrift' }),
    image: ekImage(),
    cta: ekLink().optional(),
  }),
});
```

`defineBlock` validiert, dass **jedes** Feld ein Editkraft-Primitive ist, und
leitet `fields: BlockFieldDescriptor[]` ab (serialisierbar, für das Studio):
`{ key, kind, label?, optional, … }`. `validateBlockProps(def, props)` prüft
props gegen das Zod-Schema.

## Globals-Definition (Site-Globals)

```ts
const globals = defineGlobals({
  schema: z.object({
    phone: ekText({ label: 'Telefon' }),
    claim: ekText({ label: 'Claim' }).optional(),
  }),
});
```

Site-weite Inhalte (Kontaktdaten, Claim, …), gespeichert in `ek_globals`
(eine Zeile, `draft`/`published`). `defineGlobals` validiert wie `defineBlock`,
dass jedes Feld ein Editkraft-Primitive ist, und leitet
`fields: GlobalsFieldDescriptor[]` ab (identische Form wie
`BlockFieldDescriptor`). `validateGlobals(def, values)` prüft Werte gegen das
Zod-Schema. Gerendert werden Globals über die `globals`-Prop des Renderers
(`renderBlocks`/`EditkraftPage`), editierbar macht sie die Preview über
`data-ek-global="<key>"`-Elemente (kind `text`/`richText`).

## DB-Rows (Kunden-Supabase, Prefix `ek_`)

Zod-Schemas: `ekPageRowSchema`, `ekPageVersionRowSchema`, `ekAssetRowSchema`,
`ekGlobalsRowSchema` (Einzelzeile `id = 1`, `draft`/`published` jsonb — `draft`
ist per Spalten-GRANT nie öffentlich lesbar, siehe ADR-019).
Enum `pageStatusSchema` (`draft` | `published`), `pageMetaSchema` (offen, für
SEO). Asset-Bucket: `EK_ASSETS_BUCKET = "ek-assets"`. Die konkreten Tabellen legt
das CLI in Meilenstein 2 an.

## Versionierung

- `SCHEMA_VERSION` – Version des Blockbaum-**Formats** (aktuell `0.1.0`), bewusst
  NICHT die npm-Paketversion. Wird in jeden gespeicherten Baum und in
  `ek_page_versions.schema_version` gestempelt; ändert sich nur bei einer
  Format-Änderung (additive Paket-Releases lassen sie unverändert). Per Test
  gepinnt; muss in der Major der Paketversion bleiben.
- `satisfies(version, range)` / `isCompatible(writtenVersion, supportedRange)` –
  SemVer-Range-Prüfung (unterstützt `^`, `~`, Wildcards, Komparatoren, `||`).
- `majorOf(version)`.
- `migrateContent(content, to?)` + `registerMigration(...)` – Migrations-Gerüst.
  Gleiche Major → nur neu gestempelt; Major-Sprung ohne registrierte Migration
  wirft mit Handlungsanweisung.

**Breaking-Change-Regel:** Alles, was einen existierenden Blocktree ungültig
macht oder das Verhalten der Primitives ändert, ist ein **Major-Release**. Das
Studio deklariert `supportedSchemaVersions` als Range und prüft eingehende
`schemaVersion` mit `isCompatible`.

## postMessage-Protokoll (Preview ⇄ Studio)

Jede Nachricht trägt `channel: "editkraft"` und `v: PROTOCOL_VERSION`.

| Type | Richtung | Payload |
| --- | --- | --- |
| `ek:ready` | Preview → Studio | `schemaVersion` |
| `ek:select` | beide | `blockId` |
| `ek:update` | beide | `blockId`, `props` (Studio setzt / Preview meldet Inline-Edit) |
| `ek:focus-field` | Preview → Studio | `blockId`, `fieldKey` (Feld fokussiert / Bild-Klick) |
| `ek:tree` | Preview → Studio | `content: PageContent` |
| `ek:globals` | Preview → Studio | `fields: GlobalsFieldDescriptor[]`, `values` (Draft-Werte; nur wenn das Projekt Globals konfiguriert) |
| `ek:global-update` | beide | `values` (Patch, analog `ek:update.props`) |

- `createMessage(type, payload)` baut eine gültige Nachricht.
- `parseMessage(data)` validiert und gibt die typisierte Nachricht **oder `null`**
  zurück (fremde/ungültige Messages werfen nie).
- `isAllowedOrigin(origin, allowed)` – Pflicht-Origin-Check beim Empfänger; die
  erlaubte Studio-Origin kommt aus der ENV des Kundenprojekts. Das Protokoll
  allein authentifiziert nicht.

## Lokale Entwicklung gegen das Studio (`link:`-Workflow)

Zum gemeinsamen Iterieren am Contract kann das Studio-Repo `@editkraft/schema`
lokal verlinken:

```jsonc
// editkraft.studio: apps/studio/package.json (NUR lokal!)
"@editkraft/schema": "link:../../editkraft.public/packages/schema"
```

> Die lokalen Repos liegen als `editkraft.public/` und `editkraft.studio/`
> nebeneinander.

**Warnung:** `link:` darf **nie** auf `main` des Studio-Repos landen – dort steht
immer eine gepinnte npm-Version. Vor dem Commit im Studio auf die reguläre
Dependency zurückstellen.
