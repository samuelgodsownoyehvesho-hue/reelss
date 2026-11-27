import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.APP_URL?.trim() || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/sitemap.xml", "/sitemap/"],
        disallow: ["/api/", "/watch/"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
