// Redirects browser access via the public IP (NAT 77.46.143.105:3000 ->
// this server) to the public hostname, which is the only external address
// with a publicly trusted certificate (SNI, see config/ssl.js).
//
// Never redirected: endpoints used by software on managed PCs rather than by
// browsers - agents (/api/agents, agent API key), Managers (/api/managers,
// Manager API key) and the credential-less file downloads used by deploy
// scripts/agents (/uploads/downloads). If one of them were ever pointed at the
// public IP, a redirect to the Let's Encrypt certificate could break it on
// Windows 7 (missing root/TLS support) - better to keep answering as is.
// WebSocket upgrades (VNC/file-transfer relays) never reach Express at all.
const DEVICE_PATH_PREFIXES = ["/api/agents", "/api/managers", "/uploads/downloads"];

function isDevicePath(path) {
  return DEVICE_PATH_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** "Host" header without the port, lower-cased ("[::1]:3000" -> "[::1]"). */
function hostWithoutPort(hostHeader) {
  if (typeof hostHeader !== "string") return "";
  const host = hostHeader.trim().toLowerCase();
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0];
}

export function parseHostList(value) {
  return String(value || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function createPublicHostRedirect({ fromHosts, publicHostname, port }) {
  const from = new Set(fromHosts);
  if (!publicHostname || from.size === 0) {
    return (_req, _res, next) => next();
  }
  const target = `https://${publicHostname}:${port}`;

  return (req, res, next) => {
    if (!from.has(hostWithoutPort(req.headers.host))) return next();
    if (isDevicePath(req.path)) return next();
    // 308 keeps the method and body for non-GET requests; 301 for GET/HEAD.
    const status = req.method === "GET" || req.method === "HEAD" ? 301 : 308;
    return res.redirect(status, target + req.originalUrl);
  };
}
