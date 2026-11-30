import { Link } from "react-router-dom";
import { ProductFrame } from "@/pages/products/ProductFrame";

const groups = [
  {
    label: "Secrets",
    items: [
      { name: "Environments & secrets", line: "Pull staging. Gate production.", href: "/product/secrets" },
      { name: "Security & operations", line: "A diff, a decision, a rollback.", href: "/product/security" },
    ],
  },
  {
    label: "Access",
    items: [
      { name: "Access & SSO", line: "Members, keys, and a role that hides production.", href: "/product/access" },
      { name: "Certificates", line: "A leaf, or a CSR whose key stays on the box.", href: "/product/certificates" },
    ],
  },
  {
    label: "OSS",
    items: [
      { name: "miniKMS", line: "A value in. An envelope out. A session to read it.", href: "/oss/minikms" },
      { name: "Encryption", line: "One secret, three states.", href: "/oss/encryption" },
    ],
  },
];

const Catalog = () => {
  return (
    <ProductFrame
      eyebrow="Products"
      title="Each feature is its own surface."
      lead="No shared diagram. Open a product and see the thing it does."
    >
      <div className="space-y-10">
        {groups.map((group) => (
          <section key={group.label}>
            <h2 className="font-mono text-[12px] uppercase tracking-[0.08em] text-muted-foreground">{group.label}</h2>
            <ul className="mt-3 divide-y divide-border border-y border-border">
              {group.items.map((item) => (
                <li key={item.href}>
                  <Link to={item.href} className="grid gap-1 py-4 md:grid-cols-[16rem_1fr] md:items-baseline">
                    <span className="text-[16px] text-foreground">{item.name}</span>
                    <span className="text-[14px] text-muted-foreground">{item.line}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </ProductFrame>
  );
};

export default Catalog;
