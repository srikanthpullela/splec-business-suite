import { z } from 'zod';
import { BUSINESS_TYPES } from '../enums';

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/[0-9]/, 'Include a number');

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));

const nameSchema = z.string().trim().min(1, 'Required').max(80);

export const registerSchema = z.object({
  company: z.object({
    name: z.string().trim().min(2, 'Company name is too short').max(120),
    businessType: z.enum(BUSINESS_TYPES),
    industry: z.string().trim().max(80).optional(),
    country: z.string().trim().toUpperCase().length(2).default('IN'),
    currency: z.string().trim().toUpperCase().length(3).default('INR'),
    timezone: z.string().trim().min(1).max(64).default('Asia/Kolkata'),
  }),
  owner: z.object({
    firstName: nameSchema,
    lastName: nameSchema,
    email: emailSchema,
    password: passwordSchema,
  }),
  acceptTerms: z.literal(true, { error: 'You must accept the terms' }),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const mfaLoginSchema = z.object({
  mfaToken: z.string().min(10),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type MfaLoginInput = z.infer<typeof mfaLoginSchema>;

export const mfaCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password: passwordSchema });
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
export const switchTenantSchema = z.object({ tenantId: z.uuid() });
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});

export const acceptInvitationSchema = z.object({
  firstName: nameSchema.optional(),
  lastName: nameSchema.optional(),
  password: passwordSchema.optional(),
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

export const createCompanySchema = registerSchema.shape.company;
export type CreateCompanyInput = z.infer<typeof createCompanySchema>;
