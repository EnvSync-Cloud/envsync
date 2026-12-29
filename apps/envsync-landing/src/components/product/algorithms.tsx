import { H2, Section } from "@/components/page";

interface Algorithm {
  use: string;
  name: string;
  stands: boolean;
  note?: string;
}

const ALGORITHMS: Algorithm[] = [
  {
    use: "Your values, and the keys around them",
    name: "AES-256-GCM",
    stands: true,
    note: "NIST’s highest category",
  },
  {
    use: "Your organization’s lock",
    name: "X-Wing (ML-KEM-768 and X25519), over HPKE",
    stands: true,
    note: "In post-quantum mode. Otherwise P-384, which doesn’t",
  },
  { use: "Making one key from another", name: "HKDF-SHA256", stands: true },
  { use: "Linking the log", name: "SHA-256", stands: true },
  {
    use: "Splitting the root key",
    name: "Shamir’s secret sharing, any number of people",
    stands: true,
    note: "No computer helps with too few parts",
  },
  {
    use: "Each project’s own lock",
    name: "RSA-3072 with OAEP",
    stands: false,
    note: "It sits inside the two locks above",
  },
  { use: "Certificates and sessions", name: "ECDSA with P-384 and P-256", stands: false },
  { use: "The connection to miniKMS", name: "Mutual TLS with elliptic curves", stands: false },
];

const CELL =
  "border-t border-t-line py-4 pr-4 text-left align-top max-md:w-auto! max-md:border-0 max-md:p-0";
const HEAD = "py-2 pr-4 text-left text-[15px] font-normal text-muted";

export function Algorithms() {
  return (
    <Section className="max-md:px-2">
      <H2>Every algorithm, and what it’s for</H2>
      <table className="mt-4 w-full border-collapse text-[17px]">
        <thead className="max-md:hidden">
          <tr>
            <th scope="col" className={HEAD}>
              Used for
            </th>
            <th scope="col" className={HEAD}>
              What it is
            </th>
            <th scope="col" className={HEAD}>
              Against a quantum computer
            </th>
          </tr>
        </thead>
        <tbody>
          {ALGORITHMS.map(({ use, name, stands, note }) => (
            <tr
              key={use}
              className="max-md:py-3 max-md:px-0 max-md:border-t max-md:border-t-line max-md:grid"
            >
              <th scope="row" className={`${CELL} w-[32%] font-medium`}>
                {use}
              </th>
              <td className={`${CELL} w-[34%] text-muted`}>{name}</td>
              <td className={CELL}>
                <span className="font-normal text-muted md:hidden">Quantum: </span>
                <b
                  className={`block font-medium max-md:inline ${stands ? "text-accent-ink" : "text-muted"}`}
                >
                  {stands ? "Holds" : "Not yet"}
                  {note && <span className="md:hidden">. </span>}
                </b>
                {note && <span className="text-[15px] text-muted">{note}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
