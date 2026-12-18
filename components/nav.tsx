"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Menu, Search, User, X } from "lucide-react";

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = searchParams.get("q") ?? "";
    if (pathname === "/search") {
      setQuery(q);
      if (q) setSearchOpen(true);
    }
  }, [pathname, searchParams]);

  useEffect(() => {
    let rafId: number | null = null;
    const syncScroll = () => {
      const next = window.scrollY > 40;
      setScrolled((prev) => (prev === next ? prev : next));
    };
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncScroll();
      });
    };
    syncScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      inputRef.current?.focus();
    }
  }, [searchOpen]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed) {
      router.push(`/search?q=${encodeURIComponent(trimmed)}`);
    } else {
      router.push("/search");
    }
    setMobileMenuOpen(false);
  };

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (pathname === "/search") {
      const trimmed = value.trim();
      router.replace(
        trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : "/search"
      );
    }
  };

  const navLinks = [
    { href: "/", label: "Browse" },
    { href: "/genre/nollywood", label: "Nollywood" },
    { href: "/genre/tv", label: "TV" },
    { href: "/genre/christmas", label: "Holiday" },
    { href: "/my-list", label: "My List" },
    { href: "/downloads", label: "Downloads" },
  ];

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-40 transition-colors duration-200 ${
        scrolled
          ? "border-b border-[#D8B979]/15 bg-[#141414]/95 backdrop-blur-sm"
          : "bg-transparent"
      }`}
    >
      {/* 200px linear fade scrim behind transparent navbar for contrast over bright hero stills */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-[200px] bg-gradient-to-b from-[#141414]/90 via-[#141414]/40 to-transparent transition-opacity duration-200 ${
          scrolled ? "opacity-0" : "opacity-100"
        }`}
      />

      <div className="relative flex h-16 items-center justify-between gap-4 px-[4vw]">
        <div className="flex items-center gap-8">
          <Link
            href="/"
            className="relative inline-flex items-center shrink-0 whitespace-nowrap text-2xl font-extrabold tracking-tight text-[#E50914] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-xs"
            aria-label="Reel home"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 20"
              className="pointer-events-none absolute -top-2 -left-2 h-4 w-5 -rotate-12 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              <path
                d="M3 14 C5 5, 13 2, 19 6 L21 10 C17 9, 14 11, 13 14 Z"
                fill="#C81E2B"
              />
              <circle cx="20.5" cy="9.5" r="2.3" fill="#F8F5EE" />
              <rect x="2" y="13" width="12.5" height="3.6" rx="1.8" fill="#F8F5EE" />
            </svg>
            <span>REEL</span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6"
          >
            {navLinks.map((link) => {
              const active =
                link.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`whitespace-nowrap shrink-0 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-xs py-1 ${
                    active
                      ? "font-semibold text-white"
                      : "font-normal text-[#b3b3b3] hover:text-white"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <form
            onSubmit={handleSearchSubmit}
            role="search"
            className="flex items-center"
          >
            <div
              className={`flex items-center overflow-hidden rounded-[4px] border transition-all duration-200 ${
                searchOpen
                  ? "w-[180px] sm:w-[260px] border-white/40 bg-[#141414]/90 px-2"
                  : "w-11 border-transparent bg-transparent justify-center"
              }`}
            >
              <button
                type="button"
                aria-label={searchOpen ? "Submit search" : "Open search"}
                onClick={() => {
                  if (!searchOpen) {
                    setSearchOpen(true);
                  } else if (query.trim()) {
                    router.push(`/search?q=${encodeURIComponent(query.trim())}`);
                  } else {
                    inputRef.current?.focus();
                  }
                }}
                className="flex h-11 w-9 shrink-0 items-center justify-center text-white hover:text-[#b3b3b3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-xs"
              >
                <Search className="h-5 w-5" aria-hidden="true" />
              </button>

              {searchOpen && (
                <>
                  <label htmlFor="reel-nav-search" className="sr-only">
                    Search movies and TV shows
                  </label>
                  <input
                    id="reel-nav-search"
                    ref={inputRef}
                    type="search"
                    value={query}
                    onChange={(e) => handleQueryChange(e.target.value)}
                    placeholder="Titles, people, genres"
                    className="w-full bg-transparent py-1.5 text-sm text-white placeholder:text-[#b3b3b3] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                  />
                  {query ? (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => {
                        handleQueryChange("");
                        inputRef.current?.focus();
                      }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center text-[#b3b3b3] hover:text-white"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label="Close search"
                      onClick={() => setSearchOpen(false)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center text-[#b3b3b3] hover:text-white"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </>
              )}
            </div>
          </form>

          <Link
            href="/my-list"
            aria-label="Device profile and My List"
            className="hidden md:flex h-9 w-9 items-center justify-center rounded-[4px] bg-[#2a2a2a] text-white hover:bg-[#3a3a3a] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <User className="h-4 w-4" aria-hidden="true" />
          </Link>

          <Dialog.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                aria-label="Open navigation menu"
                className="flex md:hidden h-11 w-11 items-center justify-center rounded-[4px] text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
              >
                <Menu className="h-6 w-6" aria-hidden="true" />
              </button>
            </Dialog.Trigger>

            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80" />
              <Dialog.Content className="fixed inset-0 z-50 flex flex-col bg-[#141414] p-6 focus:outline-none">
                <div className="flex items-center justify-between">
                  <Dialog.Title className="relative inline-flex items-center text-2xl font-extrabold tracking-tight text-[#E50914]">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 20"
                      className="pointer-events-none absolute -top-2 -left-2 h-4 w-5 -rotate-12"
                    >
                      <path
                        d="M3 14 C5 5, 13 2, 19 6 L21 10 C17 9, 14 11, 13 14 Z"
                        fill="#C81E2B"
                      />
                      <circle cx="20.5" cy="9.5" r="2.3" fill="#F8F5EE" />
                      <rect x="2" y="13" width="12.5" height="3.6" rx="1.8" fill="#F8F5EE" />
                    </svg>
                    <span>REEL</span>
                  </Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close navigation menu"
                      className="flex h-11 w-11 items-center justify-center rounded-[4px] text-white hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                    >
                      <X className="h-6 w-6" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <form onSubmit={handleSearchSubmit} className="mt-6">
                  <label htmlFor="reel-mobile-search" className="sr-only">
                    Search catalog
                  </label>
                  <div className="flex items-center gap-2 rounded-[4px] border border-white/25 bg-[#181818] px-3">
                    <Search className="h-4 w-4 text-[#b3b3b3]" aria-hidden="true" />
                    <input
                      id="reel-mobile-search"
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search movies and series"
                      className="h-11 w-full bg-transparent text-sm text-white placeholder:text-[#b3b3b3] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                    />
                  </div>
                </form>

                <nav aria-label="Mobile menu" className="mt-8 flex flex-col gap-2">
                  {navLinks.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex h-12 items-center rounded-[4px] px-3 text-lg font-medium text-white hover:bg-[#2a2a2a]"
                    >
                      {link.label}
                    </Link>
                  ))}
                  <div className="my-3 h-px bg-white/10" />
                  <p className="px-3 text-xs uppercase tracking-[0.08em] text-[#b3b3b3]">
                    Genres
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {[
                      "nollywood",
                      "christmas",
                      "action",
                      "comedy",
                      "sci-fi",
                      "horror",
                      "drama",
                      "animation",
                    ].map((slug) => (
                      <Link
                        key={slug}
                        href={`/genre/${slug}`}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`flex h-11 items-center rounded-[4px] px-3 text-sm capitalize hover:bg-[#2a2a2a] hover:text-white ${
                          slug === "nollywood"
                            ? "font-medium text-emerald-400"
                            : slug === "christmas"
                              ? "font-medium text-[#D8B979]"
                              : "text-[#b3b3b3]"
                        }`}
                      >
                        {slug === "christmas" ? "Holiday" : slug}
                      </Link>
                    ))}
                  </div>
                </nav>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </div>
    </header>
  );
}
