export const PERMISSIONS = {
  ORG_READ: 'org:read',
  ORG_UPDATE: 'org:update',
  MEMBERS_READ: 'members:read',
  MEMBERS_INVITE: 'members:invite',
  MEMBERS_UPDATE: 'members:update',
  INTEGRATIONS_READ: 'integrations:read',
  INTEGRATIONS_WRITE: 'integrations:write',
  OPERATIONS_READ: 'operations:read',
  OPERATIONS_WRITE: 'operations:write',
  CONTEXTS_WRITE: 'contexts:write',
  CONTEXTS_APPROVE: 'contexts:approve',
  CONVERSATIONS_READ: 'conversations:read',
  CONVERSATIONS_WRITE: 'conversations:write',
  EXECUTIONS_RUN: 'executions:run',
  EXECUTIONS_CANCEL: 'executions:cancel',
  REPORTS_READ: 'reports:read',
  REPORTS_CREATE: 'reports:create',
  REPORTS_DOWNLOAD: 'reports:download',
  USAGE_READ: 'usage:read',
  PLAN_READ: 'plan:read',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export type OrgRole = 'OWNER' | 'ADMIN' | 'ANALYST' | 'VIEWER';

const ALL = Object.values(PERMISSIONS);

const ANALYST: Permission[] = [
  PERMISSIONS.ORG_READ,
  PERMISSIONS.MEMBERS_READ,
  PERMISSIONS.INTEGRATIONS_READ,
  PERMISSIONS.OPERATIONS_READ,
  PERMISSIONS.CONVERSATIONS_READ,
  PERMISSIONS.CONVERSATIONS_WRITE,
  PERMISSIONS.EXECUTIONS_RUN,
  PERMISSIONS.EXECUTIONS_CANCEL,
  PERMISSIONS.REPORTS_READ,
  PERMISSIONS.REPORTS_CREATE,
  PERMISSIONS.REPORTS_DOWNLOAD,
  PERMISSIONS.USAGE_READ,
  PERMISSIONS.PLAN_READ,
];

const VIEWER: Permission[] = [
  PERMISSIONS.ORG_READ,
  PERMISSIONS.MEMBERS_READ,
  PERMISSIONS.INTEGRATIONS_READ,
  PERMISSIONS.OPERATIONS_READ,
  PERMISSIONS.CONVERSATIONS_READ,
  PERMISSIONS.REPORTS_READ,
  PERMISSIONS.REPORTS_DOWNLOAD,
  PERMISSIONS.USAGE_READ,
  PERMISSIONS.PLAN_READ,
];

export const ROLE_PERMISSIONS: Record<OrgRole, readonly Permission[]> = {
  OWNER: ALL,
  ADMIN: ALL,
  ANALYST,
  VIEWER,
};

export function roleHasPermission(role: OrgRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
