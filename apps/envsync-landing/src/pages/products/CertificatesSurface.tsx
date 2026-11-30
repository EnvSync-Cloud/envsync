const certs = [
  { name: "billing-api", kind: "Leaf", expires: "12 Aug 2027", path: "Issued by the org CA" },
  { name: "payments-worker", kind: "CSR", expires: "02 Mar 2027", path: "Private key stayed on the box" },
  { name: "member · ava", kind: "Member", expires: "19 Jan 2027", path: "Issued by the org CA" },
];

export function CertificatesSurface() {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <table className="w-full text-left">
        <thead className="border-b border-border font-mono text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-normal">Name</th>
            <th className="px-4 py-3 font-normal">Kind</th>
            <th className="px-4 py-3 font-normal">Expires</th>
            <th className="hidden px-4 py-3 font-normal md:table-cell">Where the key lives</th>
          </tr>
        </thead>
        <tbody>
          {certs.map((cert) => (
            <tr key={cert.name} className="border-b border-border last:border-b-0">
              <td className="px-4 py-3 font-mono text-[13px] text-foreground">{cert.name}</td>
              <td className="px-4 py-3 text-[13px] text-accent-ink">{cert.kind}</td>
              <td className="px-4 py-3 font-mono text-[13px] text-muted-foreground">{cert.expires}</td>
              <td className="hidden px-4 py-3 text-[13px] text-muted-foreground md:table-cell">{cert.path}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
