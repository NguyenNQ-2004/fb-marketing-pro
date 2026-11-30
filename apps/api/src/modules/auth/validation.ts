import { z } from 'zod';
import { ApiError } from '../../lib/errors.ts';
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z.string().min(8).max(128);
export const schemas = {
  register: z.object({ displayName: z.string().trim().min(2).max(100), email, password }).strict(),
  login: z.object({ email, password: z.string().min(1).max(128), rememberMe: z.boolean().optional() }).strict(),
  email: z.object({ email }).strict(),
  reset: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), newPassword: password }).strict(),
  verify: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict(),
  change: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict(),
};
export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? 'body');
      // Generic messages never echo submitted values or credentials.
      (fields[field] ??= []).push('Invalid or unsupported value.');
    }
    throw new ApiError(422, 'VALIDATION_ERROR', 'Request validation failed.', fields);
  }
  return result.data;
}
