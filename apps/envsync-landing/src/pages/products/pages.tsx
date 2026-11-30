import { ProductFrame } from "@/pages/products/ProductFrame";
import { AccessSurface } from "@/pages/products/AccessSurface";
import { CertificatesSurface } from "@/pages/products/CertificatesSurface";
import { EncryptionSurface } from "@/pages/products/EncryptionSurface";
import { MinikmsSurface } from "@/pages/products/MinikmsSurface";
import { SecretsSurface } from "@/pages/products/SecretsSurface";
import { SecuritySurface } from "@/pages/products/SecuritySurface";

export function SecretsProduct() {
  return (
    <ProductFrame
      eyebrow="Environments & secrets"
      title="Staging writes locally. Production waits."
      lead="One project. Three environments. A pull fills .env. A protected push does not touch production until the change request exists."
    >
      <SecretsSurface />
    </ProductFrame>
  );
}

export function SecurityProduct() {
  return (
    <ProductFrame
      eyebrow="Security & operations"
      title="The diff is the request."
      lead="Apply it or reject it. The audit line records which. The history under it is the previous push."
    >
      <SecuritySurface />
    </ProductFrame>
  );
}

export function CertificatesProduct() {
  return (
    <ProductFrame
      eyebrow="Certificates"
      title="A leaf, or a key that never arrives."
      lead="Issue a service leaf from the org CA, or sign a CSR. Expiry is a column."
    >
      <CertificatesSurface />
    </ProductFrame>
  );
}

export function AccessProduct() {
  return (
    <ProductFrame
      eyebrow="Access & SSO"
      title="The role decides the row."
      lead="Members, an API key, and SSO in one org. A role that cannot see production does not get that row."
    >
      <AccessSurface />
    </ProductFrame>
  );
}

export function MinikmsProduct() {
  return (
    <ProductFrame
      eyebrow="miniKMS"
      title="A name goes in. An envelope comes out."
      lead="Reading it back takes the org session. The value is not on this page."
    >
      <MinikmsSurface />
    </ProductFrame>
  );
}

export function EncryptionProduct() {
  return (
    <ProductFrame
      eyebrow="Encryption"
      title="One secret. Three states."
      lead="DATABASE_URL at rest, in the member key, and on the wire."
    >
      <EncryptionSurface />
    </ProductFrame>
  );
}
