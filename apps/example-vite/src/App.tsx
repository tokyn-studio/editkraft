import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import About from "./pages/About";
import Home from "./pages/Home";

/** Dekoratives Inline-Icon (wird nie annotiert und nie editiert). */
function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const year = new Date().getFullYear();
const owner = "Example Stables";

export default function App() {
  return (
    <BrowserRouter>
      <header>
        <nav>
          <Link to="/">Home</Link> <Link to="/about">About us</Link>
        </nav>
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/about" element={<About />} />
      </Routes>
      <footer>
        {/* Icon + Text: nur der Text ist editierbar, das Icon bleibt stehen.
            Variante 1: Textknoten direkt im Link; Variante 2/3: Text in einem <span>. */}
        <ul className="contact">
          <li>
            <a href="tel:+491234567">
              <Icon d="M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
              +49 123 4567
            </a>
          </li>
          <li>
            <a href="mailto:hello@example-stables.test">
              <Icon d="M3 6h18v12H3z M3 6l9 7 9-7" />
              <span>hello@example-stables.test</span>
            </a>
          </li>
          <li>
            <a href="https://instagram.com/examplestables" style={{ display: "inline-flex", gap: 8, padding: 8 }}>
              <Icon d="M4 4h16v16H4z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />
              <span>@examplestables</span>
            </a>
          </li>
        </ul>
        {/* Zusammengesetzter Text: kein einzelnes Literal → data-ek-mixed. */}
        <p>
          © {year} {owner}
        </p>
      </footer>
    </BrowserRouter>
  );
}
