import Link from "next/link";

export const dynamic = "force-dynamic";

export default function ServerError() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-6 py-24 text-center bg-[#141414] text-white">
      <div className="max-w-md space-y-4 rounded-[8px] bg-[#181818] p-8 ring-1 ring-white/10">
        <h1 className="text-2xl font-bold">Server error</h1>
        <p className="text-sm text-[#b3b3b3]">Something went wrong on our servers. Please try again later.</p>
        <Link
          href="/"
          className="inline-flex h-10 items-center justify-center rounded-[4px] bg-[#E50914] px-5 text-sm font-semibold text-white hover:bg-[#c80812]"
        >
          Back to Browse
        </Link>
      </div>
    </div>
  );
}
