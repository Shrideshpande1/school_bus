/**
 * Auth request schemas.
 *
 * These are allowlists: `validate()` replaces the request part with the parsed
 * result, so anything not declared here never reaches the service. A client
 * cannot, for example, slip `role: 'SYSTEM_ADMIN'` into a login body.
 */
import { z } from 'zod';
import { email, password, objectId } from '../middleware/validate.js';

const deviceFields = {
  /** Stable per-installation id from the crew app, for the device list. */
  deviceId: z.string().trim().max(128).optional(),
  deviceLabel: z.string().trim().max(120).optional(),
};

export const loginSchema = z.object({
  email,
  // Not the `password` policy schema: an existing password predates the policy,
  // and rejecting it at login would lock the user out of their own account.
  password: z.string().min(1, 'Enter your password.').max(200),
  /** Disambiguates one address registered at more than one school. */
  schoolSlug: z.string().trim().toLowerCase().max(50).optional(),
  ...deviceFields,
});

export const googleLoginSchema = z.object({
  /** The ID token from Google Identity Services. Verified server-side. */
  credential: z.string().min(20).max(4096),
  schoolSlug: z.string().trim().toLowerCase().max(50).optional(),
  ...deviceFields,
});

export const refreshSchema = z.object({
  /** Normally the httpOnly cookie; the body is for native clients. */
  refreshToken: z.string().min(20).max(512).optional(),
  deviceId: z.string().trim().max(128).optional(),
});

export const logoutSchema = z.object({
  refreshToken: z.string().min(20).max(512).optional(),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'The passwords do not match.',
    path: ['confirmPassword'],
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: 'Choose a password you have not used here before.',
    path: ['newPassword'],
  });

export const sessionIdParam = z.object({ sessionId: objectId });

export default { loginSchema, googleLoginSchema, refreshSchema, changePasswordSchema };
