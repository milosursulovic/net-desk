import fs from "fs";
import {
  SSL_KEY,
  SSL_CERT,
  SSL_PUBLIC_HOSTNAME,
  SSL_PUBLIC_KEY,
  SSL_PUBLIC_CERT,
} from "./env.js";

// Windows 7 agents (.NET Framework 4.5.2, ServicePointManager.SecurityProtocol
// = Tls12) without the KB4019276 update lack ECDHE/AES-GCM cipher suites -
// Node's modern default cipher set leaves them without a single suite in
// common with the server, so the TLS handshake fails (.NET reports it
// confusingly as "remote certificate is invalid"). We explicitly add the
// RSA/CBC suites older Windows 7 clients offer as a fallback, with
// honorCipherOrder so modern clients still get the stronger ECDHE/GCM suites
// first in the list. minVersion stays TLS 1.2 (nothing weaker is allowed).
const CIPHERS = [
  "ECDHE-RSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES256-GCM-SHA384",
  "ECDHE-RSA-AES128-SHA256",
  "ECDHE-RSA-AES256-SHA384",
  "AES128-GCM-SHA256",
  "AES256-GCM-SHA384",
  "AES128-SHA256",
  "AES256-SHA256",
  "AES128-SHA",
  "AES256-SHA",
].join(":");

// Shared by the default certificate and the SNI one, so both get the same
// Windows 7-compatible handshake.
export const TLS_OPTIONS = {
  minVersion: "TLSv1.2",
  ciphers: CIPHERS,
  honorCipherOrder: true,
};

export const getSslOptions = () => {
  if (!fs.existsSync(SSL_KEY) || !fs.existsSync(SSL_CERT)) {
    console.error("❌ SSL files don't exist at provided paths");
    process.exit(1);
  }
  return {
    key: fs.readFileSync(SSL_KEY),
    cert: fs.readFileSync(SSL_CERT),
    ...TLS_OPTIONS,
  };
};

// Serves the public certificate only to clients sending `hostname` via SNI;
// everyone else (agents connecting by IP send no SNI) keeps the default one.
// A misconfiguration only logs a warning - it must never take the server
// down, or the whole agent fleet loses its connection.
export const addPublicCertContext = (
  server,
  { hostname = SSL_PUBLIC_HOSTNAME, keyPath = SSL_PUBLIC_KEY, certPath = SSL_PUBLIC_CERT } = {},
) => {
  const setCount = [hostname, keyPath, certPath].filter(Boolean).length;
  if (setCount === 0) return false;
  if (setCount < 3) {
    console.warn(
      "⚠️ SSL_PUBLIC_HOSTNAME, SSL_PUBLIC_KEY and SSL_PUBLIC_CERT must all be set - serving only the default certificate",
    );
    return false;
  }

  try {
    server.addContext(hostname, {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
      ...TLS_OPTIONS,
    });
  } catch (err) {
    console.warn(
      `⚠️ Public certificate for ${hostname} not loaded (${err?.message || err}) - serving only the default certificate`,
    );
    return false;
  }

  console.log(`🔐 Public certificate loaded for ${hostname} (SNI)`);
  return true;
};
