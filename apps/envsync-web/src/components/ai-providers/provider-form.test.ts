import { describe, expect, test } from "bun:test";

import type { Provider } from "@/data/ai-providers.functions";
import { MAKERS } from "@/lib/ai-providers";

import { formOf, freeName, isPrivate, problemsOf, toInput } from "./provider-form";

const NOW: Provider = {
  id: "g1",
  name: "OpenAI",
  maker: "openai",
  address: "https://api.openai.com/v1",
  models: ["big", "small"],
  prices: [
    { model: "big", into: 3, out: 15 },
    { model: "small", into: 0.15, out: 0.6 },
  ],
  project: null,
  role: "Manager",
  limit: 12,
  spent: 0,
  stepUp: false,
  isDefault: true,
  hint: "1234",
  refused: false,
};
const filled = { ...formOf(null), name: "Ours", address: "https://llm.example.com/v1", key: "k", models: "a, b,a", limit: "5", into: "1", out: "2" };
const wrong = (form: typeof filled, closed = false) =>
  Object.entries(problemsOf(form, null, ["OpenAI"], closed)).flatMap(([field, problem]) => (problem ? [field] : []));

describe("problemsOf", () => {
  test("lets a filled form through", () => expect(wrong(filled)).toEqual([]));
  test("needs every part the API needs", () =>
    expect(wrong({ ...formOf(null) })).toEqual(["key", "models", "limit", "into", "out", "address", "name"]));
  test("refuses http, a company's own API and a taken name", () => {
    expect(wrong({ ...filled, address: "http://llm.example.com" })).toEqual(["address"]);
    expect(wrong({ ...filled, address: "https://api.cohere.com/v1" })).toEqual(["address"]);
    expect(wrong({ ...filled, name: "OpenAI" })).toEqual(["name"]);
    expect(wrong(filled, true)).toEqual(["address"]);
  });
  test("an edit needs no key and may keep its name", () =>
    expect(Object.values(problemsOf(formOf(NOW), NOW, ["OpenAI"], false)).some(Boolean)).toBe(false));
});

test("isPrivate knows the usual inside names", () => {
  for (const host of ["ollama", "llm.internal", "10.0.0.4", "172.20.1.1", "localhost"]) expect(isPrivate(host)).toBe(true);
  for (const host of ["llm.example.com", "172.32.0.1", "8.8.8.8"]) expect(isPrivate(host)).toBe(false);
});

test("freeName counts up", () => expect(freeName(MAKERS[0]!, ["OpenAI", "OpenAI 2"])).toBe("OpenAI 3"));

describe("toInput", () => {
  test("gives every model the price", () => {
    const input = toInput(filled, "openai-compatible", null);
    expect(input.models).toEqual(["a", "b"]);
    expect(input.prices).toEqual([
      { model: "a", into: 1, out: 2 },
      { model: "b", into: 1, out: 2 },
    ]);
  });
  test("keeps each model's own price and the key when neither was touched", () => {
    const input = toInput({ ...formOf(NOW), models: "big, small, new" }, "openai", NOW);
    expect(input.key).toBeUndefined();
    expect(input.prices).toEqual([...NOW.prices, { model: "new", into: 3, out: 15 }]);
  });
  test("a new price goes to all of them", () => {
    const input = toInput({ ...formOf(NOW), into: "4" }, "openai", NOW);
    expect(input.prices.map((one) => one.into)).toEqual([4, 4]);
  });
});
