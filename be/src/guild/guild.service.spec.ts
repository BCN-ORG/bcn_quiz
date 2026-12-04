import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  GuildJoinPolicy,
  GuildJoinRequestStatus,
  GuildRole,
} from '@prisma/client';
import { GUILD_CREATE_COST_COINS, GuildService } from './guild.service';

describe('GuildService', () => {
  it('validates guild tag, debits 100 coins on creation, and creates guild with 10 slots', async () => {
    process.env.COIN_PROVIDER = 'mock';
    const prisma = {
      guildMember: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      guild: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'g1',
          name: 'BCN Legends',
          tag: 'BCN',
          description: 'Team',
          maxMembers: 10,
          joinPolicy: GuildJoinPolicy.APPROVAL,
        }),
      },
    };
    const mockWallet = {
      debitPurchase: jest
        .fn()
        .mockResolvedValue({ debited: true, balance: 150 }),
    };
    const svc = new GuildService(
      prisma as never,
      undefined,
      undefined,
      mockWallet as never,
    );
    await expect(
      svc.createGuild('u1', { name: 'AB', tag: '!' }),
    ).rejects.toThrow(BadRequestException);

    const created = await svc.createGuild('u1', {
      name: 'BCN Legends',
      tag: 'bcn',
      description: 'Team',
    });
    expect(created.tag).toBe('BCN');
    expect(mockWallet.debitPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        amount: GUILD_CREATE_COST_COINS,
      }),
    );
  });

  it('creates PENDING join request for APPROVAL guild instead of instant join', async () => {
    const prisma = {
      guildMember: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      guild: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'g1',
          name: 'Private Guild',
          tag: 'PRV',
          leaderId: 'leader-1',
          maxMembers: 10,
          joinPolicy: GuildJoinPolicy.APPROVAL,
          _count: { members: 3 },
        }),
      },
      guildJoinRequest: {
        upsert: jest.fn().mockResolvedValue({
          id: 'req-1',
          status: GuildJoinRequestStatus.PENDING,
        }),
      },
      notification: {
        createManyAndReturn: jest.fn().mockResolvedValue([]),
      },
    };
    const svc = new GuildService(prisma as never);
    const res = await svc.joinGuild('u2', 'g1', 'Cho minh vao voi');
    expect(res).toMatchObject({
      requested: true,
      status: GuildJoinRequestStatus.PENDING,
    });
    expect(prisma.guildMember.create).not.toHaveBeenCalled();
  });

  it('allows leader to upgrade capacity 10 -> 15 for 80 Coins and blocks non-leader', async () => {
    process.env.COIN_PROVIDER = 'mock';
    const prisma = {
      guildMember: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'm1',
          userId: 'leader-1',
          guildId: 'g1',
          role: GuildRole.LEADER,
          guild: { id: 'g1', tag: 'BCN', maxMembers: 10 },
        }),
      },
      guild: {
        update: jest.fn().mockResolvedValue({ id: 'g1', maxMembers: 15 }),
      },
    };
    const mockWallet = {
      debitPurchase: jest
        .fn()
        .mockResolvedValue({ debited: true, balance: 200 }),
    };
    const svc = new GuildService(
      prisma as never,
      undefined,
      undefined,
      mockWallet as never,
    );
    const res = await svc.upgradeMyGuildCapacity('leader-1');
    expect(res.upgraded).toBe(true);
    expect(res.maxMembers).toBe(15);
    expect(mockWallet.debitPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'leader-1', amount: 80 }),
    );

    prisma.guildMember.findUnique.mockResolvedValueOnce({
      id: 'm2',
      userId: 'member-1',
      guildId: 'g1',
      role: GuildRole.MEMBER,
      guild: { id: 'g1', tag: 'BCN', maxMembers: 15 },
    });
    await expect(svc.upgradeMyGuildCapacity('member-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects reducing maxMembers below current member count in updateAdminGuild', async () => {
    const prisma = {
      guild: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'g1',
          name: 'BCN Legends',
          tag: 'BCN',
          description: '',
          maxMembers: 10,
          _count: { members: 6 },
        }),
      },
    };
    const svc = new GuildService(prisma as never);
    await expect(svc.updateAdminGuild('g1', { maxMembers: 4 })).rejects.toThrow(
      BadRequestException,
    );
  });
});
