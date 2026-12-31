import { describe, expect, test } from "bun:test";

import { addressOf, addressProblem, blankDestination, configOf, headersProblem } from "./destinations";

const form = (change: Partial<typeof blankDestination>) => ({ ...blankDestination, ...change });

describe("the settings for each tool", () => {
  test("Datadog, Splunk and Sumo Logic", () => {
    expect(configOf(form({ key: " k " }))).toEqual({ api_key: "k", site: "datadoghq.com" });
    expect(configOf(form({ kind: "splunk", key: "t", url: "https://s.example/collector " }))).toEqual({
      token: "t",
      endpoint: "https://s.example/collector",
    });
    expect(configOf(form({ kind: "sumo-logic", url: "https://c.example/x" }))).toEqual({
      url: "https://c.example/x",
    });
  });
  test("Fluentd, both ways", () => {
    expect(configOf(form({ kind: "fluentd", host: "logs.internal" }))).toEqual({
      protocol: "forward",
      host: "logs.internal",
      port: 24224,
      tag: "envsync.audit",
    });
    expect(configOf(form({ kind: "fluentd", how: "http", url: "http://f.example", list: false }))).toEqual({
      protocol: "http",
      endpoint: "http://f.example",
      tag: "envsync.audit",
      json_array: false,
    });
  });
  test("headers keep what comes after the first colon", () => {
    const headers = "stream-name: default\n\nX-Url: https://a.example:80";
    expect(configOf(form({ kind: "otlp", url: "https://o.example", headers }))).toEqual({
      endpoint: "https://o.example",
      headers: { "stream-name": "default", "X-Url": "https://a.example:80" },
    });
    expect(headersProblem(headers)).toBeNull();
    expect(headersProblem("nothing here")).toStartWith("Write each one");
    expect(headersProblem(": no name")).toStartWith("Write each one");
  });
});

test("plain http is only for tools inside the network", () => {
  expect(addressProblem(form({ kind: "logstash", url: "http://logs.internal:8080" }))).toBeNull();
  expect(addressProblem(form({ kind: "splunk", url: "http://splunk.example" }))).not.toBeNull();
  expect(addressProblem(form({ kind: "otlp", url: "ftp://o.example" }))).not.toBeNull();
  expect(addressProblem(form({ kind: "splunk", url: "splunk.example" }))).not.toBeNull();
});

test("an address never shows what could be a key", () => {
  expect(addressOf("datadog", { site: "datadoghq.eu" })).toBe("http-intake.logs.datadoghq.eu");
  expect(addressOf("otlp", { endpoint: "https://me:secret@o.example/v1?token=abc" })).toBe("o.example/v1");
  expect(addressOf("logstash", { endpoint: "http://l.example:8080" })).toBe("http://l.example:8080");
  expect(addressOf("fluentd", { host: "logs.internal", port: 24224 })).toBe("logs.internal:24224");
  expect(addressOf("sumo-logic", {})).toBeNull();
});
