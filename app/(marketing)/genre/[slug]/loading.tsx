export default function GenreLoading() {
  return (
    <div className="mx-auto max-w-7xl space-y-8 px-[4vw] pb-16 pt-24">
      <div className="h-9 w-48 animate-pulse rounded bg-[#181818]" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((idx) => (
          <div
            key={idx}
            className="aspect-video w-full animate-pulse rounded-[4px] bg-[#181818]"
          />
        ))}
      </div>
    </div>
  );
}
