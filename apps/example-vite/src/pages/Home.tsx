// Formatierter Block als HTML-String (typisch für Content-Dateien).
const intro = "We train <strong>horses and riders</strong> together. <a href=\"/about\">Meet the team</a>.";

// Liste mit wiederholten Werten: gleiche Preise, ein JSX-Ort für alle Zeilen.
const lessons = [
  { name: "Single lesson", price: "49 €" },
  { name: "Group lesson", price: "29 €" },
  { name: "Trial lesson", price: "29 €" },
];

export default function Home() {
  // data-ek-sections: kein `page.tsx` – die Kinder von <main> ausdrücklich als Sektionen freigeben.
  return (
    <main data-ek-sections>
      <h1>Riding lessons for every level</h1>
      <p>Small groups, patient horses, open all year.</p>
      <img src="/hero.svg" alt="A horse in a paddock" width={320} height={180} />
      <div className="intro" dangerouslySetInnerHTML={{ __html: intro }} />
      <h2>Prices</h2>
      <ul>
        {lessons.map((lesson) => (
          <li key={lesson.name}>
            <span>{lesson.name}</span> <b>{lesson.price}</b>
          </li>
        ))}
      </ul>
    </main>
  );
}
