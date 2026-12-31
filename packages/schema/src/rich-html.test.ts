import { describe, expect, it } from "vitest";
import { RICH_HTML_ALLOWLIST, isSafeRichHref, sanitizeRichHtml } from "./rich-html";
import { createMessage, parseMessage } from "./protocol";

const ok = (html: string) => expect(sanitizeRichHtml(html)).toEqual({ ok: true, html });
const rejected = (html: string) => {
  const result = sanitizeRichHtml(html);
  expect(result.ok, `should reject: ${JSON.stringify(html)}`).toBe(false);
  if (!result.ok) expect(result.reason).not.toBe("");
};

describe("RICH_HTML_ALLOWLIST", () => {
  it("enthält genau die erlaubten Tags; nur <a> hat ein Attribut (href)", () => {
    expect(Object.keys(RICH_HTML_ALLOWLIST).sort()).toEqual(
      ["a", "b", "br", "em", "i", "li", "ol", "p", "span", "strong", "u", "ul"],
    );
    for (const [tag, attrs] of Object.entries(RICH_HTML_ALLOWLIST)) {
      expect(attrs).toEqual(tag === "a" ? ["href"] : []);
    }
  });
});

describe("sanitizeRichHtml: akzeptiert kanonisches Allowlist-HTML unverändert", () => {
  it.each([
    "",
    "Plain text",
    "Text with <strong>bold</strong>, <b>b</b>, <em>em</em>, <i>i</i> and <u>u</u>",
    "<p>One</p><p>Two</p>",
    "<p>One</p>\n\n  <p>Two<br>lines</p>\n",
    "Line<br>break",
    "<ul><li>One</li><li>Two <strong>bold</strong></li></ul>",
    "<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>",
    "<ol><li>One<ul><li>Nested</li></ul></li></ol>",
    "<ul><li><p>Paragraph in item</p></li></ul>",
    "<span>plain span</span>",
    '<a href="https://example.com/path?a=1&amp;b=2#frag">link</a>',
    '<a href="http://example.com">link</a>',
    '<a href="HTTPS://EXAMPLE.COM">link</a>',
    '<a href="mailto:hi@example.com">mail</a>',
    '<a href="tel:+491701234567">call</a>',
    '<a href="/kontakt">relative</a>',
    '<a href="/">home</a>',
    '<a href="#section">anchor</a>',
    '<p>A <a href="/x"><strong>bold link</strong></a></p>',
    "Tom &amp; Jerry &lt;3 &gt; &nbsp;&#8364;&#x20AC; &quot;q&quot; &apos;a&apos;",
    "&#32;&#x1F642;&#1114109;",
    "Umlaute äöü ß – „Zitat“ 🙂",
  ])("%j", (html) => ok(html));
});

describe("sanitizeRichHtml: lehnt alles außerhalb der Allowlist ab", () => {
  it.each([
    "<script>alert(1)</script>",
    "<style>p{color:red}</style>",
    "<svg><circle/></svg>",
    "<svg onload=alert(1)>",
    "<math><mi>x</mi></math>",
    '<img src="/x.png">',
    '<img src=x onerror=alert(1)>',
    '<iframe src="https://example.com"></iframe>',
    "<h1>Heading</h1>",
    "<h2>Heading</h2>",
    "<div>block</div>",
    "<blockquote>q</blockquote>",
    "<code>c</code>",
    "<s>s</s>",
    "<hr>",
    "<table><tr><td>x</td></tr></table>",
    "<form><input></form>",
    "<object></object>",
    "<embed>",
    "<link>",
    "<meta>",
    "<base>",
    "<font>x</font>",
    "<template>x</template>",
    "<noscript>x</noscript>",
    "<textarea>x</textarea>",
    "<custom-element>x</custom-element>",
    "<pre>x</pre>",
    "<strongx>x</strongx>",
    "<p2>x</p2>",
  ])("Tag: %j", (html) => rejected(html));

  it.each([
    '<p class="lead">x</p>',
    '<p style="color:red">x</p>',
    '<span style="font-weight:bold">x</span>',
    '<span class="x">x</span>',
    '<strong id="a">x</strong>',
    '<p onclick="alert(1)">x</p>',
    '<a href="/x" onclick="alert(1)">x</a>',
    '<a href="/x" target="_blank">x</a>',
    '<a href="/x" rel="noopener">x</a>',
    '<a onclick="alert(1)" href="/x">x</a>',
    '<a href="/x" href="/y">x</a>',
    '<a name="x">x</a>',
    "<a>no href</a>",
    '<a href="">empty</a>',
    '<a title="t">x</a>',
    "<p data-x>x</p>",
    '<li value="3">x</li>',
    '<ol start="3"><li>x</li></ol>',
    '<br class="x">',
  ])("Attribut: %j", (html) => rejected(html));

  it.each([
    "<a href=/x>x</a>",
    "<a href='/x'>x</a>",
    "<a href=`/x`>x</a>",
    '<a  href="/x">x</a>',
    '<a href = "/x">x</a>',
    '<a href="/x" >x</a>',
    '<a\thref="/x">x</a>',
    '<a\nhref="/x">x</a>',
    '<a/href="/x">x</a>',
    '<a HREF="/x">x</a>',
  ])("Attribut-Schreibweise: %j", (html) => rejected(html));

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "JAVASCRIPT:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "java\rscript:alert(1)",
    "\u0001javascript:alert(1)",
    "jav&#x61;script:alert(1)",
    "jav&#97;script:alert(1)",
    "javascript&colon;alert(1)",
    "javascript&#58;alert(1)",
    "java&Tab;script:alert(1)",
    "java&NewLine;script:alert(1)",
    "&#106;avascript:alert(1)",
    "\u200bjavascript:alert(1)",
    "\ufeffjavascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "data:text/html;base64,PHNjcmlwdD4=",
    "DATA:text/html,x",
    "vbscript:msgbox(1)",
    "VbScript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://example.com",
    "blob:https://example.com/x",
    "about:blank",
    "//evil.example/x",
    "/\\evil.example",
    "\\\\evil.example",
    "https:evil.example",
    "https:/evil.example",
    "https://",
    "http:///evil",
    "example.com",
    "relative/path",
    "./x",
    "../x",
    "?q=1",
    "/path with space",
    "/x&quot;onmouseover=&quot;alert(1)",
    "/x&lt;script&gt;",
    "mailto:",
    "tel:",
  ])("href: %j", (href) => {
    rejected(`<a href="${href}">x</a>`);
  });

  it.each([
    "<p>unclosed",
    "<strong>unclosed",
    "<ul><li>unclosed</ul>",
    "closing only</p>",
    "<strong><em>mis</strong>nested</em>",
    "<p><strong>x</p></strong>",
    "<br></br>",
    "</br>",
    "<br/>",
    "<br />",
    "<p/>",
    "<p>x</p >",
    "<p >x</p>",
    "< p>x</p>",
    "<p>x</ p>",
    "<p",
    "<",
    "a < b",
    "a > b",
    "<p>a > b</p>",
    "Tom & Jerry",
    "&",
    "&;",
    "&#;",
    "&#x;",
    // Benannte Entities außerhalb der festen Liste – Browser wenden bei
    // unbekannten Namen Legacy-Präfixe an (`&notanentity;` → "¬anentity;").
    "&notanentity;",
    "&euro;",
    "&copy;",
    "&Amp;",
    "&NBSP;",
    "&a;",
    "<p>&notin;</p>",
    // Numerische Referenzen auf Steuerzeichen, Surrogate, Nichtzeichen, > U+10FFFF.
    "&#0;",
    "&#x0;",
    "&#9;",
    "&#10;",
    "&#31;",
    "&#127;",
    "&#128;",
    "&#x9f;",
    "&#xD800;",
    "&#xDFFF;",
    "&#xFFFE;",
    "&#xFFFF;",
    "&#x1FFFF;",
    "&#xFDD0;",
    "&#x110000;",
    "&#1114112;",
    "&#9999999;",
    "&amp",
    "<li>outside list</li>",
    "<ul>text</ul>",
    "<ul><p>x</p></ul>",
    "<ul><ul><li>x</li></ul></ul>",
    "<p><p>x</p></p>",
    "<p><ul><li>x</li></ul></p>",
    "<p>a<ol><li>x</li></ol></p>",
    "<strong><p>x</p></strong>",
    '<a href="/x"><p>x</p></a>',
    "<span><ul><li>x</li></ul></span>",
    '<a href="/a"><a href="/b">x</a></a>',
    '<a href="/a"><em><a href="/b">x</a></em></a>',
  ])("Struktur: %j", (html) => rejected(html));

  it.each([
    "<!-- comment -->",
    "a<!---->b",
    "<!--><script>alert(1)</script>-->",
    "<![CDATA[x]]>",
    "<![CDATA[<script>alert(1)</script>]]>",
    "<!DOCTYPE html>",
    "<?xml version=\"1.0\"?>",
    "<?php echo 1 ?>",
    "<%= x %>",
  ])("Kommentar/CDATA/Deklaration: %j", (html) => rejected(html));

  it.each([
    "<P>x</P>",
    "<p>x</P>",
    "<STRONG>x</STRONG>",
    "<Br>",
    "<BR>",
    '<A href="/x">x</A>',
    "<SCRIPT>alert(1)</SCRIPT>",
    "<ScRiPt>alert(1)</sCrIpT>",
    "<UL><LI>x</LI></UL>",
  ])("Großschreibung: %j", (html) => rejected(html));

  it.each([
    "a\u0000b",
    "<p>a\u0000</p>",
    "<scr\u0000ipt>alert(1)</script>",
    "<\u0000p>x</p>",
    '<a href="java\u0000script:alert(1)">x</a>',
    '<a href="/x\u0000">x</a>',
    "a\u0008b",
    "a\u001bb",
    "a\u007fb",
  ])("Null-Bytes/Steuerzeichen: %j", (html) => rejected(html));

  it("lehnt Nicht-Strings, Überlänge und zu tiefe Verschachtelung ab", () => {
    expect(sanitizeRichHtml(undefined as unknown as string).ok).toBe(false);
    expect(sanitizeRichHtml(null as unknown as string).ok).toBe(false);
    expect(sanitizeRichHtml(42 as unknown as string).ok).toBe(false);
    expect(sanitizeRichHtml("a".repeat(100_001)).ok).toBe(false);
    ok("a".repeat(100_000));
    rejected("<span>".repeat(33) + "x" + "</span>".repeat(33));
    ok("<span>".repeat(32) + "x" + "</span>".repeat(32));
    rejected(`<a href="/${"x".repeat(2048)}">x</a>`);
  });

  it("nennt einen Grund und wirft nie", () => {
    expect(sanitizeRichHtml("<script>x</script>")).toEqual({
      ok: false,
      reason: "disallowed markup <script>",
    });
    expect(sanitizeRichHtml('<a href="javascript:alert(1)">x</a>')).toEqual({
      ok: false,
      reason: "disallowed link target",
    });
    expect(sanitizeRichHtml("<p>x")).toEqual({ ok: false, reason: "unclosed <p>" });
  });
});

describe("isSafeRichHref", () => {
  it("erlaubt http(s), mailto, tel, /pfad und #anker", () => {
    for (const href of ["https://a.de", "http://a.de/x?y=1&z=2", "mailto:a@b.de", "tel:+49170", "/x", "/", "#a", "#"]) {
      expect(isSafeRichHref(href), href).toBe(true);
    }
  });

  it("lehnt andere Schemata, Leerraum und Verschleierung ab", () => {
    for (const href of [
      "", "javascript:alert(1)", "JaVaScRiPt:alert(1)", " https://a.de", "https://a.de ", "java\tscript:x",
      "data:text/html,x", "vbscript:x", "//a.de", "/\\a.de", "a.de", "https://a.de/\"x", "https://a.de/<x>",
      "https://a.de/\u00a0", "https://a.de/\u2028",
      // Bidi-Steuerzeichen: drehen die Anzeige der URL um.
      "/\u202ax", "/\u202bx", "/\u202cx", "/\u202dx", "/x\u202e", "/\u2066x", "/\u2067x", "/\u2068x", "/x\u2069",
      "https://a.de/\u061c", "https://a.de/\u200e", "https://a.de/\u200f",
    ]) {
      expect(isSafeRichHref(href), JSON.stringify(href)).toBe(false);
    }
    expect(isSafeRichHref(undefined as unknown as string)).toBe(false);
  });
});

describe("ek:git-rich-edit", () => {
  const edit = {
    editId: "e1",
    loc: "components/Hero.tsx:12:8",
    pathname: "/",
    oldHtml: "<p>Old <strong>text</strong></p>",
    newHtml: "<p>New <strong>text</strong></p>",
    oldText: "Old text",
    newText: "New text",
    tag: "div",
  };

  it("läuft durch createMessage + parseMessage (mit und ohne occurrence/context, loc null)", () => {
    expect(parseMessage(createMessage("ek:git-rich-edit", edit))).toEqual({
      channel: "editkraft",
      v: 1,
      type: "ek:git-rich-edit",
      ...edit,
    });
    const full = createMessage("ek:git-rich-edit", {
      ...edit,
      loc: null,
      occurrence: { index: 0, total: 2 },
      context: { before: null, after: "Next" },
    });
    expect(parseMessage(full)).toEqual(full);
  });

  it("lehnt unvollständige Nachrichten ab", () => {
    const env = { channel: "editkraft", v: 1, type: "ek:git-rich-edit" };
    for (const key of Object.keys(edit) as (keyof typeof edit)[]) {
      const partial: Record<string, unknown> = { ...edit };
      delete partial[key];
      expect(parseMessage({ ...env, ...partial }), key).toBeNull();
    }
    expect(parseMessage({ ...env, ...edit, occurrence: { index: 0, total: 0 } })).toBeNull();
  });

  it("formattingChanged ist optional und ein Boolean", () => {
    for (const formattingChanged of [true, false]) {
      const message = createMessage("ek:git-rich-edit", { ...edit, formattingChanged });
      expect(parseMessage(message)).toEqual(message);
    }
    const env = { channel: "editkraft", v: 1, type: "ek:git-rich-edit" };
    expect(parseMessage({ ...env, ...edit, formattingChanged: "no" })).toBeNull();
    expect(parseMessage({ ...env, ...edit, formattingChanged: null })).toBeNull();
  });
});
