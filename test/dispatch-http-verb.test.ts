/**
 * `echo design "VERB /path"` must respect the verb: a GET never gets idempotency (O-21), and a PUT, PATCH or DELETE
 * is a write, whatever words the path contains.
 */
import { describe, it, expect } from "vitest";
import { planDesign } from "../src/dispatch.js";

const tools = (endpoint: string): string[] => planDesign(endpoint).steps.map((s) => s.tool);

describe("dispatch routing: the HTTP verb", () => {
  it.each(["GET /orders", "GET /posts", "HEAD /bookings"])("'%s' is a read: no idempotency, limiter kept", (endpoint) => {
    expect(tools(endpoint)).not.toContain("idempotency");
    expect(tools(endpoint)).toContain("limiter");
  });

  it.each(["PUT /profile", "PATCH /profile", "DELETE /reports/7"])("'%s' is a write: limiter, then idempotency", (endpoint) => {
    expect(tools(endpoint)).toEqual(["limiter", "idempotency"]);
  });

  it("still classifies by keyword without a verb and path", () => {
    expect(tools("get or create order")).toContain("idempotency");
    expect(tools("POST /orders")).toContain("idempotency");
  });
});
