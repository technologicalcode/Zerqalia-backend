import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Permission } from '@zerqalia/shared';
import { AppError } from '../errors/app-error';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from './decorators';
import { RequestAuth } from './current-user';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length) return true;

    const req = context.switchToHttp().getRequest();
    const auth = req.auth as RequestAuth | undefined;
    if (!auth?.membership) {
      throw AppError.forbidden('Se requiere una organización');
    }
    const ok = required.every((p) => auth.membership!.permissions.includes(p));
    if (!ok) throw AppError.forbidden();
    return true;
  }
}
