import type { NextConfig } from "next";
import { withEditkraftSource } from "@editkraft/react/source/next";

const nextConfig: NextConfig = {
  transpilePackages: ["@editkraft/react", "@editkraft/schema"],
};

// Git-Modus: nur mit EDITKRAFT_SOURCE=1 (Preview-/Draft-Builds) werden
// data-ek-loc-Attribute ins HTML geschrieben; sonst bleibt die Config unberührt.
export default withEditkraftSource(nextConfig);
