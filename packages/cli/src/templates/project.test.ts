import { describe, expect, it } from "vitest";
import { renderRoute } from "./project";

/** Der Rumpf von generateMetadata im gescaffoldeten Render-Route-Template. */
function metadataBody(source: string): string {
  const start = source.indexOf("export async function generateMetadata");
  const end = source.indexOf("export default async function");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("renderRoute — generateMetadata", () => {
  const source = renderRoute();
  const body = metadataBody(source);

  it("fragt ek_pages nicht mehr ungefiltert per maybeSingle ab (PGRST116 bei mehreren Locales)", () => {
    // Regression: `.eq("slug", …).maybeSingle()` ohne Locale-Filter scheitert,
    // sobald ein Slug in 2+ Locales veröffentlicht ist — die Metadaten kamen
    // dann leer zurück.
    expect(body).not.toContain(".maybeSingle()");
    expect(body).not.toContain('.from("ek_pages")');
  });

  it("löst die Seite locale-sicher über loadPublishedPage auf, mit denselben Optionen wie die Seite", () => {
    expect(source).toMatch(/import \{[^}]*\bloadPublishedPage\b[^}]*\} from "@editkraft\/react"/);
    expect(body).toContain("loadPublishedPage(");
    expect(body).toContain("localeOptions(");
    // Der gemeinsame Helper trägt den Locale-Filter und den Fallback …
    const helper = source.slice(source.indexOf("function localeOptions"), source.indexOf("export async function generateMetadata"));
    expect(helper).toContain("locale ? { locale }");
    expect(helper).toContain("defaultLocale: editkraftConfig.defaultLocale");
    // … und die Seite selbst nutzt exakt denselben Helper (gleiche Zeile = gleiche Metadaten).
    const page = source.slice(source.indexOf("export default async function"));
    expect(page).toContain("...localeOptions(");
  });

  it("mappt meta.title, description, ogImage und noindex", () => {
    expect(body).toContain("meta.title");
    expect(body).toContain("page.title");
    expect(body).toContain("meta.description");
    expect(body).toContain("meta.ogImage");
    expect(body).toMatch(/openGraph:[^\n]*images: \[meta\.ogImage\]/);
    expect(body).toContain("meta.noindex");
    expect(body).toMatch(/robots: \{ index: false/);
  });

  it("ein Ladefehler in den Metadaten lässt die Route nicht abstürzen", () => {
    expect(body).toMatch(/try \{[\s\S]*loadPublishedPage\([\s\S]*\} catch/);
  });
});
