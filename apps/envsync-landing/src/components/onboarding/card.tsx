import type { ReactNode } from "react";

import { Haze } from "@/components/drawings/haze";
import { Main } from "@/components/page";

export function CardPage({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Main className="pt-[calc(72px_+_clamp(32px,7vh,80px))]">
      <section className="relative mx-auto grid min-h-[min(640px,70vh)] w-[min(100%,1120px)] place-items-center overflow-hidden rounded-panel bg-haze-ground px-3 py-12 inset-ring inset-ring-line max-md:py-3">
        <Haze look="stage" />
        <div className="relative w-[min(100%,480px)] rounded-card bg-frame p-8 inset-ring inset-ring-line max-md:p-5">
          <h1 tabIndex={-1} className="text-[30px] leading-[1.12] tracking-[-0.026em]">
            {title}
          </h1>
          {lead && <p className="mt-3 text-[17px] text-pretty text-muted wrap-anywhere">{lead}</p>}
          {children && <div className="mt-6 grid gap-5">{children}</div>}
        </div>
      </section>
    </Main>
  );
}
