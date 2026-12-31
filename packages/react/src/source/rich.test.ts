import { describe, expect, it } from "vitest";
import { sanitizeRichHtml } from "@editkraft/schema";
import { canHoldBlocks, normalizeRich, richConforms, richStructure, serializeRich } from "./rich";

function host(html: string, tag = "div"): HTMLElement {
  const el = document.createElement(tag);
  el.innerHTML = html;
  return el;
}

/** Normalisiert so, als wäre `edited` aus dem Inhalt `original` entstanden. */
function normalized(edited: string, options: Partial<Parameters<typeof normalizeRich>[1]> = {}): string {
  const el = host(edited);
  el.replaceChildren(
    ...normalizeRich(el, { paragraphs: false, keepB: false, keepI: false, original: new WeakSet(), ...options }),
  );
  return serializeRich(el);
}

describe("serializeRich", () => {
  it("gibt konformes Markup unverändert aus (inkl. Whitespace und Entities)", () => {
    for (const html of [
      "Plain",
      "<p>One</p>\n  <p>Two<br>lines</p>\n",
      'A <a href="/x?a=1&amp;b=2">link</a> &amp; <strong>bold</strong> &lt;tag&gt;',
      "Preis:&nbsp;49&nbsp;€",
      "<ul>\n <li>a</li>\n <li><em>b</em></li>\n</ul>",
    ]) {
      expect(serializeRich(host(html))).toBe(html);
    }
  });

  it("escaped Text und Attribute selbst und lässt fremde Attribute/Tags/Kommentare nie durch", () => {
    const el = host("");
    el.append("a < b & c > d");
    const a = document.createElement("a");
    a.setAttribute("href", 'https://x.de/?q="1"&r=<2>');
    a.setAttribute("onclick", "alert(1)");
    a.setAttribute("class", "x");
    a.textContent = "l";
    const font = document.createElement("font");
    font.setAttribute("color", "red");
    font.textContent = "f";
    el.append(a, font, document.createComment("c"));
    expect(serializeRich(el)).toBe(
      'a &lt; b &amp; c &gt; d<a href="https://x.de/?q=&quot;1&quot;&amp;r=&lt;2&gt;">l</a>f',
    );
  });
});

describe("richConforms", () => {
  it.each([
    "Plain text",
    "",
    "Intro with <a href=\"/more\">a link</a> and <em>emphasis</em>",
    "<p>One <strong>two</strong> <b>b</b> <i>i</i> <u>u</u></p><p>Three<br>four</p>",
    "<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>",
    "<span>span</span>",
    '<a href="mailto:a@b.de">m</a> <a href="tel:+49">t</a> <a href="#x">h</a> <a href="https://x.de">e</a>',
  ])("konform: %j", (html) => {
    expect(richConforms(host(html))).toBe(true);
  });

  it.each([
    '<img src="/a.png" alt="">',
    "<h2>Heading</h2>",
    '<p class="lead">x</p>',
    '<p style="color:red">x</p>',
    '<span class="x">x</span>',
    '<iframe src="https://x.de"></iframe>',
    "<div>x</div>",
    "a<!-- comment -->b",
    '<a href="javascript:alert(1)">x</a>',
    '<a href="/x" target="_blank">x</a>',
    "<a>no href</a>",
    '<a href="relative">x</a>',
    "<svg></svg>",
    "<blockquote>x</blockquote>",
    "<strong onclick=\"x()\">x</strong>",
    "<script>1</script>",
    "<table><tbody><tr><td>x</td></tr></tbody></table>",
    '<p data-x="1">x</p>',
  ])("nicht konform: %j", (html) => {
    expect(richConforms(host(html))).toBe(false);
  });

  it("lehnt strukturell kaputtes DOM ab (li ohne Liste, Block im Absatz)", () => {
    const loose = host("");
    loose.append(document.createElement("li"));
    expect(richConforms(loose)).toBe(false);
    const nested = host("<p>a</p>");
    nested.firstElementChild!.append(document.createElement("ul"));
    expect(richConforms(nested)).toBe(false);
  });
});

describe("normalizeRich", () => {
  it("ist auf konformem Inhalt die Identität", () => {
    for (const html of [
      "<p>One <strong>two</strong></p>\n<p>Three<br>four</p>",
      "Line<br>break <em>x</em>",
      "<ul>\n<li>a</li>\n<li>b</li>\n</ul>",
    ]) {
      const el = host(html);
      const original = new WeakSet<Node>();
      el.querySelectorAll("*").forEach((node) => original.add(node));
      const paragraphs = el.querySelector(":scope > p") !== null;
      el.replaceChildren(...normalizeRich(el, { paragraphs, keepB: false, keepI: false, original }));
      expect(serializeRich(el)).toBe(html);
    }
  });

  it("<div> wird im Absatz-Modus zu <p>, sonst zu <br>", () => {
    expect(normalized("<p>a</p><div>b</div>", { paragraphs: true })).toBe("<p>a</p><p>b</p>");
    expect(normalized("a<div>b</div><div>c</div>")).toBe("a<br>b<br>c");
    expect(normalized("<div>a</div><div>b</div>")).toBe("a<br>b");
  });

  it("entfernt style/class, <font> und <span style>; <b>/<i> werden zu <strong>/<em>", () => {
    expect(
      normalized(
        '<b style="font-weight:700">x</b> <i class="k">y</i> <font color="red">z</font> ' +
          '<span style="font-size:12px">s</span> <span>keep</span> <u id="u">u</u>',
      ),
    ).toBe("<strong>x</strong> <em>y</em> z s <span>keep</span> <u>u</u>");
    expect(normalized("<b>x</b><i>y</i>", { keepB: true, keepI: true })).toBe("<b>x</b><i>y</i>");
  });

  it("behält nur sichere Links, ohne weitere Attribute", () => {
    expect(normalized('<a href="https://x.de" target="_blank" style="color:red">x</a>')).toBe(
      '<a href="https://x.de">x</a>',
    );
    expect(normalized('<a href="javascript:alert(1)">x</a> <a>y</a>')).toBe("x y");
  });

  it("entfernt Browser-Platzhalter: leere Absätze, abschließendes <br>, leere Inline-Tags", () => {
    expect(normalized("<p>a</p><p><br></p><p>b<br></p><p></p>", { paragraphs: true })).toBe("<p>a</p><p>b</p>");
    expect(normalized("a<br>b<br>")).toBe("a<br>b");
    expect(normalized("a<b></b><strong></strong><a href=\"/x\"></a>b")).toBe("ab");
  });

  it("geschützte Leerzeichen vom Tippen werden normale; die des Originals bleiben", () => {
    expect(normalized("in\u00a0 git\u00a0")).toBe("in  git ");
    expect(normalized("49\u00a0€ and\u00a0 more", { keepNbsp: true })).toBe("49&nbsp;€ and&nbsp; more");
  });

  it("lässt Platzhalter stehen, die schon im Original standen", () => {
    const el = host("<p>a</p><p><br></p>");
    const original = new WeakSet<Node>();
    el.querySelectorAll("*").forEach((node) => original.add(node));
    el.replaceChildren(...normalizeRich(el, { paragraphs: true, keepB: false, keepI: false, original }));
    expect(serializeRich(el)).toBe("<p>a</p><p><br></p>");
  });

  it("zieht Listen aus Absätzen und repariert Listen-Kinder", () => {
    const el = host("<p>a</p>");
    el.firstElementChild!.insertAdjacentHTML("beforeend", "<ul><li>x</li></ul>");
    el.firstElementChild!.append("b");
    el.replaceChildren(
      ...normalizeRich(el, { paragraphs: true, keepB: false, keepI: false, original: new WeakSet() }),
    );
    expect(serializeRich(el)).toBe("<p>a</p><ul><li>x</li></ul><p>b</p>");
    expect(normalized("<ul><li>a</li><ul><li>b</li></ul>stray</ul>")).toBe(
      "<ul><li>a<ul><li>b</li></ul></li><li>stray</li></ul>",
    );
    expect(normalized("<ul></ul>x")).toBe("x");
  });

  it("verwirft Skripte, Bilder und Unbekanntes – das Ergebnis besteht immer den Tokenizer", () => {
    const html = normalized(
      '<script>alert(1)</script><img src=x onerror=alert(1)><h2 class="x">Title</h2>' +
        '<div onclick="x()">d<style>p{}</style></div><svg><a href="javascript:1">s</a></svg><!-- c -->',
    );
    expect(html).toBe("Title<br>d<br>");
    expect(sanitizeRichHtml(html).ok).toBe(true);
  });
});

describe("richStructure", () => {
  it("gleiches Gerüst bei reiner Wortlaut-Änderung – auch mit Entities und `>` im href", () => {
    expect(richStructure("<p>Old text</p>")).toBe(richStructure("<p>New &amp; longer &lt;text&gt;</p>"));
    expect(richStructure('Go <a href="/a?x=1&amp;y=&gt;">here</a> now<br>ok')).toBe(
      richStructure('Come <a href="/a?x=1&amp;y=&gt;">there</a> later<br>fine'),
    );
    expect(richStructure("")).toBe("");
  });

  it("anderes Gerüst bei Tags, Link-Zielen oder verschobenem/neuem Textabschnitt", () => {
    const base = richStructure("<p>One <strong>bold</strong> word</p>");
    expect(richStructure("<p>One bold word</p>")).not.toBe(base);
    expect(richStructure("<p>One <em>bold</em> word</p>")).not.toBe(base);
    expect(richStructure("<p><strong>One bold</strong> word</p>")).not.toBe(base);
    expect(richStructure("<p>One <strong>bold</strong> word</p><p>More</p>")).not.toBe(base);
    expect(richStructure('<a href="/a">x</a>')).not.toBe(richStructure('<a href="/b">x</a>'));
    expect(richStructure("text")).not.toBe(richStructure(""));
  });
});

describe("canHoldBlocks", () => {
  it("erlaubt Blöcke nur in Block-Containern", () => {
    expect(canHoldBlocks(document.createElement("div"))).toBe(true);
    expect(canHoldBlocks(document.createElement("section"))).toBe(true);
    expect(canHoldBlocks(document.createElement("p"))).toBe(false);
    expect(canHoldBlocks(document.createElement("span"))).toBe(false);
    expect(canHoldBlocks(document.createElement("h2"))).toBe(false);
  });
});
