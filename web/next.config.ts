import type { NextConfig } from "next";

// Same list as src/lib/imageHosts.ts (the config loader cannot import project files).
const IMAGE_HOSTS = [
  "www.cmu.ac.th",
  "www.science.cmu.ac.th",
  "www.cs.science.cmu.ac.th",
  "storage.sdd.oou.cmu.ac.th",
  "www.moe.go.th",
  "www.obec.go.th",
  "www.ksp.or.th",
];

const apiOrigins = Array.from(
  new Set(
    [
      process.env.NEXT_PUBLIC_API_URL,
      "https://pingkhana-api.onrender.com",
      ...(process.env.NODE_ENV !== "production"
        ? ["http://localhost:8100", "http://127.0.0.1:8100"]
        : []),
    ].filter((v): v is string => Boolean(v)),
  ),
);

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://accounts.google.com https://static.line-scdn.net",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigins.join(" ")} https://oauth2.googleapis.com https://openidconnect.googleapis.com https://api.line.me https://liffsdk.line-scdn.net`,
  "frame-src 'self' https://accounts.google.com https://access.line.me",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const FILTER_KEYS = [
  "q",
  "category",
  "status",
  "major",
  "year",
  "source",
  "org",
  "following",
  "sort",
  "pack",
  "tag",
  "all",
  "page",
];

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  productionBrowserSourceMaps: false,
  // Thumbnails come from the source sites' list pages; Next resizes them (some are 3 MB PNGs).
  images: {
    remotePatterns: IMAGE_HOSTS.map((hostname) => ({
      protocol: "https" as const,
      hostname,
    })),
    minimumCacheTTL: 2_592_000, // 30 days: a post's poster does not change
  },
  partialPrefetching: true,
  async rewrites() {
    return {
      beforeFiles: FILTER_KEYS.flatMap((key) => [
        { source: "/", has: [{ type: "query", key }], destination: "/filter" },
        {
          source: "/news",
          has: [{ type: "query", key }],
          destination: "/news/filter",
        },
      ]),
    };
  },
  async headers() {
    const securityHeaders = [
      { key: "Content-Security-Policy", value: CSP },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
    ];
    if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") {
      securityHeaders.push({
        key: "X-Robots-Tag",
        value: "noindex, nofollow",
      });
    }
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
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
