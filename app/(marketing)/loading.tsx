export default function HomeLoading() {
  return (
    <div className="pb-12">
      <div className="h-[88vh] min-h-[480px] max-h-[720px] w-full animate-pulse bg-[#181818]" />
      <div className="space-y-8 px-[4vw] pt-8">
        {[1, 2, 3].map((row) => (
          <div key={row} className="space-y-3">
            <div className="h-6 w-40 animate-pulse rounded bg-[#2a2a2a]" />
            <div className="flex gap-2 overflow-hidden">
              {[1, 2, 3, 4, 5].map((card) => (
                <div
                  key={card}
                  className="aspect-video w-[62vw] sm:w-[32vw] md:w-[24vw] lg:w-[19vw] shrink-0 animate-pulse rounded-[4px] bg-[#181818]"
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
