/**
 * A tool call with a missing or wrongly typed argument must be an error, never a confident answer built from "" or 0.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEchoServer } from "../src/mcp-server.ts";

describe("echo MCP server: arguments are checked against inputSchema", () => {
  let client: Client;
  beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "echo-arguments-test", version: "0.0.0" }, { capabilities: {} });
    await createEchoServer().connect(serverTransport);
    await client.connect(clientTransport);
  });

  it("echo_key refuses a numeric or missing id instead of returning one shared key", async () => {
    const numeric = await client.callTool({ name: "echo_key", arguments: { entity: "user", id: 42 } });
    expect(numeric.isError).toBe(true);
    const missing = await client.callTool({ name: "echo_key", arguments: { entity: "user" } });
    expect(missing.isError).toBe(true);
  });

  it("echo_key refuses an empty id, which every caller without one would share", async () => {
    const empty = await client.callTool({ name: "echo_key", arguments: { entity: "user", id: "" } });
    expect(empty.isError).toBe(true);
  });

  it("echo_cost refuses rps sent as text instead of pricing it at $0", async () => {
    const text = await client.callTool({ name: "echo_cost", arguments: { algorithm: "sliding", rps: "1000" } });
    expect(text.isError).toBe(true);
  });

  it("valid calls, with or without optional arguments, still work", async () => {
    const key = await client.callTool({ name: "echo_key", arguments: { entity: "user", id: "42" } });
    expect(key.isError).toBeFalsy();
    const cost = await client.callTool({ name: "echo_cost", arguments: { algorithm: "sliding", rps: 1000 } });
    expect(cost.isError).toBeFalsy();
    const doctor = await client.callTool({ name: "echo_doctor", arguments: {} });
    expect(doctor.isError).toBeFalsy();
  });
});
