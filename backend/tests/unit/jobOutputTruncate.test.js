import { describe, it, expect } from "vitest";
import { truncateToBytes } from "../../services/agentJobs.service.js";

describe("truncateToBytes (agent job output)", () => {
  it("leaves text within the limit (and null) untouched", () => {
    expect(truncateToBytes("abc", 10)).toBe("abc");
    expect(truncateToBytes(null, 10)).toBeNull();
  });

  it("cuts oversized text to at most maxBytes and says it was truncated", () => {
    const out = truncateToBytes("x".repeat(5000), 1000);
    expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(1000);
    expect(out.startsWith("xxx")).toBe(true);
    expect(out).toContain("izlaz skraćen");
    expect(out).toContain("od 5000 bajtova");
  });

  it("never leaves a broken multi-byte character at the cut", () => {
    const out = truncateToBytes("š".repeat(3000), 1001);
    expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(1001);
    expect(out).not.toContain("�");
  });
});
