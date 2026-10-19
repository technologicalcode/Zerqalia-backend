import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Permission } from '@zerqalia/shared';
import { RequestAuth } from './current-user';

export const PERMISSIONS_KEY = 'permissions';
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const AuthContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestAuth => {
    const req = ctx.switchToHttp().getRequest();
    return req.auth as RequestAuth;
  },
);

export const OrgId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest();
  return req.auth?.membership?.organizationId;
});
