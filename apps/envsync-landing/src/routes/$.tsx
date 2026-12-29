import { createFileRoute } from "@tanstack/react-router";

import { NotFound } from "@/components/site/not-found";
import { hiddenSeo } from "@/lib/seo";

/**
 * Every address without a page. The build also visits `/404` through here and
 * writes `404.html`, which Cloudflare serves for any file it can't find.
 */
export const Route = createFileRoute("/$")({
  head: () =>
    hiddenSeo({ title: "Page not found | EnvSync", description: "There’s no page here." }),
  component: NotFound,
});
