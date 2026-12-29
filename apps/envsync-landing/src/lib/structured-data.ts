import { LINKS, TEAM_EMAIL } from "@/content/links";

export const ORIGIN = "https://envsync.cloud";

const ORGANIZATION = { "@id": `${ORIGIN}/#organization` };

/** What EnvSync is, for search engines. It goes on every page; `seo()` adds what is about one page. */
export const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      ...ORGANIZATION,
      "@type": "Organization",
      name: "EnvSync",
      url: `${ORIGIN}/`,
      logo: `${ORIGIN}/icon-512.png`,
      email: TEAM_EMAIL,
      sameAs: ["https://github.com/EnvSync-Cloud"],
    },
    {
      "@id": `${ORIGIN}/#website`,
      "@type": "WebSite",
      name: "EnvSync",
      url: `${ORIGIN}/`,
      inLanguage: "en",
      publisher: ORGANIZATION,
    },
    {
      "@id": `${ORIGIN}/#software`,
      "@type": "SoftwareApplication",
      name: "EnvSync",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Any",
      description: "Open source secret management for teams and the agents that work with them",
      url: `${ORIGIN}/`,
      image: `${ORIGIN}/share/home.png`,
      license: `${LINKS.github}/blob/main/LICENSE`,
      publisher: ORGANIZATION,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
  ],
};
