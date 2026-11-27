export class ApiError extends Error {
  status: number;
  code: string;
  fieldErrors?: Record<string, string[]>;
  constructor(status: number, code: string, message: string, fieldErrors?: Record<string, string[]>) {
    super(message); this.status = status; this.code = code; this.fieldErrors = fieldErrors;
  }
}
export const unauthenticated = () => new ApiError(401, 'UNAUTHENTICATED', 'Authentication is required or no longer valid.');
