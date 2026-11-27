import { createApp } from '../../../apps/api/src/app.ts';
import { parseConfig } from '../../../apps/api/src/config/env.ts';
import { DatabaseRateLimitStore } from '../../../apps/api/src/middleware/databaseRateLimit.ts';
import { getDatabase } from '../../../packages/database/src/index.ts';
import { configureEdgeEnvironment } from '../_shared/environment.ts';
import process from 'node:process';

configureEdgeEnvironment('api');
const config = parseConfig(process.env);
const db = getDatabase();
// Existing application auth validates its own JWTs and live DB sessions. The
// Supabase gateway JWT switch is disabled only for this custom-auth function.
const app = await createApp(db, config, undefined, undefined, {
  functionName: 'fb-api',
  rateLimitStore: namespace => new DatabaseRateLimitStore(db, namespace),
});
app.listen(8000, '0.0.0.0');
