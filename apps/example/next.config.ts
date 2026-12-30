import type { NextConfig } from "next";
import { withEditkraftSource } from "@editkraft/react/source/next";

const nextConfig: NextConfig = {
  transpilePackages: ["@editkraft/react", "@editkraft/schema"],
};

// Git-Modus: data-ek-loc-Attribute nur auf Vercel-Previews (VERCEL_ENV=preview)
// oder mit EDITKRAFT_SOURCE=1; sonst bleibt die Config unberührt.
export default withEditkraftSource(nextConfig);
