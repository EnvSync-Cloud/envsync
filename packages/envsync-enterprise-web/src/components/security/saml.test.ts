import { describe, expect, test } from "bun:test";

import { lacksDefault, metadataProblem, readOwnMetadata, webAddress } from "./saml";

const file = `<EntityDescriptor entityID="https://idp.example/one"><IDPSSODescriptor>
  <KeyDescriptor><ds:X509Certificate>MIIC</ds:X509Certificate></KeyDescriptor>
  <SingleSignOnService Location="https://idp.example/sso"/></IDPSSODescriptor></EntityDescriptor>`;

describe("our own metadata", () => {
  test("gives the published addresses", () => {
    const xml = `<md:EntityDescriptor entityID="https://api.example/metadata?a=1&amp;b=2">
      <md:AssertionConsumerService Binding="POST" Location="https://api.example/acs/1" index="0"/>`;
    expect(readOwnMetadata(xml)).toEqual({
      name: "https://api.example/metadata?a=1&b=2",
      address: "https://api.example/acs/1",
    });
  });
  test("is nothing when an address is missing", () => {
    expect(readOwnMetadata('<EntityDescriptor entityID="https://api.example"/>')).toBeNull();
  });
});

describe("their metadata", () => {
  test("is fine with a name, a sign-in page and a certificate", () => {
    expect(metadataProblem(file)).toBeNull();
  });
  test("names the part that is missing", () => {
    expect(metadataProblem("https://idp.example/metadata")).toStartWith("Paste the whole file");
    expect(metadataProblem(file.replace("entityID", "id"))).toStartWith("Their name");
    expect(metadataProblem(file.replace("SingleSignOnService", "Other"))).toStartWith("Their sign-in page");
    expect(metadataProblem(file.replaceAll("X509Certificate", "Other"))).toStartWith("The certificate");
  });
});

describe("the default provider", () => {
  const one = { id: "1", on: true, isDefault: true };
  const two = { id: "2", on: true, isDefault: false };
  const three = { id: "3", on: true, isDefault: false };
  const off = { id: "4", on: false, isDefault: false };

  test("isn't needed for a single provider", () => {
    expect(lacksDefault([], {})).toBe(false);
    expect(lacksDefault([one, two], { id: "1", on: false, isDefault: false })).toBe(false);
    expect(lacksDefault([one, two], { id: "1", gone: true })).toBe(false);
  });
  test("can't be turned off or deleted while two others are on", () => {
    expect(lacksDefault([one, two, three], { id: "1", on: false, isDefault: false })).toBe(true);
    expect(lacksDefault([one, two, three], { id: "1", gone: true })).toBe(true);
    expect(lacksDefault([one, two, three], { id: "2", gone: true })).toBe(false);
  });
  test("is needed once a second one is on", () => {
    const plain = { ...one, isDefault: false };
    expect(lacksDefault([plain], {})).toBe(true);
    expect(lacksDefault([plain], { isDefault: true })).toBe(false);
    expect(lacksDefault([plain, off], { id: "4", on: true })).toBe(true);
    expect(lacksDefault([one, two], { id: "1", isDefault: false })).toBe(true);
    expect(lacksDefault([one, two], { id: "2", isDefault: true })).toBe(false);
  });
});

test("only web addresses are opened", () => {
  expect(webAddress("https://idp.example/sso?SAMLRequest=abc")).toBe("https://idp.example/sso?SAMLRequest=abc");
  expect(webAddress("javascript:alert(1)")).toBeNull();
  expect(webAddress("/sso")).toBeNull();
});
