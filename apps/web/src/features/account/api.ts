import { useMutation } from '@tanstack/react-query';
import type { SessionUser } from '@splec/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export interface MfaSetupResponse {
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}

/** PATCH /auth/me, then reload the session so the shell shows the new name. */
export function useUpdateProfile() {
  const { refreshSession } = useAuth();
  return useMutation({
    mutationFn: (body: { firstName: string; lastName: string; secondaryEmail: string | null }) => api.patch<SessionUser>('/auth/me', body),
    onSuccess: () => refreshSession(),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) => api.post<void>('/auth/change-password', body),
  });
}

/** POST /auth/secondary-email/test — sends a test message to the caller's saved secondary email. */
export function useSendSecondaryEmailTest() {
  return useMutation({ mutationFn: () => api.post<{ sentTo: string }>('/auth/secondary-email/test') });
}

export function useMfaSetup() {
  return useMutation({ mutationFn: () => api.post<MfaSetupResponse>('/auth/mfa/setup') });
}

export function useEnableMfa() {
  const { refreshSession } = useAuth();
  return useMutation({
    mutationFn: (code: string) => api.post<void>('/auth/mfa/enable', { code }),
    onSuccess: () => refreshSession(),
  });
}

export function useDisableMfa() {
  const { refreshSession } = useAuth();
  return useMutation({
    mutationFn: (code: string) => api.post<void>('/auth/mfa/disable', { code }),
    onSuccess: () => refreshSession(),
  });
}
