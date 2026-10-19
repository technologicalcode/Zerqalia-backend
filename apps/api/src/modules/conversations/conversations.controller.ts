import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { CreateConversationDto, SendMessageDto } from './conversations.dto';
import { ConversationsService } from './conversations.service';
import { ExecutionService } from '../execution/execution.service';

@ApiTags('conversations')
@ApiBearerAuth()
@Controller()
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly executions: ExecutionService,
  ) {}

  @Post('organizations/:organizationId/conversations')
  @RequirePermissions(PERMISSIONS.CONVERSATIONS_WRITE)
  create(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CreateConversationDto,
  ) {
    return this.conversations.create(auth, organizationId, dto);
  }

  @Get('organizations/:organizationId/conversations')
  @RequirePermissions(PERMISSIONS.CONVERSATIONS_READ)
  list(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.conversations.list(auth, organizationId);
  }

  @Get('conversations/:conversationId')
  get(
    @AuthContext() auth: RequestAuth,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.conversations.get(auth, conversationId);
  }

  @Get('conversations/:conversationId/messages')
  messages(
    @AuthContext() auth: RequestAuth,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.conversations.messages(auth, conversationId);
  }

  @Post('conversations/:conversationId/messages')
  send(
    @AuthContext() auth: RequestAuth,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.conversations.send(auth, conversationId, dto);
  }

  @Get('executions/:executionId')
  execution(
    @AuthContext() auth: RequestAuth,
    @Param('executionId', ParseUUIDPipe) executionId: string,
  ) {
    return this.executions.get(auth, executionId);
  }

  @Post('executions/:executionId/cancel')
  cancel(
    @AuthContext() auth: RequestAuth,
    @Param('executionId', ParseUUIDPipe) executionId: string,
  ) {
    return this.executions.cancel(auth, executionId);
  }
}
