import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
} from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { Throttle } from '@nestjs/throttler';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { CONTENT_UPDATE } from '../auth/quiz-permissions';
import { SupportService } from './support.service';
import {
  CreateSupportTicketDto,
  QuerySupportTicketsDto,
  UpdateSupportTicketDto,
} from './dto/support.dto';

@Controller('support')
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Post('upload/signature')
  @Throttle({ default: { ttl: 300_000, limit: 10 } })
  createImageUploadSignature() {
    return this.supportService.createImageUploadSignature();
  }

  @Post('tickets')
  @Throttle({ default: { ttl: 300_000, limit: 5 } })
  async createTicket(
    @Request() req: ExpressRequest,
    @Body() dto: CreateSupportTicketDto,
  ) {
    return this.supportService.createTicket(this.requireUserId(req), dto);
  }

  @Get('tickets/me')
  async listMyTickets(@Request() req: ExpressRequest) {
    return this.supportService.listMyTickets(this.requireUserId(req));
  }

  @Get('admin/tickets')
  @Permissions(...CONTENT_UPDATE)
  async listAdminTickets(@Query() query: QuerySupportTicketsDto) {
    return this.supportService.listAdminTickets(query);
  }

  @Patch('admin/tickets/:id')
  @Permissions(...CONTENT_UPDATE)
  async replyAdminTicket(
    @Request() req: ExpressRequest,
    @Param('id') id: string,
    @Body() dto: UpdateSupportTicketDto,
  ) {
    return this.supportService.replyAdminTicket(
      id,
      this.requireUserId(req),
      dto,
    );
  }

  private requireUserId(req: ExpressRequest): string {
    const user = (req as unknown as { user?: { id?: string; sub?: string } })
      .user;
    const id = user?.id ?? user?.sub;
    if (!id) throw new ForbiddenException('Không xác định được người dùng.');
    return id;
  }
}
