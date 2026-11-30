export const surfaces = [
  { group: "Secrets", name: "Environments & secrets", line: "Pull staging. Gate production.", href: "/product/secrets" },
  { group: "Secrets", name: "Security & operations", line: "A diff, a decision, a rollback.", href: "/product/security" },
  { group: "Access", name: "Access & SSO", line: "A role that hides production.", href: "/product/access" },
  { group: "Access", name: "Certificates", line: "A leaf, or a CSR.", href: "/product/certificates" },
  { group: "OSS", name: "miniKMS", line: "A name in. An envelope out.", href: "/oss/minikms" },
  { group: "OSS", name: "Encryption", line: "One secret, three states.", href: "/oss/encryption" },
] as const;

export const surfaceGroups = ["Secrets", "Access", "OSS"] as const;
