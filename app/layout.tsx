import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { WatchlistProvider } from "@/components/watchlist-provider";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const appUrl = process.env.APP_URL?.trim() || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: "Reel",
    template: "%s — Reel",
  },
  description:
    "Cinema-grade movie and TV streaming front-end with multi-host embed failover, watchlist tracking, and torrent/cobalt download links.",
  manifest: "/manifest.json",
  openGraph: {
    title: "Reel",
    description:
      "Cinema-grade movie and TV streaming front-end with multi-host embed failover, watchlist tracking, and torrent/cobalt download links.",
    type: "website",
    siteName: "Reel",
  },
  twitter: {
    card: "summary_large_image",
    title: "Reel",
    description:
      "Cinema-grade movie and TV streaming front-end with multi-host embed failover, watchlist tracking, and torrent/cobalt download links.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} dark`}>
      <body className="min-h-dvh bg-[#141414] text-white antialiased selection:bg-[#E50914] selection:text-white">
        <WatchlistProvider>{children}</WatchlistProvider>
      </body>
    </html>
  );
}
