import { Link } from "react-router-dom";
import Footer from "@/components/Footer";
import Header from "@/components/Header";
import { surfaceGroups, surfaces } from "@/pages/products/surfaces";

export function Catalog() {
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-16 sm:px-8">
            <p className="inline-flex rounded-md border border-border px-2 py-1 font-mono text-[12px] text-accent-ink">Products</p>
            <h1 className="mt-6 max-w-3xl text-h1 font-medium text-balance text-foreground">Each feature is its own surface.</h1>
            <p className="mt-5 max-w-2xl text-lead text-muted-foreground">Open one. The page shows the thing that feature does.</p>
          </div>
        </section>
        <div className="mx-auto max-w-[1100px] space-y-10 px-4 py-12 sm:px-8">
          {surfaceGroups.map((group) => (
            <section key={group}>
              <h2 className="font-mono text-[12px] uppercase tracking-[0.08em] text-muted-foreground">{group}</h2>
              <ul className="mt-3 divide-y divide-border border-y border-border">
                {surfaces.filter((item) => item.group === group).map((item) => (
                  <li key={item.href}>
                    <Link to={item.href} className="grid gap-1 py-4 md:grid-cols-[16rem_1fr]">
                      <span className="text-foreground">{item.name}</span>
                      <span className="text-[14px] text-muted-foreground">{item.line}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}
