import { expect, test } from "bun:test";

import { clearSignedText, sameText } from "./clear-signed";

const message = [
  "-----BEGIN PGP SIGNED MESSAGE-----",
  "Hash: SHA512",
  "",
  "Release 1.2",
  "- - one fix",
  "",
  "- -----END",
  "-----BEGIN PGP SIGNATURE-----",
  "",
  "wnUEARYK",
  "-----END PGP SIGNATURE-----",
].join("\n");

test("reads the text out of a clear-signed message", () => {
  expect(clearSignedText(message)).toBe("Release 1.2\n- one fix\n\n-----END");
  expect(clearSignedText(message.replaceAll("\n", "\r\n"))).toContain("- one fix");
});

test("a signature on its own has no text", () => {
  expect(clearSignedText("-----BEGIN PGP SIGNATURE-----\n\nwnUE\n-----END PGP SIGNATURE-----")).toBeNull();
});

test("line endings and trailing spaces don't count, words do", () => {
  expect(sameText("one  \r\ntwo", "one\ntwo")).toBe(true);
  expect(sameText("one\ntwo", "one\ntoo")).toBe(false);
});
