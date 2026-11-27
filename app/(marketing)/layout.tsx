import React, { Suspense } from "react";
import { Nav } from "@/components/nav";
import { Footer } from "@/components/footer";

export default function MarketingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="flex min-h-dvh flex-col bg-[#141414]">
      <Suspense fallback={<div className="h-16" />}>
        <Nav />
      </Suspense>
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
