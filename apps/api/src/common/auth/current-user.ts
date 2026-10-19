import { OrganizationRole, OrganizationStatus } from '@prisma/client';
import { Permission } from '@zerqalia/shared';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthMembership {
  id: string;
  organizationId: string;
  role: OrganizationRole;
  permissions: Permission[];
  organizationStatus: OrganizationStatus;
}

export interface RequestAuth {
  user: AuthUser;
  memberships: AuthMembership[];
  membership?: AuthMembership;
}
