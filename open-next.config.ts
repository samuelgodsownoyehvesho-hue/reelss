import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Uses dummy incremental cache so Cloudflare Free Tier works without requiring an R2 bucket.
export default defineCloudflareConfig({});
