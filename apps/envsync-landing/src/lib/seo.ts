import { SEARCH_PAGES, shareImage } from "@/content/search";
import { ORIGIN } from "@/lib/structured-data";

export const SHARE_SIZE = { width: 1200, height: 630 };

type Tags = { title: string; description: string };

const social = ({ title, description }: Tags, path: string, headline: string) => [
  { property: "og:site_name", content: "EnvSync" },
  { property: "og:locale", content: "en_US" },
  { property: "og:type", content: "website" },
  { property: "og:title", content: title },
  { property: "og:description", content: description },
  { property: "og:image", content: `${ORIGIN}${shareImage(path)}` },
  { property: "og:image:type", content: "image/png" },
  { property: "og:image:width", content: String(SHARE_SIZE.width) },
  { property: "og:image:height", content: String(SHARE_SIZE.height) },
  { property: "og:image:alt", content: `EnvSync. ${headline}` },
  { name: "twitter:card", content: "summary_large_image" },
  { name: "twitter:title", content: title },
  { name: "twitter:description", content: description },
  { name: "twitter:image", content: `${ORIGIN}${shareImage(path)}` },
  { name: "twitter:image:alt", content: `EnvSync. ${headline}` },
];

/** Where the page sits, for the trail a search engine shows above its title. */
const trail = (path: string, crumb: string) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "EnvSync", item: `${ORIGIN}/` },
    { "@type": "ListItem", position: 2, name: crumb, item: `${ORIGIN}${path}` },
  ],
});

/** Head tags for a page in `SEARCH_PAGES`. `facts` is anything else schema.org has a word for. */
export function seo(path: string, facts: object[] = []) {
  const page = SEARCH_PAGES[path];
  if (!page) throw new Error(`${path} is missing from SEARCH_PAGES`);
  const data = page.crumb ? [trail(path, page.crumb), ...facts] : facts;
  return {
    meta: [
      { title: page.title },
      { name: "description", content: page.description },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:url", content: `${ORIGIN}${path}` },
      ...social(page, path, page.headline),
    ],
    links: [{ rel: "canonical", href: `${ORIGIN}${path}` }],
    scripts: data.map((item) => ({
      type: "application/ld+json",
      children: JSON.stringify(item),
    })),
  };
}

/** Head tags for a page that should stay out of search. A shared link still gets a preview. */
export function hiddenSeo(tags: Tags) {
  return {
    meta: [
      { title: tags.title },
      { name: "description", content: tags.description },
      { name: "robots", content: "noindex" },
      ...social(tags, "/", SEARCH_PAGES["/"].headline),
    ],
  };
}
