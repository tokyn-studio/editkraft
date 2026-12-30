import { EditkraftSourceBridge } from "@editkraft/react/source";

// Git-Modus: erlaubte Studio-Origins (kommagetrennt). Ohne iframe + Handshake
// bleibt die Bridge wirkungslos.
const studioOrigins = (process.env.NEXT_PUBLIC_EDITKRAFT_STUDIO_ORIGIN ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>
        {children}
        <EditkraftSourceBridge studioOrigins={studioOrigins} />
      </body>
    </html>
  );
}
