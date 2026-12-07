import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagen mínima: .next/standalone + .next/static + public (ver Dockerfile).
  output: "standalone",
  poweredByHeader: false,
};

export default nextConfig;
