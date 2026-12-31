"use client";

import { useState } from "react";

/** Client-Komponente: prüft, dass der Loader "use client" nicht bricht. */
export function Counter() {
  const [count, setCount] = useState<number>(0);
  return (
    <button type="button" onClick={() => setCount((c) => c + 1)}>
      Clicked {count} times
    </button>
  );
}
