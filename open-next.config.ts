// OpenNext adapts the standard `next build` output to run on Cloudflare Workers.
// No incremental cache is configured: every page in the portal is per-user and rendered on request.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
