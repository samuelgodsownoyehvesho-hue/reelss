import type { Metadata } from "next";
import "./globals.css";
import { WatchlistProvider } from "@/components/watchlist-provider";

const appUrl = process.env.APP_URL?.trim() || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: "Reel",
    template: "%s — Reel",
  },
  description:
    "Cinema-grade movie and TV streaming front-end with multi-host embed failover, watchlist tracking, and holiday film screenings.",
  manifest: "/manifest.json",
  openGraph: {
    title: "Reel",
    description:
      "Cinema-grade movie and TV streaming front-end with multi-host embed failover, watchlist tracking, and holiday film screenings.",
    type: "website",
    siteName: "Reel",
  },
  twitter: {
    card: "summary_large_image",
    title: "Reel",
    description:
      "Cinema-grade movie and TV streaming front-end with multi-host embed failover, watchlist tracking, and holiday film screenings.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Playfair+Display:wght@600;700&display=swap"
        />
      </head>
      <body className="min-h-dvh bg-[#141414] text-white antialiased selection:bg-[#E50914] selection:text-white">
        <WatchlistProvider>{children}</WatchlistProvider>
      </body>
    </html>
  );
}
