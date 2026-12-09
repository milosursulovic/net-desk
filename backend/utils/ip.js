const PRIVATE_V4 =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/;

export function isValidIPv4(ip) {
  if (typeof ip !== "string") return false;
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return false;
  return parts.every(
    (p) => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255,
  );
}

export function numericToIp(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

export function ipToNumeric(ip) {
  if (!isValidIPv4(ip)) throw new Error(`Invalid IPv4: ${ip}`);
  // The trailing >>> 0 matters, not decoration: JS bitwise ops work on
  // signed 32-bit ints, so any IP whose first octet is >= 128 would
  // overflow into a negative number without this unsigned shift - it
  // would still sort correctly relative to other IPs, but comparisons
  // against a stored ip_numeric value would be wrong.
  return (
    ip.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0
  );
}

export const isPrivateIPv4 = (ip) => PRIVATE_V4.test(ip);

// The managed fleet's subnets: bolnica 10.230.62.0/23, dom_zdravlja 10.160.64.0/21.
const FLEET_SUBNETS = [
  ["10.230.62.0", 23],
  ["10.160.64.0", 21],
];

/** req.ip on a dual-stack socket comes as "::ffff:a.b.c.d" - strip the prefix. */
function normalizeRemoteIp(ip) {
  if (typeof ip !== "string") return null;
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  return isValidIPv4(v4) ? v4 : null;
}

export function isFleetIPv4(ip) {
  if (!isValidIPv4(ip)) return false;
  const n = ipToNumeric(ip);
  return FLEET_SUBNETS.some(([base, bits]) => {
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((ipToNumeric(base) & mask) >>> 0);
  });
}

/**
 * The agent/Manager reports "the first IPv4 of an active adapter", which on a
 * machine with two NICs (e.g. a lab PC also on an instrument 192.168.1.x
 * network) is often the non-fleet one - the server can't ping it and the
 * computer shows as offline. The TCP source address the request actually
 * came from is the fleet one in that case, so prefer it. The reported
 * address is kept whenever it is already a fleet address (or when neither is).
 */
export function pickFleetIp(reportedIp, remoteIp) {
  if (isFleetIPv4(reportedIp)) return reportedIp;
  const remote = normalizeRemoteIp(remoteIp);
  return isFleetIPv4(remote) ? remote : reportedIp;
}
