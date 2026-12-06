import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  NotificationType,
  SupportTicketCategory,
  SupportTicketStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProfilesService } from '../profiles/profiles.service';
import { NotificationService } from '../notification/notification.service';
import { DiscordWebhookService } from '../discord-webhook/discord-webhook.service';
import { MinioService } from '../common/storage/minio.service';
import {
  CreateSupportTicketDto,
  QuerySupportTicketsDto,
  UpdateSupportTicketDto,
} from './dto/support.dto';

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly profilesService?: ProfilesService,
    @Optional() private readonly notificationService?: NotificationService,
    @Optional() private readonly discord?: DiscordWebhookService,
    @Optional() private readonly minioService?: MinioService,
  ) {}

  createImageUploadSignature() {
    if (!this.minioService) {
      throw new BadRequestException('Dịch vụ tải ảnh hiện chưa sẵn sàng.');
    }
    const folder = (
      process.env.MINIO_SUPPORT_IMAGE_FOLDER ?? 'support-images'
    ).replace(/^\/+|\/+$/g, '');
    const timestamp = Math.floor(Date.now() / 1000);
    return this.minioService.createUploadSignature({
      timestamp,
      folder,
      includeMaxBytes: true,
    });
  }

  private normalizeImageUrl(raw?: string): string | null {
    const trimmed = raw?.trim();
    if (!trimmed) return null;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new BadRequestException('Đường dẫn ảnh minh chứng không hợp lệ.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestException('Đường dẫn ảnh minh chứng không hợp lệ.');
    }
    const configuredPublic = (
      process.env.MINIO_PUBLIC_ENDPOINT ??
      process.env.MINIO_ENDPOINT ??
      ''
    ).trim();
    if (configuredPublic) {
      try {
        const expected = new URL(
          configuredPublic.includes('://')
            ? configuredPublic
            : `https://${configuredPublic}`,
        );
        const folder = (
          process.env.MINIO_SUPPORT_IMAGE_FOLDER ?? 'support-images'
        ).replace(/^\/+|\/+$/g, '');
        if (
          parsed.origin !== expected.origin ||
          !parsed.pathname.includes(`/${folder}/`)
        ) {
          throw new BadRequestException(
            'Ảnh minh chứng phải được tải lên trực tiếp qua hệ thống.',
          );
        }
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
      }
    }
    return parsed.toString().slice(0, 1000);
  }

  async createTicket(userId: string, dto: CreateSupportTicketDto) {
    const subject = dto.subject?.trim() || '';
    const message = dto.message?.trim() || '';
    if (subject.length < 3 || subject.length > 120) {
      throw new BadRequestException('Tiêu đề phải từ 3 đến 120 ký tự.');
    }
    if (message.length < 5 || message.length > 2000) {
      throw new BadRequestException(
        'Nội dung chi tiết phải từ 5 đến 2000 ký tự.',
      );
    }

    const imageUrl = this.normalizeImageUrl(dto.imageUrl);

    const ticket = await this.prisma.supportTicket.create({
      data: {
        userId,
        category: dto.category ?? SupportTicketCategory.BUG,
        subject,
        message,
        pageUrl: dto.pageUrl?.trim().slice(0, 300) || null,
        imageUrl,
        status: SupportTicketStatus.OPEN,
      },
    });

    if (this.discord) {
      const profiles = this.profilesService
        ? await this.profilesService
            .resolveUsers([userId])
            .catch(() => new Map())
        : new Map();
      const authorName =
        (profiles.get(userId) as { fullName?: string } | undefined)?.fullName ||
        userId;
      void this.discord
        .sendAnnouncement({
          title: `📩 Báo lỗi / Hỗ trợ mới [${ticket.category}]`,
          description: `**${authorName}**: ${ticket.subject}\n\n${ticket.message.slice(0, 400)}${ticket.pageUrl ? `\n\nTrang: \`${ticket.pageUrl}\`` : ''}`,
          color: 0xf59e0b,
          fields: [{ name: 'Ticket ID', value: ticket.id, inline: true }],
        })
        .catch(() => undefined);
    }

    return ticket;
  }

  async listMyTickets(userId: string) {
    const items = await this.prisma.supportTicket.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { items };
  }

  async listAdminTickets(query: QuerySupportTicketsDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
    };

    const [items, total, openCount, inProgressCount] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.supportTicket.count({ where }),
      this.prisma.supportTicket.count({
        where: { status: SupportTicketStatus.OPEN },
      }),
      this.prisma.supportTicket.count({
        where: { status: SupportTicketStatus.IN_PROGRESS },
      }),
    ]);

    const userIds = Array.from(
      new Set(
        items
          .flatMap((t) => [t.userId, t.repliedBy])
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const profiles =
      this.profilesService && userIds.length > 0
        ? await this.profilesService
            .resolveUsers(userIds)
            .catch(
              () => new Map<string, { fullName?: string; email?: string }>(),
            )
        : new Map<string, { fullName?: string; email?: string }>();

    return {
      items: items.map((t) => {
        const u = profiles.get(t.userId);
        const r = t.repliedBy ? profiles.get(t.repliedBy) : undefined;
        return {
          ...t,
          userFullName: u?.fullName ?? t.userId,
          userEmail: u?.email ?? '',
          repliedByName: r?.fullName ?? t.repliedBy ?? null,
        };
      }),
      summary: { openCount, inProgressCount, total },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async replyAdminTicket(
    ticketId: string,
    adminId: string,
    dto: UpdateSupportTicketDto,
  ) {
    const existing = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy yêu cầu hỗ trợ.');
    }

    const newReply = dto.adminReply?.trim();
    const hasStatusChange =
      dto.status !== undefined && dto.status !== existing.status;
    if (!newReply && !hasStatusChange) {
      throw new BadRequestException(
        'Vui lòng nhập nội dung phản hồi hoặc thay đổi trạng thái.',
      );
    }

    const replyText = newReply || existing.adminReply;
    const nextStatus =
      dto.status ?? (newReply ? SupportTicketStatus.RESOLVED : existing.status);

    const updated = await this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: {
        status: nextStatus,
        ...(newReply
          ? {
              adminReply: newReply,
              repliedBy: adminId,
              repliedAt: new Date(),
            }
          : {}),
      },
    });

    // Notify reporter via real-time NotificationCenter
    try {
      const notifMsg = replyText
        ? `Admin đã phản hồi yêu cầu "${existing.subject}": ${replyText.slice(0, 180)}`
        : `Trạng thái yêu cầu "${existing.subject}" đã cập nhật sang ${nextStatus}.`;
      const rows = await this.prisma.notification.createManyAndReturn({
        data: [
          {
            userId: existing.userId,
            type: NotificationType.SUPPORT_TICKET_REPLIED,
            title: 'Phản hồi từ đội ngũ Hỗ trợ',
            message: notifMsg,
            dedupKey: `support:reply:${ticketId}:${Date.now()}`,
          },
        ],
        skipDuplicates: true,
      });
      if (rows.length > 0 && this.notificationService) {
        await this.notificationService.publishCreated(rows);
      }
    } catch (err) {
      this.logger.warn(
        `Failed to send support reply notification for ticket=${ticketId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    return updated;
  }
}
