---
title: Reel Remux Server
emoji: 🎬
colorFrom: red
colorTo: gray
sdk: docker
app_port: 7860
---

# Reel MP4 Remux Server (Hugging Face Spaces)

Converts fragmented upstream MP4 streams into standard seekable (`faststart`) MP4 files with exact `Content-Length` and byte-range resume support, then auto-deletes temporary files shortly after download.

## Setup on Hugging Face Spaces

1. Create a new Space at https://huggingface.co/new-space
2. Choose **Docker** -> **Blank**
3. Upload all files inside `remux-server/` (`README.md`, `Dockerfile`, `package.json`, `remux-core.mjs`, `server.mjs`)
4. Optional **Space Secrets** (Settings -> Variables and secrets):
   - `REMUX_SECRET`: Shared random secret matching `REMUX_SECRET` in Vercel (recommended so only your site can sign download links)
   - `DOWNLOAD_API_KEY`: Upstream download API key if needed
5. Copy your Space URL (e.g. `https://your-name-reel-remux.hf.space`) into Vercel's `REMUX_SERVER_URL` environment variable and redeploy.
