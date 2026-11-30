import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { getDatabase } from '../../../packages/database/src/index.ts';
import { runWorkerCycle } from '../../../apps/worker/src/cycle.ts';
import { configureEdgeEnvironment } from '../_shared/environment.ts';

configureEdgeEnvironment('worker');
const expected = Buffer.from(Deno.env.get('WORKER_CRON_SECRET')!);
const db = getDatabase();
Deno.serve(async request => {
  const supplied = Buffer.from(request.headers.get('x-worker-secret') ?? '');
  if (request.method !== 'POST' || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
    return Response.json({ error: { code: 'FORBIDDEN', message: 'Worker authentication required.' } }, { status: 403 });
  try {
    // Await the cycle. No detached timer or endless loop after a response.
    await db.$executeRaw`DELETE FROM api_rate_limits WHERE key IN (SELECT key FROM api_rate_limits WHERE expires_at < now() - interval '1 day' LIMIT 500)`;
    await runWorkerCycle(db, { deadline: Date.now() + 65000 });
    return Response.json({ data: { processedCycle: true } });
  } catch {
    console.error(JSON.stringify({ event: 'edge_worker_cycle_failed' }));
    return Response.json({ error: { code: 'WORKER_CYCLE_FAILED', message: 'Worker cycle failed; inspect operational configuration.' } }, { status: 503 });
  }
});
