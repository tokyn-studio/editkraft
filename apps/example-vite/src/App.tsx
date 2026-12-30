import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import About from "./pages/About";
import Home from "./pages/Home";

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
        {/* Zusammengesetzter Text: kein einzelnes Literal → data-ek-mixed. */}
        <p>
          © {year} {owner}
        </p>
      </footer>
    </BrowserRouter>
  );
}
