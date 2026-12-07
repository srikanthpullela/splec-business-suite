import { AsyncLocalStorage } from 'node:async_hooks';

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
  /** Active company for this request (from the verified access token + active membership). */
  tenantId: string | null;
  membershipId: string | null;
  roleKey: string | null;
  isOwner: boolean;
  permissions: ReadonlySet<string>;
  sessionFamilyId: string | null;
}

export interface RequestContextData {
  requestId: string;
  ip?: string;
  userAgent?: string;
  auth?: AuthContext;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContextData>();

const SYSTEM_CONTEXT: RequestContextData = { requestId: 'system' };

/** Current request context (or a system placeholder outside HTTP requests). */
export function requestContext(): RequestContextData {
  return requestContextStorage.getStore() ?? SYSTEM_CONTEXT;
}

export function currentAuth(): AuthContext | undefined {
  return requestContextStorage.getStore()?.auth;
}
