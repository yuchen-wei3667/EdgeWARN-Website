import type { NextConfig } from "next";

// Defense-in-depth headers.
//
// The Content-Security-Policy limits where scripts, workers and plugins may
// come from, who may frame the site and where forms may post. It deliberately
// leaves connect-src, img-src and style-src open: the map reads dozens of NOAA,
// NASA, ArcGIS and tile hosts straight from the browser, and users can point it
// at their own EdgeWARN backend (any host, http on a LAN included), so those
// lists cannot be enumerated without breaking someone's setup.
//
// - script-src: only this origin. 'unsafe-inline' stays because the App
//   Router's hydration payload and the Umami before-send scrubber are inline
//   scripts; nonces would need every page rendered per request. It still
//   blocks any script from another host. 'wasm-unsafe-eval' lets the Open-Meteo
//   reader instantiate its WebAssembly. The dev server also needs 'unsafe-eval'
//   (React's dev tooling), production does not.
// - worker-src: the decode workers (/_next/static) and MapLibre's worker
//   (/maplibre) are same-origin; MapLibre and Mediabunny can also start blob:
//   workers.
// - frame-ancestors / X-Frame-Options: nothing embeds the site, so only the
//   site itself may frame it (clickjacking).
const isDev = process.env.NODE_ENV === "development";
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "worker-src 'self' blob:",
  "connect-src * data: blob:",
  "img-src * data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

// Every route drawn through server/automation/canvasEnv.ts reads these from process.cwd() at run time, so the
// standalone build must be told to ship them with each one.
const cardRoutes = [
  "/automation/daily",
  "/automation/daily/story",
  "/automation/alerts",
  "/automation/alerts/story",
  "/automation/outlooks",
  "/automation/outlooks/story",
  "/automation/mds",
  "/automation/mds/story",
];
const cardFiles = ["./node_modules/@fontsource/sora/files/sora-latin-*-normal.woff", "./public/assets/EdgeWARN-2026.png"];

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), payment=()",
  },
];

const nextConfig: NextConfig = {
  // A self-contained server in .next/standalone (server.js plus only the node_modules it uses), for the Docker image.
  output: "standalone",
  // Dev only: lets phones/tablets on the LAN (or via SSH port forwarding to
  // 0.0.0.0) load /_next/* assets and hydrate. Has no effect in production.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.16.*.*", "*.local"],
  // The /automation/daily and /automation/alerts cards are drawn with @napi-rs/canvas (a native addon,
  // so it stays out of the bundle) in Sora, whose files must ship with the route.
  serverExternalPackages: ["@napi-rs/canvas"],
  experimental: {
    agentUpgrade: "security",
  },
  outputFileTracingIncludes: Object.fromEntries(cardRoutes.map((route) => [route, cardFiles])),
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  // The /edgewarn-api and /telemetry proxies are route handlers (src/server/upstreamProxy.ts), not rewrites:
  // Next fixes rewrites at build time, and the upstreams must be settable when a prebuilt image starts.
};

export default nextConfig;
