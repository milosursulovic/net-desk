import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import crypto from "crypto";
import { createApp } from "../../app.js";
import { insertAgent } from "../../repositories/agents.repo.js";
import { insertJob, markJobsSent, findJobById } from "../../repositories/agentJobs.repo.js";
import { JOB_OUTPUT_MAX_BYTES } from "../../services/agentJobs.service.js";
import { generateApiKey, hashApiKey } from "../../utils/apiKey.js";
import { deleteTestAgent, testHostname } from "../helpers/testDb.js";
import { pool } from "../../db/pool.js";

const app = createApp();

// Regression: a result body over the global 2 MB JSON limit got a 413, the agent
// doesn't retry, so the job stayed 'sent' forever (job 6453, a file listing).
describe("POST /api/agents/jobs/:jobId/result - large output (integration, real DB)", () => {
  let agentId;
  let jobId;

  afterEach(async () => {
    if (jobId) await pool.execute("DELETE FROM agent_jobs WHERE id = ?", [jobId]);
    jobId = undefined;
    await deleteTestAgent(agentId);
    agentId = undefined;
  });

  async function setupSentJob() {
    const apiKey = generateApiKey();
    const agentUid = crypto.randomUUID();
    agentId = await insertAgent({
      agentUid,
      apiKeyHash: hashApiKey(apiKey),
      hostname: testHostname(),
      osCaption: null,
      osVersion: null,
      osBuild: null,
      agentVersion: "1.7.0",
    });
    jobId = await insertJob({
      agentId,
      commandType: "run_powershell_script",
      payload: { script: "Get-ChildItem" },
      createdByUserId: null,
    });
    await markJobsSent([jobId]);
    return `Bearer ${agentUid}:${apiKey}`;
  }

  it("accepts a result above the old 2 MB limit and completes the job", async () => {
    const auth = await setupSentJob();
    // Backslash-heavy like a real file listing - JSON escaping doubles them.
    const output = "C:\\Users\\x\\Documents\\file.txt\n".repeat(100_000); // ~3.2 MB

    const res = await request(app)
      .post(`/api/agents/jobs/${jobId}/result`)
      .set("Authorization", auth)
      .send({ exitCode: 0, output, errorOutput: "", durationMs: 4000, success: true });

    expect(res.status).toBe(200);
    const job = await findJobById(jobId);
    expect(job.status).toBe("completed");
    expect(job.output.length).toBe(output.length);
  });

  it("truncates output beyond the column-safe cap instead of failing", async () => {
    const auth = await setupSentJob();
    const output = "a".repeat(JOB_OUTPUT_MAX_BYTES + 500_000);

    const res = await request(app)
      .post(`/api/agents/jobs/${jobId}/result`)
      .set("Authorization", auth)
      .send({ exitCode: 0, output, success: true });

    expect(res.status).toBe(200);
    const job = await findJobById(jobId);
    expect(job.status).toBe("completed");
    expect(Buffer.byteLength(job.output, "utf8")).toBeLessThanOrEqual(JOB_OUTPUT_MAX_BYTES);
    expect(job.output).toContain("izlaz skraćen");
  });

  it("other endpoints keep the 2 MB limit", async () => {
    const auth = await setupSentJob();
    const res = await request(app)
      .post("/api/agents/inventory")
      .set("Authorization", auth)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ blob: "x".repeat(3 * 1024 * 1024) }));
    expect(res.status).toBe(413);
  });
});
