import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // sharp loads native binaries at runtime; make sure Vercel packs them with the server actions.
  serverExternalPackages: ["sharp", "pdfjs-dist", "@napi-rs/canvas"],
  outputFileTracingIncludes: {
    "/admin/posts/[id]": ["./node_modules/@img/sharp-linux-x64/**", "./node_modules/@img/sharp-libvips-linux-x64/**"],
    "/api/studio/publish": [
      "./node_modules/@img/sharp-linux-x64/**",
      "./node_modules/@img/sharp-libvips-linux-x64/**",
      "./node_modules/@napi-rs/canvas-linux-x64-gnu/**",
      "./node_modules/pdfjs-dist/legacy/build/**",
      "./src/lib/studio/fonts/**",
    ],
  },
};

export default nextConfig;
