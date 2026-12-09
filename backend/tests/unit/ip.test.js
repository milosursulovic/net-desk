import { describe, it, expect } from "vitest";
import { isValidIPv4, ipToNumeric, isPrivateIPv4, isFleetIPv4, pickFleetIp } from "../../utils/ip.js";

describe("isValidIPv4", () => {
  it("accepts valid addresses", () => {
    expect(isValidIPv4("10.230.62.81")).toBe(true);
    expect(isValidIPv4("0.0.0.0")).toBe(true);
    expect(isValidIPv4("255.255.255.255")).toBe(true);
  });

  it("rejects malformed addresses", () => {
    expect(isValidIPv4("10.230.62")).toBe(false);
    expect(isValidIPv4("10.230.62.81.1")).toBe(false);
    expect(isValidIPv4("10.230.62.256")).toBe(false);
    expect(isValidIPv4("not.an.ip.addr")).toBe(false);
    expect(isValidIPv4("")).toBe(false);
    expect(isValidIPv4(null)).toBe(false);
    expect(isValidIPv4(undefined)).toBe(false);
    expect(isValidIPv4(12345)).toBe(false);
  });
});

describe("ipToNumeric", () => {
  it("converts an IPv4 address to its numeric form", () => {
    expect(ipToNumeric("0.0.0.1")).toBe(1);
    expect(ipToNumeric("0.0.1.0")).toBe(256);
    expect(ipToNumeric("255.255.255.255")).toBe(4294967295);
  });

  it("is monotonic for ascending addresses (used for ORDER BY ip_numeric)", () => {
    expect(ipToNumeric("10.230.62.4")).toBeLessThan(ipToNumeric("10.230.62.5"));
    expect(ipToNumeric("10.230.62.255")).toBeLessThan(ipToNumeric("10.230.63.0"));
  });

  it("throws on an invalid address rather than returning garbage", () => {
    expect(() => ipToNumeric("not an ip")).toThrow();
  });
});

describe("isPrivateIPv4", () => {
  it("recognizes RFC1918 private ranges", () => {
    expect(isPrivateIPv4("10.230.62.81")).toBe(true);
    expect(isPrivateIPv4("192.168.1.1")).toBe(true);
    expect(isPrivateIPv4("172.16.0.1")).toBe(true);
    expect(isPrivateIPv4("172.31.255.255")).toBe(true);
  });

  it("rejects public addresses and the adjacent 172.x range", () => {
    expect(isPrivateIPv4("8.8.8.8")).toBe(false);
    expect(isPrivateIPv4("172.32.0.1")).toBe(false);
    expect(isPrivateIPv4("172.15.0.1")).toBe(false);
  });
});

describe("pickFleetIp", () => {
  it("keeps a reported fleet address", () => {
    expect(pickFleetIp("10.230.62.15", "10.160.64.20")).toBe("10.230.62.15");
    expect(pickFleetIp("10.160.71.200", "10.230.63.1")).toBe("10.160.71.200");
  });

  it("prefers the fleet source address over a non-fleet reported one", () => {
    expect(pickFleetIp("192.168.1.27", "10.160.64.129")).toBe("10.160.64.129");
    expect(pickFleetIp("192.168.1.27", "::ffff:10.230.63.40")).toBe("10.230.63.40");
  });

  it("keeps the reported address when the source is not a fleet address either", () => {
    expect(pickFleetIp("192.168.1.27", "77.46.143.105")).toBe("192.168.1.27");
    expect(pickFleetIp("192.168.1.27", undefined)).toBe("192.168.1.27");
  });

  it("treats only 10.230.62.0/23 and 10.160.64.0/21 as fleet", () => {
    expect(isFleetIPv4("10.230.64.1")).toBe(false);
    expect(isFleetIPv4("10.230.61.255")).toBe(false);
    expect(isFleetIPv4("10.160.72.0")).toBe(false);
    expect(isFleetIPv4("10.160.63.255")).toBe(false);
    expect(isFleetIPv4("not-an-ip")).toBe(false);
  });
});
