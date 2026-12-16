import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import "./globals.css";
import { MapContextProvider } from "@/components/Map/context/MapContext";
import { SITE_NAME, SITE_URL, socialMetadata } from "@/config/site";
import { UMAMI_BEFORE_SEND_SCRIPT } from "@/utils/analytics";

// Sora from the @fontsource/sora package rather than next/font/google, so a build needs no network.
const sora = localFont({
  src: [
    { path: "../../node_modules/@fontsource/sora/files/sora-latin-200-normal.woff2", weight: "200", style: "normal" },
    { path: "../../node_modules/@fontsource/sora/files/sora-latin-300-normal.woff2", weight: "300", style: "normal" },
    { path: "../../node_modules/@fontsource/sora/files/sora-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/sora/files/sora-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/sora/files/sora-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/sora/files/sora-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-sora",
  display: "swap",
});

// No canonical here: every route without its own would inherit it. Pages set theirs with `pageMetadata`.
export const metadata: Metadata = {
  ...socialMetadata("/"),
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  icons: {
    icon: "/favicon.ico",
    apple: "/assets/EdgeWARN-2026.png",
  },
};

// Draw under the iPhone notch and home indicator; pages pad themselves with env(safe-area-inset-*).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#071225",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const umamiId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID;
  // On in production unless turned off; in development only when asked for (NEXT_PUBLIC_UMAMI_ENABLED=true),
  // since the /telemetry rewrite points at a local Umami that usually is not running and every page load
  // logged a 500 for /telemetry/script.js.
  const umamiFlag = process.env.NEXT_PUBLIC_UMAMI_ENABLED;
  const umamiEnabled = !!umamiId
    && (umamiFlag === "true" || (process.env.NODE_ENV === "production" && umamiFlag !== "false"));
  return (
    <html lang="en" className={sora.variable}>
      <body className="antialiased">
        {umamiEnabled ? (
          <>
            {/* Fail-closed before-send scrubber: pathname and UTM-only url, origin-only external
                referrer, coord-like custom-data keys dropped. Must load before tracker. */}
            <Script
              id="umami-before-send"
              strategy="beforeInteractive"
              dangerouslySetInnerHTML={{
                __html: UMAMI_BEFORE_SEND_SCRIPT,
              }}
            />
            <Script
              src="/telemetry/script.js"
              data-website-id={umamiId}
              data-host-url="/telemetry"
              data-auto-track="true"
              data-exclude-hash="true"
              data-do-not-track="true"
              data-before-send="umamiBeforeSend"
              strategy="afterInteractive"
            />
          </>
        ) : null}
        <MapContextProvider>
          {children}
        </MapContextProvider>
      </body>
    </html>
  );
}
