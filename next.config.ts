import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // playwright-core loads files by path at run time, which tracing cannot see
  outputFileTracingIncludes: { "/**": ["./node_modules/playwright-core/**/*"] },
  serverExternalPackages: ["nodemailer", "imapflow", "mailparser", "unpdf", "mammoth", "playwright-core"],
  // Turbopack's persistent dev cache corrupts when the dev server is killed
  // mid-write (sandbox harness restarts it per work block) and then panics on
  // boot. In-memory compilation avoids the whole failure mode.
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
  reactStrictMode: false,
};

export default nextConfig;
