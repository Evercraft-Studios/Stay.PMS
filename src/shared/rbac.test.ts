import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessAuditLogs,
  canAccessDesk,
  canAccessStaffManagement,
  canAccessSystemSettings,
  canHardDeleteOperational,
  canManageOperations,
  canManageTargetUser,
  canMutatePricingModifiers,
  canOverrideRoomRates,
  canSoftArchiveOperational,
  getCreatableRoles,
} from './rbac.ts';
import { UserRole } from './types.ts';

test('System Settings & Audit Logs are strictly restricted to MASTER_ADMIN and ADMIN', () => {
  assert.equal(canAccessSystemSettings(UserRole.MASTER_ADMIN), true);
  assert.equal(canAccessSystemSettings(UserRole.ADMIN), true);
  assert.equal(canAccessSystemSettings(UserRole.MANAGER), false);
  assert.equal(canAccessSystemSettings(UserRole.FRONT_DESK), false);
  assert.equal(canAccessSystemSettings(UserRole.HOUSEKEEPING), false);

  assert.equal(canAccessAuditLogs(UserRole.MASTER_ADMIN), true);
  assert.equal(canAccessAuditLogs(UserRole.ADMIN), true);
  assert.equal(canAccessAuditLogs(UserRole.MANAGER), false);
  assert.equal(canAccessAuditLogs(UserRole.FRONT_DESK), false);
  assert.equal(canAccessAuditLogs(UserRole.HOUSEKEEPING), false);
});

test('MANAGER can manage operations and soft-archive, but CANNOT hard-delete', () => {
  assert.equal(canManageOperations(UserRole.MANAGER), true);
  assert.equal(canSoftArchiveOperational(UserRole.MANAGER), true);
  assert.equal(canHardDeleteOperational(UserRole.MANAGER), false);

  assert.equal(canHardDeleteOperational(UserRole.ADMIN), true);
  assert.equal(canHardDeleteOperational(UserRole.MASTER_ADMIN), true);
  assert.equal(canManageOperations(UserRole.FRONT_DESK), false);
  assert.equal(canManageOperations(UserRole.HOUSEKEEPING), false);
});

test('Staff management role hierarchy enforces strict scoping', () => {
  assert.deepEqual(getCreatableRoles(UserRole.MANAGER), [
    UserRole.FRONT_DESK,
    UserRole.HOUSEKEEPING,
  ]);
  assert.deepEqual(getCreatableRoles(UserRole.FRONT_DESK), []);
  assert.equal(canAccessStaffManagement(UserRole.MANAGER), true);
  assert.equal(canAccessStaffManagement(UserRole.FRONT_DESK), false);

  const master = { id: 'm1', role: UserRole.MASTER_ADMIN, isImmutable: true };
  const admin = { id: 'a1', role: UserRole.ADMIN, isImmutable: false };
  const manager = { id: 'mg1', role: UserRole.MANAGER, isImmutable: false };
  const desk = { id: 'fd1', role: UserRole.FRONT_DESK, isImmutable: false };
  const hk = { id: 'hk1', role: UserRole.HOUSEKEEPING, isImmutable: false };

  // Nobody can manage MASTER_ADMIN
  assert.equal(canManageTargetUser({ id: 'a1', role: UserRole.ADMIN }, master), false);
  assert.equal(canManageTargetUser({ id: 'm1', role: UserRole.MASTER_ADMIN }, master), false);

  // MANAGER can manage FRONT_DESK and HOUSEKEEPING, but NOT ADMIN, MASTER_ADMIN, or MANAGER
  assert.equal(canManageTargetUser(manager, desk), true);
  assert.equal(canManageTargetUser(manager, hk), true);
  assert.equal(canManageTargetUser(manager, admin), false);
  assert.equal(canManageTargetUser(manager, master), false);
  assert.equal(canManageTargetUser(manager, { id: 'mg2', role: UserRole.MANAGER, isImmutable: false }), false);

  // ADMIN can manage MANAGER, FRONT_DESK, HOUSEKEEPING, and other non-immutable ADMINs
  assert.equal(canManageTargetUser(admin, manager), true);
  assert.equal(canManageTargetUser(admin, { id: 'a2', role: UserRole.ADMIN, isImmutable: false }), true);
  assert.equal(canManageTargetUser(admin, admin), false); // self

  // All 5 roles can access /staff
  assert.equal(canAccessDesk(UserRole.HOUSEKEEPING), true);
  assert.equal(canAccessDesk(UserRole.FRONT_DESK), true);

  // Pricing modifiers mutation (ADMIN/MASTER_ADMIN only) & Rate overrides (MANAGER+)
  assert.equal(canMutatePricingModifiers(UserRole.MASTER_ADMIN), true);
  assert.equal(canMutatePricingModifiers(UserRole.ADMIN), true);
  assert.equal(canMutatePricingModifiers(UserRole.MANAGER), false);
  assert.equal(canMutatePricingModifiers(UserRole.FRONT_DESK), false);

  assert.equal(canOverrideRoomRates(UserRole.MANAGER), true);
  assert.equal(canOverrideRoomRates(UserRole.ADMIN), true);
  assert.equal(canOverrideRoomRates(UserRole.FRONT_DESK), false);
});
