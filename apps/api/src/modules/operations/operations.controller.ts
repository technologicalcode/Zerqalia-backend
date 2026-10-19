import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { CreateContextDto, CreateOperationDto, UpdateOperationDto } from './operations.dto';
import { OperationsService } from './operations.service';

@ApiTags('operations')
@ApiBearerAuth()
@Controller()
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Get('organizations/:organizationId/operations')
  @RequirePermissions(PERMISSIONS.OPERATIONS_READ)
  list(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.operations.list(auth, organizationId);
  }

  @Post('integrations/:integrationId/operations')
  create(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Body() dto: CreateOperationDto,
  ) {
    return this.operations.create(auth, integrationId, dto);
  }

  @Get('operations/:operationId')
  get(@AuthContext() auth: RequestAuth, @Param('operationId', ParseUUIDPipe) operationId: string) {
    return this.operations.get(auth, operationId);
  }

  @Patch('operations/:operationId')
  update(
    @AuthContext() auth: RequestAuth,
    @Param('operationId', ParseUUIDPipe) operationId: string,
    @Body() dto: UpdateOperationDto,
  ) {
    return this.operations.update(auth, operationId, dto);
  }

  @Get('operations/:operationId/contexts')
  contexts(
    @AuthContext() auth: RequestAuth,
    @Param('operationId', ParseUUIDPipe) operationId: string,
  ) {
    return this.operations.listContexts(auth, operationId);
  }

  @Post('operations/:operationId/contexts')
  createContext(
    @AuthContext() auth: RequestAuth,
    @Param('operationId', ParseUUIDPipe) operationId: string,
    @Body() dto: CreateContextDto,
  ) {
    return this.operations.createContext(auth, operationId, dto);
  }

  @Post('contexts/:contextVersionId/approve')
  approve(
    @AuthContext() auth: RequestAuth,
    @Param('contextVersionId', ParseUUIDPipe) contextVersionId: string,
  ) {
    return this.operations.approveContext(auth, contextVersionId);
  }
}
