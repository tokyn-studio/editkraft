import Image from "next/image";
import Link from "next/link";
import { Counter } from "./counter";

/**
 * Statische Testseite für den Git-Modus (kein Supabase nötig): mit
 * EDITKRAFT_SOURCE=1 tragen Texte und Bilder `data-ek-loc`, ohne die Variable nicht.
 */
// Formatierter Text, wie er typischerweise aus einer JSON-Content-Datei kommt.
const richIntro =
  '<p>Formatted paragraph with <strong>bold</strong>, <em>italic</em> and a <a href="/home">link</a>.</p>' +
  "<p>A second paragraph. Click to edit it in git mode.</p>" +
  "<ul><li>First service</li><li>Second service</li></ul>";
// Enthält Markup außerhalb der Allowlist (Klasse, Überschrift): bleibt gesperrt.
const richLocked = '<h3>Locked block</h3><p class="lead">Uses a heading and a class.</p>';

export default function GitModePage() {
  const year = 2026;
  return (
    <main>
      <h1>Git mode fixture</h1>
      <p>
        Plain text with <strong>bold</strong> part.
      </p>
      <p>Copyright {year}</p>
      <Link href="/home">Home link</Link>
      <div dangerouslySetInnerHTML={{ __html: "Formatted <em>intro</em> text." }} />
      <div dangerouslySetInnerHTML={{ __html: richIntro }} />
      <div dangerouslySetInnerHTML={{ __html: richLocked }} />
      <img src="/editkraft-fixture.svg" alt="Plain img" width={120} height={60} />
      <Image src="/editkraft-fixture.svg" alt="Next image" width={120} height={60} unoptimized />
      <Counter />
    </main>
  );
}
