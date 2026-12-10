import { describe, it, expect, afterEach, vi } from "vitest";
import request from "supertest";

const PUBLIC_IP = "77.46.143.105";
const DOMAIN = "netdesk.zcbor.org.rs";

// config/env.js reads process.env at import time, so each scenario stubs the
// variables and loads a fresh copy of the real app.
async function appWith(env) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { createApp } = await import("../../app.js");
  const { PORT } = await import("../../config/env.js");
  return { app: createApp(), port: PORT };
}

const configured = { SSL_PUBLIC_HOSTNAME: DOMAIN, SSL_PUBLIC_REDIRECT_FROM: `${PUBLIC_IP}, 192.0.2.10,Legacy.Example` };

describe("public-IP -> public hostname redirect (real Express app)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("GET via the public IP -> 301 to the domain with the same path and query", async () => {
    const { app, port } = await appWith(configured);
    const res = await request(app).get("/agents/60?tab=jobs").set("Host", `${PUBLIC_IP}:3000`);
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`https://${DOMAIN}:${port}/agents/60?tab=jobs`);
  });

  it("GET / via the public IP -> 301 to the domain root", async () => {
    const { app, port } = await appWith(configured);
    const res = await request(app).get("/").set("Host", `${PUBLIC_IP}:3000`);
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`https://${DOMAIN}:${port}/`);
  });

  it("matches every listed host, trimmed and case-insensitively", async () => {
    const { app } = await appWith(configured);
    const res = await request(app).get("/health").set("Host", "192.0.2.10:3000");
    expect(res.status).toBe(301);
    const mixed = await request(app).get("/health").set("Host", "LEGACY.example:3000");
    expect(mixed.status).toBe(301);
  });

  it("POST via the public IP -> 308 (method and body preserved)", async () => {
    const { app, port } = await appWith(configured);
    const res = await request(app)
      .post("/api/auth/login")
      .set("Host", `${PUBLIC_IP}:3000`)
      .send({ username: "x", password: "y" });
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe(`https://${DOMAIN}:${port}/api/auth/login`);
  });

  it("never redirects agent, Manager or download endpoints, even via the public IP", async () => {
    const { app } = await appWith(configured);
    for (const path of [
      "/api/agents/heartbeat",
      "/api/agents/jobs/1/result",
      "/api/managers/heartbeat",
      "/uploads/downloads/rootCA.pem",
    ]) {
      const res = await request(app).post(path).set("Host", `${PUBLIC_IP}:3000`).send({});
      expect(res.status, path).not.toBe(301);
      expect(res.status, path).not.toBe(308);
      expect(res.headers.location, path).toBeUndefined();
    }
  });

  it("does not redirect the internal address the agents use", async () => {
    const { app } = await appWith(configured);
    const res = await request(app).get("/health").set("Host", "10.230.62.81:3000");
    expect(res.status).toBe(200);
  });

  it("does not redirect when SSL_PUBLIC_REDIRECT_FROM is not set", async () => {
    const { app } = await appWith({ SSL_PUBLIC_HOSTNAME: DOMAIN, SSL_PUBLIC_REDIRECT_FROM: "" });
    const res = await request(app).get("/health").set("Host", `${PUBLIC_IP}:3000`);
    expect(res.status).toBe(200);
  });

  it("does not redirect when SSL_PUBLIC_HOSTNAME is not set", async () => {
    const { app } = await appWith({ SSL_PUBLIC_HOSTNAME: "", SSL_PUBLIC_REDIRECT_FROM: PUBLIC_IP });
    const res = await request(app).get("/health").set("Host", `${PUBLIC_IP}:3000`);
    expect(res.status).toBe(200);
  });
});
