import { UserRole } from './types.ts';

export const ROLE_RANK: Record<UserRole, number> = {
  [UserRole.MASTER_ADMIN]: 5,
  [UserRole.ADMIN]: 4,
  [UserRole.MANAGER]: 3,
  [UserRole.FRONT_DESK]: 2,
  [UserRole.HOUSEKEEPING]: 1,
};

export function getRoleLabel(role: UserRole): string {
  switch (role) {
    case UserRole.MASTER_ADMIN:
      return 'Master Admin';
    case UserRole.ADMIN:
      return 'Administrator';
    case UserRole.MANAGER:
      return 'Manager';
    case UserRole.FRONT_DESK:
      return 'Front Desk';
    case UserRole.HOUSEKEEPING:
      return 'Housekeeping';
  }
}

export function isAdministrator(role: UserRole): boolean {
  return role === UserRole.MASTER_ADMIN || role === UserRole.ADMIN;
}

export function canAccessSystemSettings(role: UserRole): boolean {
  return isAdministrator(role);
}

export function canAccessAuditLogs(role: UserRole): boolean {
  return isAdministrator(role);
}

export function canAccessStaffManagement(role: UserRole): boolean {
  return (
    role === UserRole.MASTER_ADMIN ||
    role === UserRole.ADMIN ||
    role === UserRole.MANAGER
  );
}

export function canAccessDesk(role: UserRole): boolean {
  return ROLE_RANK[role] >= 1;
}

export function canManageOperations(role: UserRole): boolean {
  return (
    role === UserRole.MASTER_ADMIN ||
    role === UserRole.ADMIN ||
    role === UserRole.MANAGER
  );
}

export function canModifyFolioBilling(role: UserRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[UserRole.FRONT_DESK];
}

export function canHardDeleteOperational(role: UserRole): boolean {
  return isAdministrator(role);
}

export function canSoftArchiveOperational(role: UserRole): boolean {
  return canManageOperations(role);
}

export function getCreatableRoles(actorRole: UserRole): UserRole[] {
  if (actorRole === UserRole.MASTER_ADMIN || actorRole === UserRole.ADMIN) {
    return [
      UserRole.ADMIN,
      UserRole.MANAGER,
      UserRole.FRONT_DESK,
      UserRole.HOUSEKEEPING,
    ];
  }
  if (actorRole === UserRole.MANAGER) {
    return [UserRole.FRONT_DESK, UserRole.HOUSEKEEPING];
  }
  return [];
}

export function canManageTargetUser(
  actor: { id: string; role: UserRole },
  target: { id: string; role: UserRole; isImmutable: boolean }
): boolean {
  if (target.isImmutable || target.role === UserRole.MASTER_ADMIN) {
    return false;
  }
  if (actor.id === target.id) {
    return false;
  }
  if (actor.role === UserRole.MASTER_ADMIN || actor.role === UserRole.ADMIN) {
    return true;
  }
  if (actor.role === UserRole.MANAGER) {
    return target.role === UserRole.FRONT_DESK || target.role === UserRole.HOUSEKEEPING;
  }
  return false;
}

export function canMutatePricingModifiers(role: UserRole): boolean {
  return isAdministrator(role);
}

export function canOverrideRoomRates(role: UserRole): boolean {
  return canManageOperations(role);
}

