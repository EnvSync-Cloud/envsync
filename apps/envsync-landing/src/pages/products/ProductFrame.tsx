import type { ReactNode } from "react";
import Footer from "@/components/Footer";
import Header from "@/components/Header";

export function ProductFrame({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-16 text-left sm:px-8">
            <p className="font-mono text-mono-label uppercase text-accent-ink">{eyebrow}</p>
            <h1 className="mt-4 max-w-3xl text-h1 font-medium text-balance text-foreground">{title}</h1>
            <p className="mt-6 max-w-2xl text-lead text-muted-foreground">{lead}</p>
          </div>
        </section>
        <section>
          <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">{children}</div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
