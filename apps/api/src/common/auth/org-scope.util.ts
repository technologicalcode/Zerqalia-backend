import { OrganizationStatus } from '@prisma/client';
import { AppError } from '../errors/app-error';
import { RequestAuth } from './current-user';

export function requireOrg(auth: RequestAuth, organizationId: string) {
  const membership = auth.memberships.find((m) => m.organizationId === organizationId);
  if (!membership) {
    throw AppError.notFound();
  }
  if (membership.organizationStatus === OrganizationStatus.SUSPENDED) {
    throw AppError.forbidden('La organización está suspendida');
  }
  return membership;
}

export function assertSameOrg(resourceOrgId: string, organizationId: string): void {
  if (resourceOrgId !== organizationId) {
    throw AppError.notFound();
  }
}
