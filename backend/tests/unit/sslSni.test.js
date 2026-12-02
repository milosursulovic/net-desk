import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import https from "https";
import tls from "tls";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { TLS_OPTIONS, addPublicCertContext } from "../../config/ssl.js";

// Node can't build X.509 certificates itself, so they're generated with the
// openssl CLI (PATH, or the copy bundled with Git for Windows).
function findOpenssl() {
  const candidates = [
    "openssl",
    "C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
    "C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe",
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ["version"], { stdio: "ignore" });
      return bin;
    } catch {
      // try the next one
    }
  }
  return null;
}

const OPENSSL = findOpenssl();
const PUBLIC_HOST = "netdesk.public.test";

function makeCert(dir, name, cn) {
  const keyPath = path.join(dir, `${name}.key`);
  const certPath = path.join(dir, `${name}.crt`);
  execFileSync(
    OPENSSL,
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath,
      "-days", "1", "-subj", `/CN=${cn}`],
    { stdio: "ignore" },
  );
  return { keyPath, certPath };
}

function peerCommonName(port, servername) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      { host: "127.0.0.1", port, servername, rejectUnauthorized: false },
      () => {
        const cn = socket.getPeerCertificate().subject?.CN;
        socket.end();
        resolve(cn);
      },
    );
    socket.on("error", reject);
  });
}

describe.skipIf(!OPENSSL)("SNI: public certificate next to the default one", () => {
  let dir;
  let server;
  let port;
  let defaultCert;
  let publicCert;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "netdesk-sni-"));
    defaultCert = makeCert(dir, "default", "default.test");
    publicCert = makeCert(dir, "public", PUBLIC_HOST);

    server = https.createServer(
      {
        key: fs.readFileSync(defaultCert.keyPath),
        cert: fs.readFileSync(defaultCert.certPath),
        ...TLS_OPTIONS,
      },
      (_req, res) => res.end("ok"),
    );
    const loaded = addPublicCertContext(server, {
      hostname: PUBLIC_HOST,
      keyPath: publicCert.keyPath,
      certPath: publicCert.certPath,
    });
    expect(loaded).toBe(true);

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("a client without SNI (an agent connecting by IP) gets the default certificate", async () => {
    // servername "" = don't send the SNI extension at all
    expect(await peerCommonName(port, "")).toBe("default.test");
  });

  it("a client asking for the public hostname gets the public certificate", async () => {
    expect(await peerCommonName(port, PUBLIC_HOST)).toBe(PUBLIC_HOST);
  });

  it("a client asking for any other hostname gets the default certificate", async () => {
    expect(await peerCommonName(port, "other.example.test")).toBe("default.test");
  });

  it("partial or broken config only warns and leaves the server on the default certificate", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fakeServer = { addContext: vi.fn() };
    try {
      expect(addPublicCertContext(fakeServer, { hostname: PUBLIC_HOST, keyPath: "", certPath: "" })).toBe(false);
      expect(fakeServer.addContext).not.toHaveBeenCalled();

      const realServer = https.createServer({
        key: fs.readFileSync(defaultCert.keyPath),
        cert: fs.readFileSync(defaultCert.certPath),
      });
      expect(
        addPublicCertContext(realServer, {
          hostname: PUBLIC_HOST,
          keyPath: path.join(dir, "missing.key"),
          certPath: publicCert.certPath,
        }),
      ).toBe(false);
      // key from one pair, cert from the other -> createSecureContext throws
      expect(
        addPublicCertContext(realServer, {
          hostname: PUBLIC_HOST,
          keyPath: defaultCert.keyPath,
          certPath: publicCert.certPath,
        }),
      ).toBe(false);
      expect(warn).toHaveBeenCalledTimes(3);
    } finally {
      warn.mockRestore();
    }
  });

  it("nothing configured is a silent no-op", () => {
    const fakeServer = { addContext: vi.fn() };
    expect(addPublicCertContext(fakeServer, { hostname: "", keyPath: "", certPath: "" })).toBe(false);
    expect(fakeServer.addContext).not.toHaveBeenCalled();
  });
});
