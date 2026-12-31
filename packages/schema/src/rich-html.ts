/**
 * Strikter Validator für formatierten Text im Git-Modus (`ek:git-rich-edit`).
 *
 * Anders als `sanitizeRichText` (Classic, repariert und baut neu auf) wird hier
 * NICHTS repariert: der String ist entweder bereits kanonisch und vollständig
 * innerhalb der Allowlist – oder er wird abgelehnt. Bridge (Client) und Studio
 * (Server, Node ohne DOM) prüfen `newHtml` mit DERSELBEN Funktion, deshalb ein
 * kleiner, dependency-freier Tokenizer statt DOMParser.
 *
 * Kanonische Form:
 * - Tags kleingeschrieben, exakt `<tag>` / `</tag>`, `<br>` ohne Schließtag,
 *   kein Whitespace und kein `/` im Tag;
 * - einziges Attribut: `<a href="…">` (genau ein Leerzeichen, doppelte
 *   Anführungszeichen, `href` Pflicht);
 * - Text: `<` und `>` nur als Entity, `&` nur als Zeichenreferenz aus einer
 *   festen Liste (`&amp; &lt; &gt; &quot; &apos; &nbsp;`) oder numerisch auf ein
 *   Nicht-Steuerzeichen;
 * - sauber verschachtelt und vollständig geschlossen.
 */

/** Erlaubte Tags und ihre erlaubten Attribute. Alles andere wird abgelehnt. */
export const RICH_HTML_ALLOWLIST = {
  p: [],
  br: [],
  strong: [],
  b: [],
  em: [],
  i: [],
  u: [],
  a: ["href"],
  ul: [],
  ol: [],
  li: [],
  span: [],
} as const satisfies Record<string, readonly string[]>;

export type RichHtmlTag = keyof typeof RICH_HTML_ALLOWLIST;

export type SanitizeRichHtmlResult = { ok: true; html: string } | { ok: false; reason: string };

/** Obergrenzen: ein formatierter Absatz, kein Dokument. */
const MAX_LENGTH = 100_000;
const MAX_DEPTH = 32;
const MAX_HREF_LENGTH = 2048;

const BLOCK_TAGS = new Set<string>(["p", "ul", "ol"]);
const LIST_TAGS = new Set<string>(["ul", "ol"]);
const INLINE_TAGS = new Set<string>(["strong", "b", "em", "i", "u", "a", "span"]);

// Steuerzeichen, jede Art Leerraum und unsichtbare Formatzeichen – darunter die
// Bidi-Steuerzeichen U+202A–202E, U+2066–2069 und U+061C, die die ANZEIGE einer
// URL umdrehen: in einer URL haben sie nichts verloren und dienen sonst nur dem
// Verschleiern des Schemas oder des Ziels.
const HREF_FORBIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0020\u007f-\u00a0\u061c\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2064\u2066-\u2069\u3000\ufeff"'`<>\\]/;
const HREF_ALLOWED = /^(?:https?:\/\/[^/?#]|mailto:[^/]|tel:[^/]|#|\/(?!\/))/i;

/**
 * Prüft einen (bereits dekodierten) `href`-Wert: nur `http(s)://…`, `mailto:`,
 * `tel:` oder ein relativer Pfad, der mit `/` (nicht `//`) oder `#` beginnt.
 * Kein Leerraum, keine Steuerzeichen, keine Anführungszeichen, kein Backslash.
 */
export function isSafeRichHref(href: string): boolean {
  if (typeof href !== "string" || href.length === 0 || href.length > MAX_HREF_LENGTH) return false;
  if (HREF_FORBIDDEN.test(href)) return false;
  return HREF_ALLOWED.test(href);
}

// Benannte Entities: nur diese feste Liste. Alles andere wird abgelehnt – auch
// "unbekannte" Namen wie `&notanentity;`, denn Browser wenden dort die
// Legacy-Präfix-Entities an (`&not` → ¬) und zeigen anderen Text als geprüft.
const NAMED_ENTITIES = new Set(["amp", "lt", "gt", "quot", "apos", "nbsp"]);
const ENTITY = /^&(?:([a-zA-Z][a-zA-Z0-9]{0,31})|#([0-9]{1,7})|#[xX]([0-9a-fA-F]{1,6}));/;

/** Numerische Referenz: nur echte Zeichen – keine Steuerzeichen (C0/C1, DEL),
 *  keine Surrogate, keine Nichtzeichen, nichts jenseits von U+10FFFF. Der
 *  HTML-Parser würde solche Referenzen umdeuten (`&#0;` → U+FFFD, `&#128;` → €). */
function isTextCodePoint(code: number): boolean {
  if (!Number.isInteger(code) || code < 0x20 || code > 0x10ffff) return false;
  if (code >= 0x7f && code <= 0x9f) return false;
  if (code >= 0xd800 && code <= 0xdfff) return false;
  if (code >= 0xfdd0 && code <= 0xfdef) return false;
  return (code & 0xfffe) !== 0xfffe;
}

/** Beginnt `text` mit einer erlaubten Zeichenreferenz? */
function isAllowedEntity(text: string): boolean {
  const match = ENTITY.exec(text);
  if (!match) return false;
  if (match[1] !== undefined) return NAMED_ENTITIES.has(match[1]);
  return isTextCodePoint(match[2] !== undefined ? Number.parseInt(match[2], 10) : Number.parseInt(match[3]!, 16));
}

/** Text zwischen zwei Tags: liefert einen Ablehnungsgrund oder null. */
function checkText(text: string): string | null {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === ">") return 'unescaped ">" in text';
    if (ch === "&" && !isAllowedEntity(text.slice(i, i + 40))) {
      return 'unescaped "&" or disallowed character reference in text';
    }
  }
  return null;
}

/** Dekodiert den Attributwert. Erlaubt ist ausschließlich `&amp;` – jede andere
 *  Entity (`&#x61;`, `&Tab;`, `&colon;` …) könnte ein Schema verschleiern. */
function decodeHref(raw: string): string | null {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== "&") {
      out += raw[i];
    } else if (raw.startsWith("&amp;", i)) {
      out += "&";
      i += 4;
    } else {
      return null;
    }
  }
  return out;
}

const fail = (reason: string): SanitizeRichHtmlResult => ({ ok: false, reason });

/**
 * Validiert einen HTML-String gegen die Rich-Text-Allowlist des Git-Modus.
 * Gibt bei Erfolg den (unveränderten, kanonischen) String zurück, sonst den
 * Grund der Ablehnung. Wirft nie; läuft ohne DOM.
 */
export function sanitizeRichHtml(html: string): SanitizeRichHtmlResult {
  if (typeof html !== "string") return fail("not a string");
  if (html.length > MAX_LENGTH) return fail("too long");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(html)) return fail("control character");

  const stack: string[] = [];
  let pos = 0;

  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    const text = html.slice(pos, lt === -1 ? html.length : lt);
    if (text !== "") {
      const reason = checkText(text);
      if (reason) return fail(reason);
      const parent = stack[stack.length - 1];
      if (parent && LIST_TAGS.has(parent) && text.trim() !== "") {
        return fail(`text directly inside <${parent}>`);
      }
    }
    if (lt === -1) break;

    const gt = html.indexOf(">", lt);
    if (gt === -1) return fail("unterminated tag");
    const inner = html.slice(lt + 1, gt);

    if (inner.startsWith("/")) {
      const name = inner.slice(1);
      if (!/^[a-z]+$/.test(name) || !Object.hasOwn(RICH_HTML_ALLOWLIST, name) || name === "br") {
        return fail(`disallowed closing tag </${name.slice(0, 20)}>`);
      }
      if (stack.pop() !== name) return fail(`misnested closing tag </${name}>`);
      pos = gt + 1;
      continue;
    }

    const nameMatch = /^[a-z]+/.exec(inner);
    const name = nameMatch?.[0] ?? "";
    if (!name || !Object.hasOwn(RICH_HTML_ALLOWLIST, name)) {
      return fail(`disallowed markup <${inner.slice(0, 20)}>`);
    }
    const rest = inner.slice(name.length);

    if (name === "a") {
      const hrefMatch = /^ href="([^"]*)"$/.exec(rest);
      if (!hrefMatch) return fail('<a> must be exactly <a href="…">');
      const href = decodeHref(hrefMatch[1]!);
      if (href === null) return fail("disallowed entity in href");
      if (!isSafeRichHref(href)) return fail("disallowed link target");
    } else if (rest !== "") {
      return fail(`attributes are not allowed on <${name}>`);
    }

    const parent = stack[stack.length - 1];
    if (name === "li") {
      if (!parent || !LIST_TAGS.has(parent)) return fail("<li> outside of a list");
    } else if (parent && LIST_TAGS.has(parent)) {
      return fail(`<${name}> directly inside <${parent}>`);
    }
    if (BLOCK_TAGS.has(name)) {
      // Der HTML-Parser würde ein offenes <p> schließen bzw. Inline-Elemente umbauen.
      if (stack.includes("p")) return fail(`<${name}> inside <p>`);
      if (parent && INLINE_TAGS.has(parent)) return fail(`<${name}> inside inline formatting`);
    }
    if (name === "a" && stack.includes("a")) return fail("nested links");

    if (name !== "br") {
      if (stack.length >= MAX_DEPTH) return fail("nested too deeply");
      stack.push(name);
    }
    pos = gt + 1;
  }

  if (stack.length > 0) return fail(`unclosed <${stack[stack.length - 1]}>`);
  return { ok: true, html };
}
