import { describe, it, expect } from "vitest";
import { GATEWAY_VERSION } from "../src/index.js";

describe("project setup", () => {
  it("loads ESM TypeScript modules in Vitest", () => {
    expect(GATEWAY_VERSION).toBe("1.0.0");
  });
});