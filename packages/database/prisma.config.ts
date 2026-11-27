import { defineConfig } from 'prisma/config';
import { loadRootEnv } from './src/environment.ts';
loadRootEnv();
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'bun run prisma/seed.ts' },
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://unused:unused@127.0.0.1:5432/fb_post_pro_dev' },
});
