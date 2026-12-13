import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { SourcesAuthenticationsService } from './sources-authentications.service';

@ApiTags('sources')
@ApiBearerAuth()
@Controller()
export class SourcesController {
  constructor(private readonly authentications: SourcesAuthenticationsService) {}

  @Get('organizations/:organizationId/sources/authentications')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'Listar autenticaciones de la org (todas las rutas base)' })
  @ApiQuery({ name: 'baseRouteId', required: false, description: 'Filtrar por ruta base (Integration id)' })
  listForSourcesUi(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query('baseRouteId') baseRouteId?: string,
  ) {
    return this.authentications.list(auth, organizationId, baseRouteId);
  }

}
