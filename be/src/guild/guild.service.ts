import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  GuildJoinPolicy,
  GuildJoinRequestStatus,
  GuildRole,
  NotificationType,
  Prisma,
} from '@prisma/client';
import { CoinApiClient, getCoinProviderMode } from '../coin/coin-api.client';
import { DiscordWebhookService } from '../discord-webhook/discord-webhook.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProfilesService } from '../profiles/profiles.service';
import { CoinWalletService } from '../wallet/coin-wallet.interface';
import { MockCoinWalletService } from '../wallet/mock-coin-wallet.service';

export const GUILD_CREATE_COST_COINS = 100;
export const GUILD_DEFAULT_MAX_MEMBERS = 10;
export const GUILD_UPGRADE_STEP = 5;
export const GUILD_MAX_MEMBERS_CAP = 50;

const GUILD_UPGRADE_TIERS: ReadonlyArray<{
  fromMax: number;
  toMax: number;
  cost: number;
}> = [
  { fromMax: 10, toMax: 15, cost: 80 },
  { fromMax: 15, toMax: 20, cost: 120 },
  { fromMax: 20, toMax: 25, cost: 180 },
  { fromMax: 25, toMax: 30, cost: 250 },
  { fromMax: 30, toMax: 35, cost: 350 },
  { fromMax: 35, toMax: 40, cost: 450 },
  { fromMax: 40, toMax: 45, cost: 600 },
  { fromMax: 45, toMax: 50, cost: 800 },
];

export function getNextGuildUpgrade(currentMaxMembers: number): {
  nextMaxMembers: number;
  cost: number;
} | null {
  if (currentMaxMembers >= GUILD_MAX_MEMBERS_CAP) return null;
  const matched = GUILD_UPGRADE_TIERS.find(
    (tier) => currentMaxMembers < tier.toMax,
  );
  if (!matched) return null;
  return { nextMaxMembers: matched.toMax, cost: matched.cost };
}

@Injectable()
export class GuildService {
  private readonly logger = new Logger(GuildService.name);
  private readonly userLocks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly profilesService?: ProfilesService,
    @Optional() private readonly discordWebhook?: DiscordWebhookService,
    @Optional() private readonly mockWalletService?: MockCoinWalletService,
    @Optional() private readonly coinWalletService?: CoinWalletService,
    @Optional() private readonly coinApiClient?: CoinApiClient,
    @Optional() private readonly notificationService?: NotificationService,
  ) {}

  private async withUserLock<T>(
    userId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const prev = this.userLocks.get(userId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => gate);
    this.userLocks.set(userId, chained);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.userLocks.get(userId) === chained) {
        this.userLocks.delete(userId);
      }
    }
  }

  private async debitGuildCoins(
    userId: string,
    amount: number,
    idempotencyKey: string,
    description: string,
  ): Promise<{ debited: boolean; balance?: number }> {
    const mode = getCoinProviderMode();
    if (mode === 'live') {
      if (!this.coinWalletService || !this.coinApiClient) {
        throw new BadRequestException(
          'Ví Coin chưa sẵn sàng để thanh toán giao dịch Bang hội.',
        );
      }
      const treasuryDiscordId = this.coinApiClient.getTreasuryDiscordId();
      if (!treasuryDiscordId) {
        throw new BadRequestException(
          'Chưa cấu hình tài khoản quỹ hệ thống để thanh toán Coin.',
        );
      }
      const transfer = await this.coinWalletService.transferToDiscordId(
        userId,
        userId,
        treasuryDiscordId,
        amount,
        idempotencyKey,
        description,
      );
      return { debited: true, balance: transfer.senderBalance };
    }

    if (!this.mockWalletService) {
      return { debited: true };
    }
    const res = await this.mockWalletService.debitPurchase({
      userId,
      amount,
      idempotencyKey,
      description,
    });
    return { debited: res.debited, balance: res.balance };
  }

  private async notifyUser(
    userId: string,
    type: NotificationType,
    title: string,
    message: string,
    dedupKey: string,
  ) {
    try {
      const rows = await this.prisma.notification.createManyAndReturn({
        data: [{ userId, type, title, message, dedupKey }],
        skipDuplicates: true,
      });
      if (rows.length > 0 && this.notificationService) {
        await this.notificationService.publishCreated(rows);
      }
    } catch (err) {
      this.logger.warn(
        `Guild notification failed for user=${userId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async listGuilds(userId?: string) {
    const [guilds, pendingRequests] = await Promise.all([
      this.prisma.guild.findMany({
        include: {
          _count: { select: { members: true } },
          bossStats: { orderBy: { updatedAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      userId
        ? this.prisma.guildJoinRequest
            .findMany({
              where: { userId, status: GuildJoinRequestStatus.PENDING },
              select: { guildId: true, status: true },
            })
            .catch(
              () =>
                [] as Array<{
                  guildId: string;
                  status: GuildJoinRequestStatus;
                }>,
            )
        : Promise.resolve(
            [] as Array<{ guildId: string; status: GuildJoinRequestStatus }>,
          ),
    ]);
    const pendingSet = new Set(pendingRequests.map((r) => r.guildId));
    return guilds.map((g) => ({
      id: g.id,
      name: g.name,
      tag: g.tag,
      description: g.description,
      leaderId: g.leaderId,
      memberCount: g._count.members,
      maxMembers: g.maxMembers,
      joinPolicy: g.joinPolicy,
      myRequestStatus: pendingSet.has(g.id) ? 'PENDING' : null,
      latestBossDamage: g.bossStats[0]?.totalDamage ?? 0,
    }));
  }

  async getMyGuild(userId: string) {
    const membership = await this.prisma.guildMember.findUnique({
      where: { userId },
      include: {
        guild: {
          include: {
            members: { orderBy: { joinedAt: 'asc' } },
            bossStats: { orderBy: { updatedAt: 'desc' }, take: 1 },
          },
        },
      },
    });
    if (!membership) return { guild: null };

    const memberIds = membership.guild.members.map((m) => m.userId);
    let userMap = new Map<
      string,
      {
        id: string;
        fullName: string | null;
        email: string;
        avatarUrl: string | null;
      }
    >();
    if (this.profilesService && memberIds.length > 0) {
      userMap = await this.profilesService
        .resolveUsers(memberIds)
        .catch(() => userMap);
    }

    // Aggregate current week Boss stats for members
    const activeBoss = await this.prisma.bossWeeklySeason
      .findFirst({
        where: { isActive: true },
        orderBy: { startsAt: 'desc' },
        select: { id: true, name: true },
      })
      .catch(() => null);

    let damageByUser = new Map<string, number>();
    if (activeBoss && memberIds.length > 0) {
      const stats = await this.prisma.bossUserWeeklyStat
        .findMany({
          where: { seasonId: activeBoss.id, userId: { in: memberIds } },
          select: { userId: true, highestScore: true },
        })
        .catch(() => [] as Array<{ userId: string; highestScore: number }>);
      damageByUser = new Map(stats.map((s) => [s.userId, s.highestScore]));
      const totalDamage = stats.reduce((acc, s) => acc + s.highestScore, 0);
      await this.prisma.guildBossContribution
        .upsert({
          where: {
            seasonId_guildId: {
              seasonId: activeBoss.id,
              guildId: membership.guild.id,
            },
          },
          update: { totalDamage, participantCount: stats.length },
          create: {
            seasonId: activeBoss.id,
            guildId: membership.guild.id,
            totalDamage,
            participantCount: stats.length,
          },
        })
        .catch(() => undefined);
    }

    const totalWeeklyDamage = memberIds.reduce(
      (sum, id) => sum + (damageByUser.get(id) ?? 0),
      0,
    );

    const canManage =
      membership.role === GuildRole.LEADER ||
      membership.role === GuildRole.OFFICER;
    const pendingRequestsCount = canManage
      ? await this.prisma.guildJoinRequest
          .count({
            where: {
              guildId: membership.guild.id,
              status: GuildJoinRequestStatus.PENDING,
            },
          })
          .catch(() => 0)
      : 0;

    return {
      guild: {
        id: membership.guild.id,
        name: membership.guild.name,
        tag: membership.guild.tag,
        description: membership.guild.description,
        leaderId: membership.guild.leaderId,
        myRole: membership.role,
        maxMembers: membership.guild.maxMembers,
        joinPolicy: membership.guild.joinPolicy,
        nextUpgrade: getNextGuildUpgrade(membership.guild.maxMembers),
        pendingRequestsCount,
        weeklyBossTitle: activeBoss?.name ?? null,
        totalWeeklyDamage,
        members: membership.guild.members.map((m) => {
          const prof = userMap.get(m.userId);
          return {
            userId: m.userId,
            role: m.role,
            joinedAt: m.joinedAt,
            fullName: prof?.fullName ?? null,
            avatarUrl: prof?.avatarUrl ?? null,
            weeklyDamage: damageByUser.get(m.userId) ?? 0,
          };
        }),
      },
    };
  }

  async createGuild(
    userId: string,
    payload: {
      name: string;
      tag: string;
      description?: string;
      joinPolicy?: 'OPEN' | 'APPROVAL';
      idempotencyKey?: string;
    },
  ) {
    return this.withUserLock(userId, async () => {
      const name = payload.name?.trim();
      const tag = payload.tag?.trim().toUpperCase();
      if (!name || name.length < 3 || name.length > 32) {
        throw new BadRequestException('Tên Bang hội phải từ 3 đến 32 ký tự.');
      }
      if (!tag || !/^[A-Z0-9]{2,6}$/.test(tag)) {
        throw new BadRequestException(
          'Tag Bang hội phải gồm 2–6 ký tự chữ/số.',
        );
      }

      const already = await this.prisma.guildMember.findUnique({
        where: { userId },
      });
      if (already) {
        throw new BadRequestException(
          'Bạn đã thuộc một Bang hội. Hãy rời Bang hội hiện tại trước.',
        );
      }

      // Pre-check uniqueness before debiting 100 Coins
      const duplicate = await this.prisma.guild.findFirst({
        where: { OR: [{ name }, { tag }] },
        select: { id: true },
      });
      if (duplicate) {
        throw new BadRequestException(
          'Tên hoặc Tag Bang hội này đã tồn tại, vui lòng chọn tên khác.',
        );
      }

      const joinPolicy =
        payload.joinPolicy === 'OPEN'
          ? GuildJoinPolicy.OPEN
          : GuildJoinPolicy.APPROVAL;
      const idemKey =
        payload.idempotencyKey?.trim().slice(0, 100) ||
        `guild:create:${userId}:${tag}:${Date.now()}`;

      const debit = await this.debitGuildCoins(
        userId,
        GUILD_CREATE_COST_COINS,
        idemKey,
        `Phí thành lập Bang hội [${tag}] ${name} (${GUILD_DEFAULT_MAX_MEMBERS} thành viên)`,
      );
      if (!debit.debited) {
        throw new BadRequestException(
          'Giao dịch thành lập Bang hội đã được xử lý trước đó.',
        );
      }

      let guild;
      try {
        guild = await this.prisma.guild.create({
          data: {
            name,
            tag,
            description: payload.description?.trim().slice(0, 200) ?? '',
            leaderId: userId,
            maxMembers: GUILD_DEFAULT_MAX_MEMBERS,
            joinPolicy,
            members: {
              create: { userId, role: GuildRole.LEADER },
            },
          },
        });
      } catch (err: unknown) {
        if (getCoinProviderMode() !== 'live' && this.mockWalletService) {
          await this.mockWalletService
            .creditReward({
              userId,
              amount: GUILD_CREATE_COST_COINS,
              idempotencyKey: `guild:create:refund:${idemKey}`,
              source: 'GUILD_CREATE_REFUND',
              description: `Hoàn phí thành lập Bang hội [${tag}] do lỗi tạo`,
            })
            .catch(() => undefined);
        } else if (getCoinProviderMode() === 'live') {
          this.logger.error(
            `[GuildCreateRefundRequired] userId=${userId} amount=${GUILD_CREATE_COST_COINS} idemKey=${idemKey} tag=${tag}: DB create failed after live debit`,
          );
        }
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          throw new BadRequestException(
            'Tên hoặc Tag Bang hội này đã tồn tại, vui lòng chọn tên khác.',
          );
        }
        throw err;
      }

      void this.discordWebhook?.sendAnnouncement({
        title: `🛡️ Bang hội mới thành lập: [${guild.tag}] ${guild.name}`,
        description:
          guild.description ||
          'Một bang hội học tập mới vừa gia nhập BCN Arena!',
        color: 0x10b981,
      });

      return {
        ...guild,
        costCoins: GUILD_CREATE_COST_COINS,
        balance: debit.balance,
      };
    });
  }

  async joinGuild(userId: string, guildId: string, message?: string) {
    const already = await this.prisma.guildMember.findUnique({
      where: { userId },
    });
    if (already) {
      throw new BadRequestException('Bạn đã gia nhập một Bang hội rồi.');
    }

    const guild = await this.prisma.guild.findUnique({
      where: { id: guildId },
      include: { _count: { select: { members: true } } },
    });
    if (!guild) {
      throw new NotFoundException('Không tìm thấy Bang hội.');
    }
    if (guild._count.members >= guild.maxMembers) {
      throw new BadRequestException('Bang hội đã đủ số lượng thành viên.');
    }

    if (guild.joinPolicy === GuildJoinPolicy.APPROVAL) {
      const cleanMessage = message?.trim().slice(0, 200) ?? '';
      const request = await this.prisma.guildJoinRequest.upsert({
        where: { guildId_userId: { guildId, userId } },
        update: {
          message: cleanMessage,
          status: GuildJoinRequestStatus.PENDING,
          reviewedBy: null,
          reviewedAt: null,
        },
        create: {
          guildId,
          userId,
          message: cleanMessage,
          status: GuildJoinRequestStatus.PENDING,
        },
      });

      const profiles = this.profilesService
        ? await this.profilesService
            .resolveUsers([userId])
            .catch(() => new Map<string, { fullName?: string | null }>())
        : new Map<string, { fullName?: string | null }>();
      const applicantName = profiles.get(userId)?.fullName || 'Một học viên';
      void this.notifyUser(
        guild.leaderId,
        NotificationType.GUILD_JOIN_REQUEST,
        `Đơn xin gia nhập [${guild.tag}] ${guild.name}`,
        `${applicantName} vừa gửi đơn xin gia nhập bang hội của bạn.${cleanMessage ? ` Lời nhắn: "${cleanMessage}"` : ''}`,
        `guild:req:${guildId}:${userId}:${Date.now()}`,
      );

      return {
        requested: true,
        status: request.status,
        guildId,
      };
    }

    const member = await this.prisma.guildMember.create({
      data: { guildId, userId, role: GuildRole.MEMBER },
    });
    return {
      requested: false,
      joined: true,
      member,
    };
  }

  async listMyGuildRequests(userId: string) {
    const membership = await this.prisma.guildMember.findUnique({
      where: { userId },
    });
    if (
      !membership ||
      (membership.role !== GuildRole.LEADER &&
        membership.role !== GuildRole.OFFICER)
    ) {
      throw new ForbiddenException(
        'Chỉ Chủ bang hoặc Phó bang mới có quyền xem đơn xin gia nhập.',
      );
    }

    const requests = await this.prisma.guildJoinRequest.findMany({
      where: {
        guildId: membership.guildId,
        status: GuildJoinRequestStatus.PENDING,
      },
      orderBy: { createdAt: 'asc' },
    });

    const userIds = requests.map((r) => r.userId);
    const profiles =
      this.profilesService && userIds.length > 0
        ? await this.profilesService
            .resolveUsers(userIds)
            .catch(
              () =>
                new Map<
                  string,
                  { fullName?: string | null; avatarUrl?: string | null }
                >(),
            )
        : new Map<
            string,
            { fullName?: string | null; avatarUrl?: string | null }
          >();

    return {
      items: requests.map((r) => ({
        id: r.id,
        guildId: r.guildId,
        userId: r.userId,
        message: r.message,
        status: r.status,
        createdAt: r.createdAt,
        fullName: profiles.get(r.userId)?.fullName ?? r.userId,
        avatarUrl: profiles.get(r.userId)?.avatarUrl ?? null,
      })),
    };
  }

  async reviewJoinRequest(
    reviewerId: string,
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
  ) {
    const membership = await this.prisma.guildMember.findUnique({
      where: { userId: reviewerId },
      include: {
        guild: { include: { _count: { select: { members: true } } } },
      },
    });
    if (
      !membership ||
      (membership.role !== GuildRole.LEADER &&
        membership.role !== GuildRole.OFFICER)
    ) {
      throw new ForbiddenException(
        'Chỉ Chủ bang hoặc Phó bang mới có quyền xét duyệt đơn.',
      );
    }

    const joinReq = await this.prisma.guildJoinRequest.findUnique({
      where: { id: requestId },
    });
    if (!joinReq || joinReq.guildId !== membership.guildId) {
      throw new NotFoundException('Không tìm thấy đơn xin gia nhập.');
    }
    if (joinReq.status !== GuildJoinRequestStatus.PENDING) {
      throw new BadRequestException('Đơn xin gia nhập này đã được xử lý.');
    }

    if (decision === 'REJECTED') {
      await this.prisma.guildJoinRequest.update({
        where: { id: requestId },
        data: {
          status: GuildJoinRequestStatus.REJECTED,
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
        },
      });
      void this.notifyUser(
        joinReq.userId,
        NotificationType.GUILD_JOIN_REJECTED,
        `Đơn gia nhập [${membership.guild.tag}] bị từ chối`,
        `Chủ bang [${membership.guild.tag}] ${membership.guild.name} đã từ chối đơn xin gia nhập của bạn.`,
        `guild:rej:${requestId}`,
      );
      return { reviewed: true, decision: 'REJECTED' };
    }

    // APPROVED
    if (membership.guild._count.members >= membership.guild.maxMembers) {
      throw new BadRequestException(
        'Bang hội đã đạt giới hạn thành viên. Hãy nâng cấp sức chứa trước khi duyệt thêm.',
      );
    }
    const existingMember = await this.prisma.guildMember.findUnique({
      where: { userId: joinReq.userId },
    });
    if (existingMember) {
      await this.prisma.guildJoinRequest.update({
        where: { id: requestId },
        data: {
          status: GuildJoinRequestStatus.REJECTED,
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
        },
      });
      throw new BadRequestException(
        'Người chơi này đã gia nhập Bang hội khác.',
      );
    }

    await this.prisma.$transaction([
      this.prisma.guildMember.create({
        data: {
          guildId: membership.guildId,
          userId: joinReq.userId,
          role: GuildRole.MEMBER,
        },
      }),
      this.prisma.guildJoinRequest.update({
        where: { id: requestId },
        data: {
          status: GuildJoinRequestStatus.APPROVED,
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
        },
      }),
      this.prisma.guildJoinRequest.deleteMany({
        where: {
          userId: joinReq.userId,
          id: { not: requestId },
          status: GuildJoinRequestStatus.PENDING,
        },
      }),
    ]);

    void this.notifyUser(
      joinReq.userId,
      NotificationType.GUILD_JOIN_APPROVED,
      `Chào mừng gia nhập [${membership.guild.tag}] ${membership.guild.name}!`,
      `Đơn xin gia nhập của bạn đã được phê duyệt. Bạn đã chính thức là thành viên của [${membership.guild.tag}].`,
      `guild:app:${requestId}`,
    );

    return { reviewed: true, decision: 'APPROVED' };
  }

  async kickMember(actorId: string, targetUserId: string) {
    if (actorId === targetUserId) {
      throw new BadRequestException(
        'Không thể tự kick chính mình. Hãy dùng nút Rời Bang hội.',
      );
    }
    const actor = await this.prisma.guildMember.findUnique({
      where: { userId: actorId },
      include: { guild: true },
    });
    if (
      !actor ||
      (actor.role !== GuildRole.LEADER && actor.role !== GuildRole.OFFICER)
    ) {
      throw new ForbiddenException(
        'Chỉ Chủ bang hoặc Phó bang mới có quyền kick thành viên.',
      );
    }
    const target = await this.prisma.guildMember.findUnique({
      where: { userId: targetUserId },
    });
    if (!target || target.guildId !== actor.guildId) {
      throw new NotFoundException(
        'Thành viên này không thuộc Bang hội của bạn.',
      );
    }
    if (target.role === GuildRole.LEADER) {
      throw new ForbiddenException('Không thể kick Chủ bang.');
    }
    if (actor.role === GuildRole.OFFICER && target.role !== GuildRole.MEMBER) {
      throw new ForbiddenException(
        'Phó bang chỉ có thể kick thành viên thường.',
      );
    }

    await this.prisma.guildMember.delete({ where: { id: target.id } });

    void this.notifyUser(
      targetUserId,
      NotificationType.GUILD_KICKED,
      `Bạn đã bị mời khỏi [${actor.guild.tag}] ${actor.guild.name}`,
      `Chủ bang đã xóa bạn khỏi danh sách thành viên của [${actor.guild.tag}] ${actor.guild.name}.`,
      `guild:kick:${actor.guildId}:${targetUserId}:${Date.now()}`,
    );

    return { kicked: true, userId: targetUserId };
  }

  async updateMyGuildSettings(
    leaderId: string,
    payload: { joinPolicy?: 'OPEN' | 'APPROVAL'; description?: string },
  ) {
    const actor = await this.prisma.guildMember.findUnique({
      where: { userId: leaderId },
    });
    if (!actor || actor.role !== GuildRole.LEADER) {
      throw new ForbiddenException(
        'Chỉ Chủ bang mới có quyền thay đổi cài đặt.',
      );
    }

    const data: Prisma.GuildUpdateInput = {};
    if (payload.joinPolicy === 'OPEN' || payload.joinPolicy === 'APPROVAL') {
      data.joinPolicy = payload.joinPolicy as GuildJoinPolicy;
    }
    if (payload.description !== undefined) {
      data.description = payload.description.trim().slice(0, 200);
    }

    return this.prisma.guild.update({
      where: { id: actor.guildId },
      data,
    });
  }

  async upgradeMyGuildCapacity(leaderId: string, idempotencyKey?: string) {
    return this.withUserLock(leaderId, async () => {
      const actor = await this.prisma.guildMember.findUnique({
        where: { userId: leaderId },
        include: { guild: true },
      });
      if (!actor || actor.role !== GuildRole.LEADER) {
        throw new ForbiddenException(
          'Chỉ Chủ bang mới có quyền nâng cấp sức chứa Bang hội.',
        );
      }

      const next = getNextGuildUpgrade(actor.guild.maxMembers);
      if (!next) {
        throw new BadRequestException(
          `Bang hội đã đạt sức chứa tối đa (${GUILD_MAX_MEMBERS_CAP} thành viên).`,
        );
      }

      const idemKey =
        idempotencyKey?.trim().slice(0, 100) ||
        `guild:upgrade:${actor.guildId}:${actor.guild.maxMembers}:${next.nextMaxMembers}`;

      const debit = await this.debitGuildCoins(
        leaderId,
        next.cost,
        idemKey,
        `Nâng cấp sức chứa Bang hội [${actor.guild.tag}] lên ${next.nextMaxMembers} thành viên`,
      );
      if (!debit.debited) {
        return {
          upgraded: false,
          alreadyProcessed: true,
          maxMembers: actor.guild.maxMembers,
          nextUpgrade: getNextGuildUpgrade(actor.guild.maxMembers),
          balance: debit.balance,
        };
      }

      let updated: { maxMembers: number };
      try {
        updated = await this.prisma.guild.update({
          where: { id: actor.guildId },
          data: { maxMembers: next.nextMaxMembers },
        });
      } catch (err) {
        if (getCoinProviderMode() === 'live') {
          this.logger.error(
            `[GuildUpgradeRefundRequired] Live debit succeeded (${next.cost} Coin, key=${idemKey}, leader=${leaderId}, guild=${actor.guildId}) but DB update failed`,
            err instanceof Error ? err.stack : String(err),
          );
        } else if (this.mockWalletService) {
          await this.mockWalletService
            .creditReward({
              userId: leaderId,
              amount: next.cost,
              idempotencyKey: `${idemKey}:refund`,
              source: 'GUILD_UPGRADE_REFUND',
              description: `Hoàn phí nâng cấp Bang hội [${actor.guild.tag}] do lỗi khởi tạo`,
            })
            .catch(() => undefined);
        }
        throw err;
      }

      return {
        upgraded: true,
        alreadyProcessed: false,
        costCoins: next.cost,
        maxMembers: updated.maxMembers,
        nextUpgrade: getNextGuildUpgrade(updated.maxMembers),
        balance: debit.balance,
      };
    });
  }

  async leaveGuild(userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const member = await tx.guildMember.findUnique({
        where: { userId },
      });
      if (!member) {
        throw new BadRequestException('Bạn chưa thuộc Bang hội nào.');
      }
      await tx.guildMember.delete({ where: { id: member.id } });

      const remaining = await tx.guildMember.findFirst({
        where: { guildId: member.guildId },
        orderBy: { joinedAt: 'asc' },
      });
      if (!remaining) {
        await tx.guild.delete({ where: { id: member.guildId } });
      } else if (member.role === GuildRole.LEADER) {
        await tx.guildMember.update({
          where: { id: remaining.id },
          data: { role: GuildRole.LEADER },
        });
        await tx.guild.update({
          where: { id: member.guildId },
          data: { leaderId: remaining.userId },
        });
      }
      return { left: true };
    });
  }

  async getGuildBossLeaderboard() {
    const activeBoss = await this.prisma.bossWeeklySeason
      .findFirst({
        where: { isActive: true },
        orderBy: { startsAt: 'desc' },
        select: { id: true, name: true },
      })
      .catch(() => null);
    if (!activeBoss) return { seasonTitle: null, leaderboard: [] };

    const rows = await this.prisma.guildBossContribution.findMany({
      where: { seasonId: activeBoss.id },
      include: { guild: { select: { id: true, name: true, tag: true } } },
      orderBy: { totalDamage: 'desc' },
      take: 20,
    });

    return {
      seasonTitle: activeBoss.name,
      leaderboard: rows.map((r, idx) => ({
        rank: idx + 1,
        guildId: r.guild.id,
        name: r.guild.name,
        tag: r.guild.tag,
        totalDamage: r.totalDamage,
        participantCount: r.participantCount,
      })),
    };
  }

  // --------------------------------------------------------------------------
  // ADMIN MANAGEMENT
  // --------------------------------------------------------------------------

  async listAdminGuilds() {
    const guilds = await this.prisma.guild.findMany({
      include: {
        _count: { select: { members: true } },
        bossStats: { orderBy: { updatedAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    });

    const leaderIds = Array.from(new Set(guilds.map((g) => g.leaderId)));
    const profiles =
      this.profilesService && leaderIds.length > 0
        ? await this.profilesService
            .resolveUsers(leaderIds)
            .catch(() => new Map())
        : new Map();

    return guilds.map((g) => ({
      id: g.id,
      name: g.name,
      tag: g.tag,
      description: g.description,
      leaderId: g.leaderId,
      leaderName: profiles.get(g.leaderId)?.fullName ?? g.leaderId,
      memberCount: g._count.members,
      maxMembers: g.maxMembers,
      joinPolicy: g.joinPolicy,
      latestBossDamage: g.bossStats[0]?.totalDamage ?? 0,
      createdAt: g.createdAt.toISOString(),
    }));
  }

  async getAdminGuildDetail(guildId: string) {
    const guild = await this.prisma.guild.findUnique({
      where: { id: guildId },
      include: {
        members: { orderBy: { joinedAt: 'asc' } },
        bossStats: { orderBy: { updatedAt: 'desc' }, take: 1 },
      },
    });
    if (!guild) {
      throw new NotFoundException('Không tìm thấy Bang hội.');
    }

    const memberIds = guild.members.map((m) => m.userId);
    const profiles =
      this.profilesService && memberIds.length > 0
        ? await this.profilesService
            .resolveUsers(memberIds)
            .catch(() => new Map())
        : new Map();

    return {
      id: guild.id,
      name: guild.name,
      tag: guild.tag,
      description: guild.description,
      leaderId: guild.leaderId,
      maxMembers: guild.maxMembers,
      joinPolicy: guild.joinPolicy,
      latestBossDamage: guild.bossStats[0]?.totalDamage ?? 0,
      createdAt: guild.createdAt.toISOString(),
      members: guild.members.map((m) => {
        const prof = profiles.get(m.userId);
        return {
          userId: m.userId,
          role: m.role,
          fullName: prof?.fullName ?? null,
          email: prof?.email ?? null,
          joinedAt: m.joinedAt.toISOString(),
        };
      }),
    };
  }

  async updateAdminGuild(
    guildId: string,
    dto: {
      name?: string;
      tag?: string;
      description?: string;
      maxMembers?: number;
      joinPolicy?: 'OPEN' | 'APPROVAL';
    },
  ) {
    const guild = await this.prisma.guild.findUnique({
      where: { id: guildId },
      include: { _count: { select: { members: true } } },
    });
    if (!guild) {
      throw new NotFoundException('Không tìm thấy Bang hội.');
    }

    const name =
      dto.name !== undefined
        ? typeof dto.name === 'string'
          ? dto.name.trim()
          : ''
        : guild.name;
    const tag =
      dto.tag !== undefined
        ? typeof dto.tag === 'string'
          ? dto.tag.trim().toUpperCase()
          : ''
        : guild.tag;
    const description =
      dto.description !== undefined
        ? typeof dto.description === 'string'
          ? dto.description.trim().slice(0, 240)
          : ''
        : guild.description;
    const rawMax =
      dto.maxMembers !== undefined ? Number(dto.maxMembers) : guild.maxMembers;
    if (!Number.isFinite(rawMax)) {
      throw new BadRequestException('Sức chứa thành viên không hợp lệ.');
    }
    const maxMembers = Math.floor(rawMax);

    if (name.length < 3 || name.length > 32) {
      throw new BadRequestException('Tên Bang hội phải từ 3 đến 32 ký tự.');
    }
    if (!/^[A-Z0-9]{2,6}$/.test(tag)) {
      throw new BadRequestException('Tag Bang hội phải gồm 2–6 ký tự chữ/số.');
    }
    if (maxMembers < guild._count.members || maxMembers > 50) {
      throw new BadRequestException(
        `Sức chứa phải từ ${guild._count.members} đến 50 thành viên.`,
      );
    }

    const joinPolicy =
      dto.joinPolicy === 'OPEN' || dto.joinPolicy === 'APPROVAL'
        ? (dto.joinPolicy as GuildJoinPolicy)
        : guild.joinPolicy;

    try {
      return await this.prisma.guild.update({
        where: { id: guildId },
        data: { name, tag, description, maxMembers, joinPolicy },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BadRequestException('Tên hoặc Tag Bang hội đã tồn tại.');
      }
      throw error;
    }
  }

  async kickAdminMember(guildId: string, userId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const member = await tx.guildMember.findFirst({
          where: { guildId, userId },
        });
        if (!member) {
          throw new NotFoundException(
            'Không tìm thấy thành viên trong Bang hội này.',
          );
        }
        await tx.guildMember.delete({ where: { id: member.id } });

        const remaining = await tx.guildMember.findFirst({
          where: { guildId },
          orderBy: { joinedAt: 'asc' },
        });
        if (!remaining) {
          await tx.guild.delete({ where: { id: guildId } });
          return { kicked: true, guildDeleted: true };
        }
        if (member.role === GuildRole.LEADER) {
          await tx.guildMember.update({
            where: { id: remaining.id },
            data: { role: GuildRole.LEADER },
          });
          await tx.guild.update({
            where: { id: guildId },
            data: { leaderId: remaining.userId },
          });
        }
        return { kicked: true, guildDeleted: false };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException(
          'Thành viên hoặc Bang hội không còn tồn tại.',
        );
      }
      throw error;
    }
  }

  async deleteAdminGuild(guildId: string) {
    const existing = await this.prisma.guild.findUnique({
      where: { id: guildId },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy Bang hội.');
    }
    await this.prisma.guild.delete({ where: { id: guildId } });
    return { deleted: true, id: guildId };
  }
}
