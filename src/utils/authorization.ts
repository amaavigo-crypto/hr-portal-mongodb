import { User, UserRole } from '../types';
import { modulesForPerms } from '../../shared/permissions';

/**
 * Whether a user can open a module. Driven by the permissions on their company roles (see
 * shared/permissions.ts): a module is available when they hold at least one permission that belongs to it.
 * Employees use the Employee Portal rather than these modules.
 */
export function hasModulePermission(user: User | null | undefined, module: 'document-version-control'): boolean {
  if (!user) return false;
  if (user.role === UserRole.EMPLOYEE) return false;
  return modulesForPerms(user.perms).includes(module);
}
