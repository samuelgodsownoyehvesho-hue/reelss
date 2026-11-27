import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

interface LegalPageProps {
  params: Promise<{ page: string }>;
}

const LEGAL_CONTENT: Record<
  string,
  { title: string; subtitle: string; paragraphs: string[] }
> = {
  dmca: {
    title: "DMCA Notice & Takedown Policy",
    subtitle: "Third-Party Embed Compliance",
    paragraphs: [
      "Reel does not host, store, upload, cache, or transmit any video files or copyrighted media streams on its servers. All catalog metadata is sourced from public TMDB indexes, and playback occurs exclusively inside cross-origin iframes pointing to independent third-party embed providers.",
      "Because Reel acts solely as an indexing front-end and does not control third-party media servers, content removal at the source must be directed to the respective embed host. However, we respect intellectual property rights and promptly disable links or titles from our index upon receipt of a valid notice.",
      "To submit a takedown request, email dmca@reel-index.example with the exact title URL, copyright ownership documentation, and your contact details. Valid takedown requests are reviewed and processed within 72 hours.",
    ],
  },
  privacy: {
    title: "Privacy Policy",
    subtitle: "Device-Local Identity & Zero Analytics",
    paragraphs: [
      "Reel does not require user accounts, passwords, email addresses, or third-party tracking cookies. Your browser generates a random anonymous device UUID stored strictly in your browser's localStorage.",
      "Only your device UUID, saved My List title references, and playback progress timestamps are persisted in the application database so Continue Watching and My List work across page reloads.",
      "Zero behavioral analytics, advertising pixels, or personal telemetry ever leave your device. Clearing site storage or localStorage immediately resets your device identity.",
    ],
  },
  about: {
    title: "About Reel",
    subtitle: "How It Works",
    paragraphs: [
      "Reel is a lightweight, zero-clutter movie and television discovery front-end. It proxies catalog metadata through server-side API routes, ranks ad-free third-party embed hosts ahead of ad-supported fallbacks with automatic client-side failover, and surfaces external magnet and optional direct-download resolvers without ever hosting video bytes.",
    ],
  },
};

export async function generateMetadata({
  params,
}: LegalPageProps): Promise<Metadata> {
  const { page } = await params;
  const doc = LEGAL_CONTENT[page];
  if (!doc) return { title: "Legal" };
  return {
    title: doc.title,
    description: doc.paragraphs[0],
  };
}

export default async function LegalPage({ params }: LegalPageProps) {
  const { page } = await params;
  const doc = LEGAL_CONTENT[page];
  if (!doc) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-[4vw] pb-16 pt-28">
      <div className="space-y-2 border-b border-white/10 pb-6">
        <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[#E50914]">
          {doc.subtitle}
        </p>
        <h1 className="text-3xl font-bold text-white">{doc.title}</h1>
      </div>

      <div className="space-y-5 text-[0.95rem] leading-[1.7] text-[#d4d4d4]">
        {doc.paragraphs.map((paragraph, idx) => (
          <p key={idx}>{paragraph}</p>
        ))}
      </div>

      <nav
        aria-label="Legal documents"
        className="flex flex-wrap items-center gap-4 border-t border-white/10 pt-6 text-sm"
      >
        {(["dmca", "privacy", "about"] as const).map((slug) => (
          <Link
            key={slug}
            href={`/legal/${slug}`}
            className={`capitalize transition-colors ${
              slug === page
                ? "font-semibold text-white"
                : "text-[#b3b3b3] hover:text-white"
            }`}
          >
            {slug === "dmca" ? "DMCA" : slug}
          </Link>
        ))}
      </nav>
    </div>
  );
}
