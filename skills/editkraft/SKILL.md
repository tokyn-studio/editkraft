---
name: editkraft
description: Use when a Next.js site should become editable for a client with editkraft. Git mode (default for new sites) – add the two-line setup (withEditkraftSource in the Next config, EditkraftSourceBridge in the root layout) and write JSX so that text and images stay click-editable. Classic mode (legacy, existing Supabase-based sites) – convert component props into Editkraft field primitives, write defineBlock, add data-ek-field, register the block, handle schema migrations.
---

# editkraft

editkraft has two modes. **Pick git mode unless the project already uses
classic mode** (it then has `editkraft.config.ts`, `blocks/registry.ts` and
`ek_*` tables in Supabase).

| | Git mode (default) | Classic mode (legacy) |
| --- | --- | --- |
| Source of truth | the site's Git repository | the site owner's Supabase |
| Setup | two lines, below | CLI + block refactoring + content migration |
| Use for | every new site | existing classic sites only |

## Git mode: the two-line setup

Goal: the client clicks text and images in a preview in the editkraft Studio;
each save becomes a commit. The site needs exactly this (Next.js App Router):

```bash
npm i @editkraft/react   # in the Next app's own package.json
```

**1. Next config** — wrap whatever is exported today, as the OUTERMOST wrapper:

```ts
// next.config.ts (same for .mjs / .js)
import { withEditkraftSource } from "@editkraft/react/source/next";

export default withEditkraftSource(nextConfig);
// with other helpers: withEditkraftSource(withNextIntl(nextConfig))
// CommonJS: const { withEditkraftSource } = require("@editkraft/react/source/next");
//           module.exports = withEditkraftSource(nextConfig);
```

**2. Root layout** — last child of `<body>`:

```tsx
// app/layout.tsx
import { EditkraftSourceBridge } from "@editkraft/react/source";

<body>
  {children}
  <EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
</body>
```

Rules for the setup:

- Do **not** add env variables, API routes, a database or a config file — none
  are needed. On Vercel, annotation switches on for preview deployments by
  itself (`VERCEL_ENV=preview`). Only on other hosts set `EDITKRAFT_SOURCE=1`
  for the preview/draft build. Never set it for production.
- Do **not** write `data-ek-loc`, `data-ek-rich` or `data-ek-mixed` by hand;
  the build adds them.
- `studioOrigins` are exact origins: no trailing slash, no wildcard.
- Monorepo with the app in a subfolder:
  `withEditkraftSource(nextConfig, { root: "../.." })` (the repository root).
- The edits can also be computed with `planSetupEdits` from
  `@editkraft/react/source/setup`; it is idempotent and reports `manual` for
  file shapes it does not recognise.
- Verify: `EDITKRAFT_SOURCE=1 npx next build` succeeds and the HTML contains
  `data-ek-loc`; a plain `npx next build` contains none.

### Writing JSX that stays editable

Only lowercase host elements, `<Link>` and `<img>`/`<Image>` are annotated, and
a text is editable when it is the direct child of such an element.

```tsx
// editable
<h1>Welcome to Müller Bau</h1>
<p>{t("hero.intro")}</p>
<Image src="/team.jpg" alt="Our team" width={800} height={600} />

// NOT editable – text is assembled from parts
<p>© {year} {company}</p>
// better: keep the literal in its own element
<p>© {year} <span>Müller Bau GmbH</span></p>

// Editable as formatted text – but only while the HTML sticks to
// p, br, strong/b, em/i, u, a[href], ul/ol/li and attribute-free span.
// Classes, inline styles, headings or images lock the whole block.
<div dangerouslySetInnerHTML={{ __html: html }} />
```

- Prefer writing client-editable text as JSX children of host elements in the
  page/section file. Text passed as a prop to your own component
  (`<Heading title="…" />`) is located in the component file, where it is only
  `{title}` — such edits cannot always be mapped back to the literal.
- Do not split one sentence over several expressions if the client should be
  able to edit it.
- Reference: `docs/GIT-MODE.md` in the editkraft repository
  (https://github.com/tokyn-studio/editkraft/blob/main/docs/GIT-MODE.md).

---

# Classic mode (legacy): Komponenten CMS-fähig machen

> Nur für Projekte, die bereits im Classic-Modus laufen. Für neue Sites gilt
> der Git-Modus oben.

Dieser Skill hilft, bestehende React-Komponenten in einem Next.js-Projekt für das
**Editkraft-Studio** editierbar zu machen. Editkraft rendert Content aus der
Kunden-Supabase über eine **Block-Registry**; das Studio generiert Eingabemasken
aus den **Feld-Primitives** eines Blocks.

## Grundprinzip

Eine Komponente wird zum Block, indem du:
1. ihre **inhaltlichen** Props auf Editkraft-Feld-Primitives abbildest,
2. mit `defineBlock` ein Block-Schema definierst (deutschsprachiges `label`),
3. **jedes editierbare Element mit `data-ek-field="<propName>"` auszeichnest**
   (siehe unten – ohne das Attribut ist der Block im Studio nicht editierbar),
4. Definition + Komponente in `blocks/registry.ts` registrierst.

```ts
import { defineBlock, ekText, ekImage, ekLink } from "@editkraft/schema";

const hero = defineBlock({
  type: "Hero",                     // stabiler Key, wird im Content gespeichert
  label: "Hero-Bereich",            // Anzeige im Studio (Deutsch, für Endkunden)
  schema: z.object({
    headline: ekText({ label: "Überschrift" }),
    image: ekImage({ label: "Bild" }),
    cta: ekLink({ label: "Button" }).optional(),
  }),
});
```

## Feld-Primitives (aus `@editkraft/schema`)

| Primitive | Für | Wert |
| --- | --- | --- |
| `ekText({ label, multiline })` | kurze/lange Texte | `string` |
| `ekRichText({ label })` | formatierter Text | HTML/Markdown-`string` |
| `ekImage({ label })` | Bilder | `{ assetId, alt?, url?, width?, height? }` |
| `ekLink({ label })` | Links/Buttons | `{ href, label?, external? }` |
| `ekSelect({ label, options })` | feste Auswahl (Icon-Key, Variante) | `string` (einer der `options[].value`) |
| `ekColor({ label })` | Farben | Hex oder Token-`string` |
| `ekList(item, { label })` | Wiederholungen | `item[]` |
| `ekReference({ to, label })` | Verweise | `{ id }` |

**Labels immer auf Deutsch** und aus Endkundensicht ("Überschrift", nicht
"headline"). Optionale Felder mit `.optional()`.

## Pflicht: `data-ek-field` an jedem editierbaren Element

Das Studio editiert **ausschließlich inline** in der Vorschau – es gibt kein
Seitenpanel mit Formularfeldern. Ein Element wird nur editierbar, wenn es
`data-ek-field` mit dem **Namen der Prop aus dem Schema** trägt:

```tsx
export function Hero({ headline, image, cta }: HeroProps) {
  return (
    <section className="hero">
      <h1 data-ek-field="headline">{headline}</h1>
      <img data-ek-field="image" src={image.url} alt={image.alt ?? ""} />
      {cta ? <a data-ek-field="cta" href={cta.href}>{cta.label}</a> : null}
    </section>
  );
}
```

- Der Wert muss exakt dem Schema-Key entsprechen (`headline`, nicht `Headline`).
- Das Attribut gehört an das Element, das den Wert **direkt** rendert (`<h1>`,
  `<img>`, `<a>`), nicht an einen Wrapper mit weiterem Inhalt.
- Nimmt eine fremde Komponente nur `children`, reiche ein
  `<span data-ek-field="…">{wert}</span>` hinein.
- Ein Block **ohne** `data-ek-field` rendert normal, lässt sich aber nicht
  bearbeiten – der häufigste Fehler bei neuen Blöcken.

## Was gehört NIE ins Schema

- **Logik / Verhalten** (Klick-Handler, Fetching, Bedingungen) – bleibt in der Komponente.
- **Styling-Details** (Klassen, Abstände, Farben, die nicht redaktionell sind) – Design gehört ins Theme, nicht ins CMS.
- **Technische IDs, Feature-Flags, Query-Parameter** – kein editierbarer Content.

Faustregel: Ins Schema kommt nur, was ein Redakteur bewusst ändern können soll.

## Registrieren

```ts
// blocks/registry.ts
import { createRegistry } from "@editkraft/react";
import { Hero } from "./Hero";

export const registry = createRegistry([
  { definition: hero, component: Hero },
]);
```

`createRegistry` prüft, dass jeder Typ Definition (mit Schema) UND Komponente hat.

## Schema-Migration bei Komponenten-Umbau

**Regel:** Ändert ein Umbau ein bestehendes Feld so, dass alte Blocktrees ungültig
würden (Feld umbenannt, Typ geändert, Pflicht statt optional), ist das ein
**Breaking Change** → neuer **Major-Release** von `@editkraft/schema` und eine
Migration mit `registerMigration`.

Rückwärtskompatible Ergänzungen (neues optionales Feld) sind ein **Minor** – kein
Migrationsbedarf, weil bestehende Trees gültig bleiben.

```ts
import { registerMigration } from "@editkraft/schema";

// Beispiel: Feld "subtitle" (string) → "subline" (RichText) in v2
registerMigration({
  from: "1.4.2",
  to: "2.0.0",
  migrate: (content) => ({
    ...content,
    blocks: content.blocks.map((b) =>
      b.type === "Hero" && "subtitle" in b.props
        ? { ...b, props: { ...b.props, subline: b.props.subtitle, subtitle: undefined } }
        : b,
    ),
  }),
});
```

---

## Beispiel 1 – Statische Hero-Komponente CMS-fähig machen

### Vorher (hartcodierter Content)

```tsx
export function Hero() {
  return (
    <section className="hero">
      <h1>Willkommen bei Müller Bau</h1>
      <p>Ihr Partner für Neubau und Sanierung seit 1987.</p>
      <a href="/kontakt" className="btn">Kontakt aufnehmen</a>
    </section>
  );
}
```

### Nachher (Block-Definition + Komponente)

```tsx
// blocks/Hero.tsx
import type { EkLinkValue } from "@editkraft/schema";

export function Hero({
  headline,
  subline,
  cta,
}: {
  headline: string;
  subline?: string;
  cta?: EkLinkValue;
}) {
  return (
    <section className="hero">
      <h1 data-ek-field="headline">{headline}</h1>
      {subline ? <p data-ek-field="subline">{subline}</p> : null}
      {cta ? (
        <a data-ek-field="cta" href={cta.href} className="btn">
          {cta.label ?? cta.href}
        </a>
      ) : null}
    </section>
  );
}
```

```ts
// blocks/registry.ts (Ausschnitt)
import { defineBlock, ekText, ekLink } from "@editkraft/schema";
import { z } from "zod";
import { Hero } from "./Hero";

const heroBlock = defineBlock({
  type: "Hero",
  label: "Hero-Bereich",
  schema: z.object({
    headline: ekText({ label: "Überschrift" }),
    subline: ekText({ label: "Unterzeile", multiline: true }).optional(),
    cta: ekLink({ label: "Button" }).optional(),
  }),
});
```

Beachte: Die CSS-Klasse `hero` und `btn` bleiben in der Komponente (Styling,
kein Content). Nur Text und Link werden editierbar – jeweils über
`data-ek-field` mit dem Prop-Namen.

---

## Beispiel 2 – Wiederholungen mit `ekList` und ein Bild

### Vorher

```tsx
export function Leistungen() {
  const items = [
    { titel: "Neubau", text: "Schlüsselfertige Häuser." },
    { titel: "Sanierung", text: "Altbau modernisieren." },
  ];
  return (
    <ul>
      {items.map((i) => (
        <li key={i.titel}><h3>{i.titel}</h3><p>{i.text}</p></li>
      ))}
    </ul>
  );
}
```

Das Array `items` ist redaktioneller Content und gehört ins Schema – als Liste
von Objekten. `ekList` nimmt ein Primitive pro Feld; für Objekt-Einträge
modellierst du die Felder als separate Listen oder – gängiger – als eigenen
**Kind-Block** über Slots. Für einfache Fälle nutzt du parallele Listen bzw.
einen dedizierten `LeistungsItem`-Block.

### Nachher (mit Kind-Blöcken über einen Slot)

```ts
// Container-Block mit Slot "items"
const leistungen = defineBlock({
  type: "Leistungen",
  label: "Leistungsliste",
  slots: ["items"],
  schema: z.object({
    ueberschrift: ekText({ label: "Überschrift" }).optional(),
  }),
});

// Kind-Block je Eintrag
const leistungsItem = defineBlock({
  type: "LeistungsItem",
  label: "Leistung",
  schema: z.object({
    titel: ekText({ label: "Titel" }),
    text: ekText({ label: "Beschreibung", multiline: true }),
    icon: ekImage({ label: "Icon" }).optional(),
  }),
});
```

```tsx
// blocks/Leistungen.tsx – der Container rendert seine children (Slot "items")
export function Leistungen({
  ueberschrift,
  children,
}: {
  ueberschrift?: string;
  children?: React.ReactNode;
}) {
  return (
    <section>
      {ueberschrift ? <h2 data-ek-field="ueberschrift">{ueberschrift}</h2> : null}
      <ul>{children}</ul>
    </section>
  );
}
```

So kann der Redakteur im Studio beliebig viele `LeistungsItem`-Blöcke in den
Slot legen. Für ein einzelnes optionales Bild pro Item nutzt du `ekImage` direkt
im Item-Schema (siehe oben).

---

## Checkliste

- [ ] Nur redaktionellen Content ins Schema, nie Logik/Styling.
- [ ] Deutsche `label`s aus Endkundensicht.
- [ ] Optionales mit `.optional()`.
- [ ] Wiederholungen als `ekList` oder Kind-Blöcke über Slots.
- [ ] Jedes editierbare Element trägt `data-ek-field="<propName>"`.
- [ ] Block in `blocks/registry.ts` registriert.
- [ ] Breaking-Change am Schema → Major + `registerMigration`.
- [ ] `npx editkraft doctor` läuft grün.
