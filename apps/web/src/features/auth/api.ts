import { useMutation, useQuery } from '@tanstack/react-query';
import type { CreateCompanyInput, TokenResponse } from '@splec/shared';
import { api } from '@/lib/api';

export interface InvitationDetails {
  email: string;
  tenantName: string;
  roleName: string;
  invitedByName: string | null;
  expiresAt: string;
  userExists: boolean;
}

export type AcceptInvitationBody = { password: string } | { firstName: string; lastName: string; password: string };

export interface AuthConfig {
  demoLoginEnabled: boolean;
  registrationEnabled: boolean;
  emailEnabled: boolean;
}

/** Used when /auth/config can't be reached: keep normal flows, hide optional extras. */
export const DEFAULT_AUTH_CONFIG: AuthConfig = { demoLoginEnabled: false, registrationEnabled: true, emailEnabled: true };

export const authKeys = {
  config: ['auth', 'config'] as const,
  invitation: (token: string) => ['invitation', token] as const,
};

export function useForgotPassword() {
  return useMutation({
    mutationFn: (body: { email: string }) => api.post<void>('/auth/forgot-password', body),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (body: { token: string; password: string }) => api.post<void>('/auth/reset-password', body),
  });
}

export function useVerifyEmail() {
  return useMutation({
    mutationFn: (body: { token: string }) => api.post<void>('/auth/verify-email', body),
  });
}

export function useResendVerification() {
  return useMutation({
    mutationFn: () => api.post<void>('/auth/resend-verification'),
  });
}

export function useInvitation(token: string | undefined) {
  return useQuery({
    queryKey: authKeys.invitation(token ?? ''),
    queryFn: ({ signal }) => api.get<InvitationDetails>(`/invitations/token/${encodeURIComponent(token ?? '')}`, { signal }),
    enabled: !!token,
    retry: false,
  });
}

export function useAcceptInvitation(token: string) {
  return useMutation({
    mutationFn: (body: AcceptInvitationBody) =>
      api.post<TokenResponse>(`/invitations/token/${encodeURIComponent(token)}/accept`, body),
  });
}

export function useCreateCompany() {
  return useMutation({
    mutationFn: (body: CreateCompanyInput) => api.post<{ tenantId: string }>('/companies', body),
  });
}

/** Public server capabilities. Falls back to DEFAULT_AUTH_CONFIG while loading or on error. */
export function useAuthConfig() {
  const query = useQuery({
    queryKey: authKeys.config,
    queryFn: ({ signal }) => api.get<AuthConfig>('/auth/config', { signal }),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
  });
  return { ...query, config: { ...DEFAULT_AUTH_CONFIG, ...query.data } };
}

export function useDemoLogin() {
  return useMutation({ mutationFn: () => api.post<TokenResponse>('/auth/demo-login') });
}
