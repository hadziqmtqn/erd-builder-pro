import { describe, expect, it } from "vitest";
import { assertMcpInstallMode } from "./service.js";

describe("MCP safety boundary", () => {
  it("rejects web modes", () => {
    expect(() => assertMcpInstallMode("web")).toThrow(/Desktop and CLI/);
    expect(() => assertMcpInstallMode("cli")).not.toThrow();
  });
});
