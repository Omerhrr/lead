import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["nodemailer", "imapflow", "mailparser", "unpdf", "mammoth"],
  // Turbopack's persistent dev cache corrupts when the dev server is killed
  // mid-write (sandbox harness restarts it per work block) and then panics on
  // boot. In-memory compilation avoids the whole failure mode.
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
  reactStrictMode: false,
};

export default nextConfig;
