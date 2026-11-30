import crypto from "crypto";
import {
  insertJob,
  findJobById,
  findPendingJobsForAgent,
  markJobsSent,
  completeJob,
  listJobsForAgent,
  deleteJobsForAgent,
  insertJobBatch,
  findJobBatchById,
  listJobsForBatch,
  listJobBatches,
  cancelActiveJobsInBatch,
  cancelJob,
} from "../repositories/agentJobs.repo.js";
import { findAgentById } from "../repositories/agents.repo.js";
import { computeConnectivityStatus } from "./agents.service.js";
import { paginate } from "../utils/pagination.js";
import { badRequest, notFound, conflict } from "../utils/httpError.js";

export async function createJobService(agentId, dto, createdByUserId) {
  const agent = await findAgentById(agentId);
  if (!agent) {
    throw notFound("Agent nije pronađen");
  }
  if (agent.status !== "active") {
    throw badRequest("Agent nije aktivan");
  }

  const id = await insertJob({
    agentId,
    batchId: null,
    commandType: dto.commandType,
    payload: dto.payload ?? null,
    createdByUserId,
  });

  return await findJobById(id);
}

// Sequential, not Promise.all - the pool caps at 10 connections
// (db/pool.js), and a batch can target up to 500 agents at once; sequential
// keeps this safely within that limit regardless of fleet size.
export async function createBatchJobService(agentIds, dto, createdByUserId) {
  const uniqueIds = [...new Set(agentIds)];
  const created = [];
  const skipped = [];

  const batchId = crypto.randomUUID();
  await insertJobBatch({ id: batchId, commandType: dto.commandType, createdByUserId });

  for (const agentId of uniqueIds) {
    const agent = await findAgentById(agentId);
    if (!agent) {
      skipped.push({ agentId, reason: "Agent nije pronađen" });
      continue;
    }
    if (agent.status !== "active") {
      skipped.push({ agentId, hostname: agent.hostname, reason: "Agent nije aktivan" });
      continue;
    }
    if (dto.onlyOnline && computeConnectivityStatus(agent.lastHeartbeatAt) !== "online") {
      skipped.push({ agentId, hostname: agent.hostname, reason: "Agent nije online" });
      continue;
    }

    const id = await insertJob({
      agentId,
      batchId,
      commandType: dto.commandType,
      payload: dto.payload ?? null,
      createdByUserId,
    });
    created.push({ agentId, hostname: agent.hostname, jobId: id });
  }

  return { batchId, created, skipped };
}

export async function getBatchStatusService(batchId) {
  const batch = await findJobBatchById(batchId);
  if (!batch) {
    throw notFound("Batch nije pronađen");
  }
  const items = await listJobsForBatch(batchId);
  return { batch, items };
}

// Cancels every item not yet in a final state (see the comment on
// cancelActiveJobsInBatch). Doesn't throw when there's nothing to cancel (e.g.
// everything finished between the page loading and the click) - the frontend just
// shows cancelled=0 instead of an error toast.
export async function cancelBatchService(batchId) {
  const batch = await findJobBatchById(batchId);
  if (!batch) {
    throw notFound("Batch nije pronađen");
  }
  const cancelled = await cancelActiveJobsInBatch(batchId);
  return { cancelled };
}

export async function cancelJobService(jobId) {
  const job = await findJobById(jobId);
  if (!job) {
    throw notFound("Zadatak nije pronađen");
  }
  const affected = await cancelJob(jobId);
  if (!affected) {
    throw conflict("Zadatak je već završen i ne može se otkazati");
  }
  return await findJobById(jobId);
}

export async function listJobBatchesService({ page, limit, onlyUnfinished }) {
  const offset = (page - 1) * limit;
  const { items, total } = await listJobBatches({ limit, offset, onlyUnfinished });
  const { page: safePage, totalPages } = paginate({ page, limit, total });

  return { items, page: safePage, limit, total, totalPages };
}

export async function listJobsForAgentService(agentId, { page, limit, status }) {
  const offset = (page - 1) * limit;
  const { items, total } = await listJobsForAgent({ agentId, status, limit, offset });
  const { page: safePage, totalPages } = paginate({ page, limit, total });

  return { items, page: safePage, limit, total, totalPages, status };
}

export async function clearJobsForAgentService(agentId) {
  const agent = await findAgentById(agentId);
  if (!agent) {
    throw notFound("Agent nije pronađen");
  }

  const cleared = await deleteJobsForAgent(agentId);
  return { cleared };
}

export async function pollJobsService(agentId) {
  const jobs = await findPendingJobsForAgent(agentId);
  if (!jobs.length) return [];

  await markJobsSent(jobs.map((j) => j.id));

  const sentAt = new Date();
  return jobs.map((j) => ({ ...j, status: "sent", sentAt }));
}

// agent_jobs.output/error_output are MEDIUMTEXT (16 MiB), and both go out in
// one UPDATE packet, which MariaDB caps at max_allowed_packet (16 MiB) - so the
// two caps together stay below that.
export const JOB_OUTPUT_MAX_BYTES = 10 * 1024 * 1024;
const JOB_ERROR_OUTPUT_MAX_BYTES = 1024 * 1024;

export function truncateToBytes(text, maxBytes) {
  if (text == null) return text;
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= maxBytes) return text;

  const note = `\n\n[... izlaz skraćen: sačuvano prvih ${maxBytes} od ${totalBytes} bajtova]`;
  const keepBytes = maxBytes - Buffer.byteLength(note, "utf8");
  // A cut in the middle of a multi-byte character decodes to U+FFFD - drop it.
  const kept = Buffer.from(text, "utf8").subarray(0, keepBytes).toString("utf8").replace(/�+$/, "");
  return kept + note;
}

export async function submitJobResultService(agentId, jobId, dto) {
  const job = await findJobById(jobId);
  if (!job || job.agentId !== agentId) {
    throw notFound("Zadatak nije pronađen");
  }
  if (job.status !== "sent") {
    throw conflict("Zadatak nije u stanju koje očekuje rezultat");
  }

  let status = "completed";
  if (dto.success === false) {
    status = "failed";
  } else if (dto.success === undefined && dto.exitCode != null && dto.exitCode !== 0) {
    status = "failed";
  }

  const affected = await completeJob(jobId, {
    status,
    exitCode: dto.exitCode ?? null,
    output: truncateToBytes(dto.output ?? null, JOB_OUTPUT_MAX_BYTES),
    errorOutput: truncateToBytes(dto.errorOutput ?? null, JOB_ERROR_OUTPUT_MAX_BYTES),
    durationMs: dto.durationMs ?? null,
  });

  if (!affected) {
    throw conflict("Zadatak je već obrađen");
  }

  return await findJobById(jobId);
}
