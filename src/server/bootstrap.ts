import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { UserRole } from '../shared/types.ts';
import type { IPmsRepository } from './db/interface.ts';

export interface BootstrapState {
  envManagedMasterAdmin: boolean;
  masterAdminBootstrapped: boolean;
}

const BCRYPT_COST = 12;

export async function bootstrapMasterAdmin(
  repo: IPmsRepository,
  env: NodeJS.ProcessEnv = process.env
): Promise<BootstrapState> {
  const email = (env.MASTER_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = (env.MASTER_ADMIN_PASSWORD ?? '').trim();

  if (email.length > 0 && password.length > 0) {
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    await repo.upsertMasterAdmin({
      id: crypto.randomUUID(),
      email,
      fullName: 'Master Administrator',
      passwordHash,
    });
    await repo.appendAuditLog({
      id: crypto.randomUUID(),
      actorEmail: email,
      actorRole: UserRole.MASTER_ADMIN,
      action: 'MASTER_ADMIN_BOOTSTRAPPED',
      target: email,
      details: 'Immutable MASTER_ADMIN synchronized from environment configuration.',
    });
    return {
      envManagedMasterAdmin: true,
      masterAdminBootstrapped: true,
    };
  }

  const hasMaster = await repo.hasMasterAdmin();
  return {
    envManagedMasterAdmin: false,
    masterAdminBootstrapped: hasMaster,
  };
}
