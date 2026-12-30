import Image from "next/image";
import Link from "next/link";
import { Counter } from "./counter";

/**
 * Statische Testseite für den Git-Modus (kein Supabase nötig): mit
 * EDITKRAFT_SOURCE=1 tragen Texte und Bilder `data-ek-loc`, ohne die Variable nicht.
 */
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
      <img src="/editkraft-fixture.svg" alt="Plain img" width={120} height={60} />
      <Image src="/editkraft-fixture.svg" alt="Next image" width={120} height={60} unoptimized />
      <Counter />
    </main>
  );
}
