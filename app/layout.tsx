import type { Metadata } from "next";
import { Playfair_Display, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { WatchlistProvider } from "@/components/watchlist-provider";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-sans",
});

const playfairDisplay = Playfair_Display({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
  variable: "--font-display",
});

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
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${playfairDisplay.variable} dark`}
    >
      <body className="min-h-dvh bg-[#141414] text-white antialiased selection:bg-[#E50914] selection:text-white">
        <WatchlistProvider>{children}</WatchlistProvider>
      </body>
    </html>
  );
}
