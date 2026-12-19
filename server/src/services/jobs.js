import { randomUUID } from 'node:crypto';

/**
 * Minimal in-memory job store for background ingestion. The interface (create / get /
 * run) is deliberately small so it can be swapped for BullMQ + Redis when you run more
 * than one server instance. Jobs are lost on restart.
 */
const jobs = new Map();
const MAX_JOBS = 200;

export function createJob(tenantId, task) {
  const job = { id: randomUUID(), tenantId, status: 'queued', stage: 'queued', result: null, error: null, createdAt: Date.now(), updatedAt: Date.now() };
  jobs.set(job.id, job);
  if (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value);
  const update = (patch) => Object.assign(job, patch, { updatedAt: Date.now() });
  setImmediate(async () => {
    update({ status: 'running', stage: 'starting' });
    try {
      const result = await task((stage) => update({ stage }));
      update({ status: 'completed', stage: 'done', result });
    } catch (error) {
      console.error('[job failed]', job.id, error);
      update({ status: 'failed', stage: 'failed', error: error?.message || 'Job failed.' });
    }
  });
  return job;
}

export const getJob = (id, tenantId) => {
  const job = jobs.get(id);
  return job && job.tenantId === tenantId ? job : undefined;
};
