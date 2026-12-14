import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Knowledge bases and seed files are read from disk at request time.
  outputFileTracingIncludes: {
    "/**": ["./content/**/*"],
  },
  serverExternalPackages: ["@libsql/client", "unpdf"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
