import { SetMetadata } from '@nestjs/common';
import type { Permission } from '../../roles/permissions.js';

export const REQUIRE_PERMISSIONS = 'auth:requirePermissions';
/** The caller must hold ALL listed permissions (merged across class and handler). */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRE_PERMISSIONS, permissions);
