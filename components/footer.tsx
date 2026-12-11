import Link from "next/link";
import { HOME_GENRES } from "@/lib/format";

export function Footer() {
  return (
    <footer className="mt-16 border-t border-[#D8B979]/20 bg-[#141414] px-[4vw] py-12 text-sm text-[#b3b3b3]">
      <div className="mx-auto max-w-6xl space-y-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/"
            className="text-lg font-extrabold tracking-tight text-[#E50914] w-fit"
          >
            REEL
          </Link>
          <p className="text-xs text-[#b3b3b3]">
            No media files are hosted on this server. Metadata powered by TMDB.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-white/80">
              Browse
            </h3>
            <ul className="space-y-2">
              <li>
                <Link href="/" className="hover:text-white transition-colors">
                  Home
                </Link>
              </li>
              <li>
                <Link
                  href="/genre/tv"
                  className="hover:text-white transition-colors"
                >
                  TV Series
                </Link>
              </li>
              <li>
                <Link
                  href="/my-list"
                  className="hover:text-white transition-colors"
                >
                  My List
                </Link>
              </li>
              <li>
                <Link
                  href="/search"
                  className="hover:text-white transition-colors"
                >
                  Search
                </Link>
              </li>
              <li>
                <Link
                  href="/downloads"
                  className="hover:text-white transition-colors"
                >
                  Downloads
                </Link>
              </li>
              <li>
                <a
                  href="https://drive.google.com/file/d/1ViMAaSi8NC-wBiZpe645EV6wnLiQPcpK/view?usp=sharing"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#E50914] font-semibold hover:text-[#ff3b47] transition-colors"
                >
                  Android App (.apk)
                </a>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-white/80">
              Genres
            </h3>
            <ul className="space-y-2">
              {HOME_GENRES.slice(0, 4).map((genre) => (
                <li key={genre.slug}>
                  <Link
                    href={`/genre/${genre.slug}`}
                    className="hover:text-white transition-colors"
                  >
                    {genre.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-white/80">
              Collections
            </h3>
            <ul className="space-y-2">
              <li>
                <Link
                  href="/genre/christmas"
                  className="text-[#D8B979] hover:text-[#F4E7C8] transition-colors"
                >
                  Holiday &amp; Christmas
                </Link>
              </li>
              {HOME_GENRES.slice(4).map((genre) => (
                <li key={genre.slug}>
                  <Link
                    href={`/genre/${genre.slug}`}
                    className="hover:text-white transition-colors"
                  >
                    {genre.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-white/80">
              Legal
            </h3>
            <ul className="space-y-2">
              <li>
                <Link
                  href="/legal/dmca"
                  className="hover:text-white transition-colors"
                >
                  DMCA Notice
                </Link>
              </li>
              <li>
                <Link
                  href="/legal/privacy"
                  className="hover:text-white transition-colors"
                >
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link
                  href="/legal/about"
                  className="hover:text-white transition-colors"
                >
                  About Reel
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
