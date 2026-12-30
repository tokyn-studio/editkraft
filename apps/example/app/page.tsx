import Link from "next/link";

/**
 * Startseite der Beispiel-App. Ohne sie antwortet ein Deployment an der
 * Wurzel mit 404 (es gab nur /git-mode und die dynamische /[slug]-Route).
 * Statisch und ohne Supabase — verlinkt nur die Demo-Routen.
 */
export default function ExampleIndexPage() {
  return (
    <main>
      <h1>editkraft example</h1>
      <p>A minimal Next.js app that shows both ways of using editkraft.</p>
      <ul>
        <li>
          <Link href="/git-mode">Git mode fixture</Link>: static page whose text and images are
          edited straight in the repository. No database needed.
        </li>
        <li>
          <Link href="/home">Classic mode page</Link>: a published block page loaded from Supabase
          by its slug. Needs the Supabase environment variables and a published page with the slug
          &quot;home&quot;.
        </li>
      </ul>
      <p>
        Source and setup:{" "}
        <a href="https://github.com/tokyn-studio/editkraft/tree/main/apps/example">apps/example</a>
      </p>
    </main>
  );
}
