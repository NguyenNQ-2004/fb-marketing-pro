import { ApiError } from '../../lib/errors.ts';
import process from 'node:process';

// Server-only service credential. Object ownership is checked by API routes;
// the private bucket is never exposed via public/anonymous database policies.
export class SupabaseMediaStorage {
  private config() {
    const origin = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const bucket = process.env.MEDIA_BUCKET ?? 'fb-post-media';
    if (!origin || !key || !/^[a-zA-Z0-9_-]+$/.test(bucket)) throw this.unavailable();
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin) throw this.unavailable();
    return { origin, key, bucket };
  }
  private unavailable() { return new ApiError(503, 'CONFIGURATION_REQUIRED', 'Private Supabase Storage is unavailable.'); }
  private path(key: string) {
    if (key.split('/').some(part => !part || part === '.' || part === '..')) throw this.unavailable();
    return key.split('/').map(encodeURIComponent).join('/');
  }
  private async request(path: string, method: string, body?: BodyInit, contentType = 'application/json') {
    const config = this.config();
    const response = await fetch(`${config.origin}/storage/v1/${path}`, {
      method, headers: { Authorization: `Bearer ${config.key}`, apikey: config.key, 'Content-Type': contentType, 'x-upsert': 'false' },
      body, signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) { await response.body?.cancel(); throw this.unavailable(); }
    return response;
  }
  async put(key: string, body: Uint8Array, mime: string) {
    const { bucket } = this.config();
    const response = await this.request(`object/${bucket}/${this.path(key)}`, 'POST', new Blob([new Uint8Array(body)], { type: mime }), mime);
    await response.body?.cancel();
  }
  async remove(key: string) {
    const { bucket } = this.config();
    const response = await this.request(`object/${bucket}`, 'DELETE', JSON.stringify({ prefixes: [key] }));
    await response.body?.cancel();
  }
  async signed(key: string) {
    const { bucket, origin } = this.config();
    const response = await this.request(`object/sign/${bucket}/${this.path(key)}`, 'POST', JSON.stringify({ expiresIn: 900 }));
    const result = await response.json() as { signedURL?: string; signedUrl?: string };
    const path = result.signedURL ?? result.signedUrl;
    if (!path) throw this.unavailable();
    const url = new URL(path.startsWith('/object/') ? `/storage/v1${path}` : path, origin);
    if (url.origin !== origin || !url.pathname.startsWith('/storage/v1/object/sign/')) throw this.unavailable();
    return url.href;
  }
}
