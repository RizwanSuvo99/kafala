import type { RoleKey } from '../roles/permissions.js';

/** The signed-in user as seen by controllers (`@CurrentUser()`) and returned by /auth/me. */
export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: RoleKey;
  permissions: string[];
  mustChangePassword: boolean;
  language: 'en' | 'ar';
}

/** Access JWT claims. */
export interface AccessClaims {
  sub: string;
  role: RoleKey;
  tv: number;
}
