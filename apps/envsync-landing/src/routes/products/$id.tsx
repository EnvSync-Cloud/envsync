import { createFileRoute, notFound } from "@tanstack/react-router";

import { GoodToKnow, NextPages, StartActions } from "@/components/article-parts";
import { button } from "@/components/ui/button";
import { Arrow } from "@/components/ui/icon";
import { BODIES } from "@/components/nearby-parts";
import { Main, PageHead } from "@/components/page";
import { LINKS } from "@/content/links";
import { isProductId, PRODUCT_IDS, PRODUCTS } from "@/content/products";
import { preloadAll } from "@/lib/nearby";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/products/$id")({
  loader: async ({ params: { id } }) => {
    if (!isProductId(id)) throw notFound();
    const { Body, inside } = BODIES[id];
    await preloadAll([Body, ...inside]);
    return id;
  },
  head: ({ loaderData: id }) => (id ? seo(`/products/${id}`) : {}),
  component: ProductPage,
});

const ReadTheCode = (
  <a href={LINKS.minikms} className={button("soft", "lg", "max-md:w-full")}>
    Read the code <Arrow />
  </a>
);

function ProductPage() {
  const id = Route.useLoaderData();
  const { name, title, lead, know } = PRODUCTS[id];
  const { Body } = BODIES[id];
  return (
    <Main>
      <PageHead title={title} lead={lead} back={{ href: "/#products", name }}>
        <StartActions second={id === "minikms" ? ReadTheCode : undefined} />
      </PageHead>
      <Body />
      <GoodToKnow items={know} />
      <NextPages
        label="The other products"
        pages={PRODUCT_IDS.filter((other) => other !== id).map((other) => ({
          href: `/products/${other}`,
          ...PRODUCTS[other],
        }))}
      />
    </Main>
  );
}
