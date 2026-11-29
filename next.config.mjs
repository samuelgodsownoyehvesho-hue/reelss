/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "image.tmdb.org",
        pathname: "/t/p/**",
      },
      {
        protocol: "https",
        hostname: "images.metahub.space",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "m.media-amazon.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "live.metahub.space",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "ia.media-imdb.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "**.aoneroom.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "**.hakunaymatata.com",
        pathname: "/**",
      },
    ],
  },
  serverExternalPackages: ["better-sqlite3", "ffmpeg-static"],
};

export default nextConfig;
