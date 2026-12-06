import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CoinRewardSource, PvpMatchStatus, XpSourceType } from '@prisma/client';
import { randomBytes } from 'crypto';
import { EventEmitter } from 'events';
import {
  Observable,
  defer,
  from,
  fromEvent,
  map,
  merge,
  of,
  switchMap,
  takeWhile,
} from 'rxjs';
import { getCoinProviderMode } from '../coin/coin-api.client';
import { CoinTrackingService } from '../coin/coin-tracking.service';
import { LiveCoinRewardAdapter } from '../coin/live-coin-reward.adapter';
import { DiscordWebhookService } from '../discord-webhook/discord-webhook.service';
import { businessDate } from '../leaderboard/leaderboard-rules';
import { PrismaService } from '../prisma/prisma.service';
import { ProfilesService } from '../profiles/profiles.service';
import { MockCoinWalletService } from '../wallet/mock-coin-wallet.service';
import { XpService } from '../xp/xp.service';

const PVP_QUESTIONS_PER_MATCH = 5;
const PVP_DAILY_COIN_MATCH_CAP = 3;
const PVP_DAILY_XP_MATCH_CAP = 5;
const PVP_MIN_REWARD_DURATION_MS = 10_000;
const PVP_WIN_COINS = 5;
const PVP_WIN_XP = 30;
const PVP_LOSS_XP = 10;

@Injectable()
export class PvpService {
  private readonly emitter = new EventEmitter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly xpService: XpService,
    @Optional() private readonly profilesService?: ProfilesService,
    @Optional() private readonly mockWalletService?: MockCoinWalletService,
    @Optional() private readonly coinTrackingService?: CoinTrackingService,
    @Optional() private readonly liveRewardAdapter?: LiveCoinRewardAdapter,
    @Optional() private readonly discordWebhook?: DiscordWebhookService,
  ) {
    this.emitter.setMaxListeners(200);
  }

  private emitMatch(matchId: string, event: Record<string, unknown>) {
    this.emitter.emit(`match:${matchId}`, event);
  }

  async assertParticipant(matchId: string, userId: string): Promise<void> {
    const match = await this.prisma.pvpMatch.findUnique({
      where: { id: matchId },
      select: { player1Id: true, player2Id: true },
    });
    if (!match) throw new NotFoundException('Không tìm thấy trận đấu.');
    if (match.player1Id !== userId && match.player2Id !== userId) {
      throw new BadRequestException('Bạn không thuộc trận đấu này.');
    }
  }

  streamMatch(
    matchId: string,
    userId: string,
  ): Observable<{ data: Record<string, unknown> }> {
    return defer(() => from(this.assertParticipant(matchId, userId))).pipe(
      switchMap(() =>
        merge(
          of({ data: { type: 'CONNECTED', matchId } }),
          fromEvent(this.emitter, `match:${matchId}`).pipe(
            map((payload) => ({ data: payload as Record<string, unknown> })),
            takeWhile(
              (ev) =>
                ev.data.type !== 'MATCH_END' &&
                ev.data.type !== 'MATCH_CANCELLED',
              true,
            ),
          ),
        ),
      ),
    );
  }

  async getMyRating(userId: string) {
    const rating = await this.prisma.pvpUserRating.findUnique({
      where: { userId },
    });
    return (
      rating ?? {
        userId,
        elo: 1000,
        wins: 0,
        losses: 0,
        draws: 0,
        winStreak: 0,
        bestWinStreak: 0,
      }
    );
  }

  async getLeaderboard() {
    const rows = await this.prisma.pvpUserRating.findMany({
      orderBy: [{ elo: 'desc' }, { wins: 'desc' }],
      take: 20,
    });
    const ids = rows.map((r) => r.userId);
    const profiles =
      this.profilesService && ids.length > 0
        ? await this.profilesService.resolveUsers(ids).catch(() => new Map())
        : new Map();
    return rows.map((r, idx) => {
      const p = profiles.get(r.userId);
      return {
        rank: idx + 1,
        userId: r.userId,
        fullName: p?.fullName ?? null,
        avatarUrl: p?.avatarUrl ?? null,
        elo: r.elo,
        wins: r.wins,
        losses: r.losses,
        draws: r.draws,
        winStreak: r.winStreak,
      };
    });
  }

  async createMatch(userId: string, topicId?: string) {
    let resolvedTopicId = topicId?.trim();
    if (!resolvedTopicId) {
      const firstTopic = await this.prisma.topic.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (!firstTopic) {
        throw new BadRequestException('Chưa có chủ đề nào để tạo trận PvP.');
      }
      resolvedTopicId = firstTopic.id;
    }

    const quizzes = await this.prisma.quiz.findMany({
      where: { topicId: resolvedTopicId },
      select: { id: true },
      take: 30,
    });
    if (quizzes.length === 0) {
      throw new BadRequestException('Chủ đề này chưa có câu hỏi để đấu PvP.');
    }

    const shuffled = [...quizzes]
      .sort(() => Math.random() - 0.5)
      .slice(0, Math.min(PVP_QUESTIONS_PER_MATCH, quizzes.length))
      .map((q) => q.id);

    const inviteCode = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();

    const match = await this.prisma.pvpMatch.create({
      data: {
        topicId: resolvedTopicId,
        inviteCode,
        status: PvpMatchStatus.WAITING,
        player1Id: userId,
        questionIds: shuffled,
      },
    });

    return match;
  }

  async joinByCode(userId: string, inviteCode: string) {
    const code = inviteCode?.trim().toUpperCase();
    const match = await this.prisma.pvpMatch.findUnique({
      where: { inviteCode: code },
    });
    if (!match) {
      throw new NotFoundException('Không tìm thấy phòng PvP với mã này.');
    }
    if (match.player1Id === userId || match.player2Id === userId) {
      return match;
    }
    if (match.status !== PvpMatchStatus.WAITING || match.player2Id) {
      throw new BadRequestException(
        'Phòng PvP này đã đủ người hoặc đã kết thúc.',
      );
    }

    // Atomic conditional update prevents two concurrent joiners from overwriting player2Id
    const claimed = await this.prisma.pvpMatch.updateMany({
      where: {
        id: match.id,
        status: PvpMatchStatus.WAITING,
        player2Id: null,
      },
      data: {
        player2Id: userId,
        status: PvpMatchStatus.IN_PROGRESS,
        startedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      throw new BadRequestException(
        'Phòng PvP này đã có người khác vào trước.',
      );
    }
    const updated = await this.prisma.pvpMatch.findUniqueOrThrow({
      where: { id: match.id },
    });

    this.emitMatch(updated.id, {
      type: 'MATCH_START',
      matchId: updated.id,
      player1Id: updated.player1Id,
      player2Id: updated.player2Id,
      startedAt: updated.startedAt?.toISOString(),
    });

    return updated;
  }

  async leaveOrCancelMatch(matchId: string, userId: string) {
    const match = await this.prisma.pvpMatch.findUnique({
      where: { id: matchId },
    });
    if (!match) {
      throw new NotFoundException('Không tìm thấy phòng PvP.');
    }
    if (match.player1Id !== userId && match.player2Id !== userId) {
      throw new BadRequestException('Bạn không thuộc trận đấu này.');
    }

    if (match.status === PvpMatchStatus.WAITING) {
      const cancelled = await this.prisma.pvpMatch.updateMany({
        where: { id: matchId, status: PvpMatchStatus.WAITING },
        data: { status: PvpMatchStatus.CANCELLED, endedAt: new Date() },
      });
      if (cancelled.count > 0) {
        this.emitMatch(matchId, {
          type: 'MATCH_CANCELLED',
          matchId,
          cancelledBy: userId,
        });
      }
      return { status: PvpMatchStatus.CANCELLED, cancelled: true };
    }

    if (match.status === PvpMatchStatus.IN_PROGRESS && match.player2Id) {
      const opponentId =
        match.player1Id === userId ? match.player2Id : match.player1Id;
      const forfeited = await this.prisma.pvpMatch.updateMany({
        where: { id: matchId, status: PvpMatchStatus.IN_PROGRESS },
        data: {
          status: PvpMatchStatus.COMPLETED,
          winnerId: opponentId,
          endedAt: new Date(),
        },
      });
      if (forfeited.count > 0) {
        this.emitMatch(matchId, {
          type: 'MATCH_END',
          matchId,
          winnerId: opponentId,
          forfeitedBy: userId,
          player1Score: match.player1Score,
          player2Score: match.player2Score,
        });
        await this.settleMatch(
          matchId,
          match.player1Id,
          match.player2Id,
          opponentId,
        );
      }
      return {
        status: PvpMatchStatus.COMPLETED,
        forfeited: true,
        winnerId: opponentId,
      };
    }

    return { status: match.status, unchanged: true };
  }

  async getMatchDetail(matchId: string, userId: string) {
    const match = await this.prisma.pvpMatch.findUnique({
      where: { id: matchId },
      include: { answers: true },
    });
    if (!match) throw new NotFoundException('Không tìm thấy trận đấu.');
    if (match.player1Id !== userId && match.player2Id !== userId) {
      throw new BadRequestException('Bạn không thuộc trận đấu này.');
    }

    const [quizzes, profiles] = await Promise.all([
      this.prisma.quiz.findMany({
        where: { id: { in: match.questionIds } },
        include: { options: { orderBy: { id: 'asc' } } },
      }),
      this.profilesService
        ? this.profilesService
            .resolveUsers(
              [match.player1Id, match.player2Id].filter((id): id is string =>
                Boolean(id),
              ),
            )
            .catch(() => new Map())
        : Promise.resolve(new Map()),
    ]);

    const quizMap = new Map(quizzes.map((q) => [q.id, q]));
    const isCompleted = match.status === PvpMatchStatus.COMPLETED;
    const orderedQuestions = match.questionIds
      .map((id, idx) => {
        const q = quizMap.get(id);
        if (!q) return null;
        return {
          index: idx,
          quizId: q.id,
          question: q.question,
          code: q.code ?? null,
          imageUrl: q.imageUrl ?? null,
          ...(isCompleted
            ? {
                correctAnswer: q.answer,
                explanation: q.explanation ?? null,
              }
            : {}),
          options: q.options.map((o) => ({
            id: o.id,
            label: o.label,
            text: o.content,
            isCode: Boolean(o.isCode),
          })),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const p1 = profiles.get(match.player1Id);
    const p2 = match.player2Id ? profiles.get(match.player2Id) : null;

    return {
      id: match.id,
      inviteCode: match.inviteCode,
      status: match.status,
      player1: {
        userId: match.player1Id,
        fullName: p1?.fullName ?? 'Người chơi 1',
        avatarUrl: p1?.avatarUrl ?? null,
        score: match.player1Score,
        answeredCount: match.answers.filter((a) => a.userId === match.player1Id)
          .length,
      },
      player2: match.player2Id
        ? {
            userId: match.player2Id,
            fullName: p2?.fullName ?? 'Người chơi 2',
            avatarUrl: p2?.avatarUrl ?? null,
            score: match.player2Score,
            answeredCount: match.answers.filter(
              (a) => a.userId === match.player2Id,
            ).length,
          }
        : null,
      winnerId: match.winnerId,
      myAnswers: match.answers
        .filter((a) => a.userId === userId)
        .map((a) => ({
          questionIndex: a.questionIndex,
          selectedAnswer: a.selectedAnswer,
          isCorrect: a.isCorrect,
          points: a.points,
        })),
      questions: orderedQuestions,
    };
  }

  async submitAnswer(
    matchId: string,
    userId: string,
    payload: {
      questionIndex: number;
      selectedAnswer: string;
      responseMs?: number;
    },
  ) {
    const match = await this.prisma.pvpMatch.findUnique({
      where: { id: matchId },
      include: { answers: true },
    });
    if (!match) throw new NotFoundException('Không tìm thấy trận đấu.');
    if (match.status !== PvpMatchStatus.IN_PROGRESS) {
      throw new BadRequestException('Trận đấu chưa bắt đầu hoặc đã kết thúc.');
    }
    if (match.player1Id !== userId && match.player2Id !== userId) {
      throw new BadRequestException('Bạn không thuộc trận đấu này.');
    }

    const qId = match.questionIds[payload?.questionIndex];
    if (!qId) throw new BadRequestException('Câu hỏi không hợp lệ.');
    if (
      typeof payload?.selectedAnswer !== 'string' ||
      !payload.selectedAnswer.trim()
    ) {
      throw new BadRequestException('Vui lòng chọn một đáp án hợp lệ.');
    }

    const quiz = await this.prisma.quiz.findUnique({
      where: { id: qId },
      select: { answer: true },
    });
    if (!quiz) throw new NotFoundException('Không tìm thấy câu hỏi.');

    const isCorrect =
      payload.selectedAnswer.trim().toLowerCase() ===
      quiz.answer.trim().toLowerCase();
    // Server-authoritative response time: prevents client from forging responseMs = 0 for max speed bonus
    const myPrevAnswers = match.answers
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const refTimeMs =
      myPrevAnswers[0]?.createdAt?.getTime() ??
      match.startedAt?.getTime() ??
      Date.now() - 5_000;
    const serverElapsedMs = Math.max(400, Date.now() - refTimeMs);
    const safeMs = Math.min(60_000, serverElapsedMs);
    const speedBonus = isCorrect
      ? Math.max(0, Math.round((15_000 - safeMs) / 300))
      : 0;
    const points = isCorrect ? 100 + speedBonus : 0;

    const savedAnswer = await this.prisma.pvpMatchAnswer.upsert({
      where: {
        matchId_userId_questionIndex: {
          matchId,
          userId,
          questionIndex: payload.questionIndex,
        },
      },
      update: {},
      create: {
        matchId,
        userId,
        questionIndex: payload.questionIndex,
        selectedAnswer: payload.selectedAnswer,
        isCorrect,
        responseMs: safeMs,
        points,
      },
    });

    const allAnswers = await this.prisma.pvpMatchAnswer.findMany({
      where: { matchId },
    });
    const p1Answers = allAnswers.filter((a) => a.userId === match.player1Id);
    const p2Answers = allAnswers.filter((a) => a.userId === match.player2Id);
    const p1Score = p1Answers.reduce((s, a) => s + a.points, 0);
    const p2Score = p2Answers.reduce((s, a) => s + a.points, 0);

    const totalQ = match.questionIds.length;
    const bothFinished =
      p1Answers.length >= totalQ && p2Answers.length >= totalQ;

    let winnerId: string | null = null;
    if (bothFinished) {
      if (p1Score > p2Score) winnerId = match.player1Id;
      else if (p2Score > p1Score) winnerId = match.player2Id;
    }

    let settledNow = false;
    if (bothFinished) {
      const transition = await this.prisma.pvpMatch.updateMany({
        where: { id: matchId, status: PvpMatchStatus.IN_PROGRESS },
        data: {
          player1Score: p1Score,
          player2Score: p2Score,
          status: PvpMatchStatus.COMPLETED,
          winnerId,
          endedAt: new Date(),
        },
      });
      settledNow = transition.count === 1;
    } else {
      await this.prisma.pvpMatch.updateMany({
        where: { id: matchId, status: PvpMatchStatus.IN_PROGRESS },
        data: {
          player1Score: p1Score,
          player2Score: p2Score,
        },
      });
    }

    if (!bothFinished || settledNow) {
      this.emitMatch(matchId, {
        type: bothFinished ? 'MATCH_END' : 'OPPONENT_PROGRESS',
        matchId,
        player1Score: p1Score,
        player2Score: p2Score,
        p1Answered: p1Answers.length,
        p2Answered: p2Answers.length,
        winnerId,
      });
    }

    if (settledNow && match.player2Id) {
      await this.settleMatch(
        matchId,
        match.player1Id,
        match.player2Id,
        winnerId,
      );
    }

    return {
      isCorrect: savedAnswer.isCorrect,
      points: savedAnswer.points,
      correctAnswer: quiz.answer,
      matchCompleted: bothFinished,
      winnerId,
      player1Score: p1Score,
      player2Score: p2Score,
    };
  }

  private async settleMatch(
    matchId: string,
    p1Id: string,
    p2Id: string,
    winnerId: string | null,
  ) {
    const updateOne = async (uid: string, outcome: 'WIN' | 'LOSS' | 'DRAW') => {
      const cur = await this.getMyRating(uid);
      const eloDelta = outcome === 'WIN' ? 20 : outcome === 'LOSS' ? -15 : 0;
      const nextStreak = outcome === 'WIN' ? cur.winStreak + 1 : 0;
      const nextBest = Math.max(cur.bestWinStreak, nextStreak);
      await this.prisma.pvpUserRating.upsert({
        where: { userId: uid },
        update: {
          elo: Math.max(100, cur.elo + eloDelta),
          wins: outcome === 'WIN' ? { increment: 1 } : undefined,
          losses: outcome === 'LOSS' ? { increment: 1 } : undefined,
          draws: outcome === 'DRAW' ? { increment: 1 } : undefined,
          winStreak: nextStreak,
          bestWinStreak: nextBest,
        },
        create: {
          userId: uid,
          elo: Math.max(100, 1000 + eloDelta),
          wins: outcome === 'WIN' ? 1 : 0,
          losses: outcome === 'LOSS' ? 1 : 0,
          draws: outcome === 'DRAW' ? 1 : 0,
          winStreak: nextStreak,
          bestWinStreak: nextBest,
        },
      });

      const day = businessDate(new Date());
      const dayStart = new Date(`${day}T00:00:00.000+07:00`);
      const matchMeta = await this.prisma.pvpMatch
        .findUnique({
          where: { id: matchId },
          select: { startedAt: true, endedAt: true },
        })
        .catch(() => null);
      const durationMs =
        matchMeta?.startedAt && matchMeta?.endedAt
          ? matchMeta.endedAt.getTime() - matchMeta.startedAt.getTime()
          : PVP_MIN_REWARD_DURATION_MS;
      const meetsMinDuration = durationMs >= PVP_MIN_REWARD_DURATION_MS;

      if (meetsMinDuration) {
        const todayPlayed = await this.prisma.pvpMatch.count({
          where: {
            status: PvpMatchStatus.COMPLETED,
            endedAt: { gte: dayStart },
            OR: [{ player1Id: uid }, { player2Id: uid }],
          },
        });
        if (todayPlayed <= PVP_DAILY_XP_MATCH_CAP) {
          await this.xpService.award(
            uid,
            XpSourceType.PVP_MATCH,
            `pvp:${matchId}:${uid}`,
            outcome === 'WIN' ? PVP_WIN_XP : PVP_LOSS_XP,
          );
        }
      }

      if (outcome === 'WIN') {
        if (meetsMinDuration) {
          const opponentId = uid === p1Id ? p2Id : p1Id;
          await this.awardWinCoinsIfUnderDailyCap(uid, opponentId, matchId);
        }
        if (nextStreak === 5) {
          void this.discordWebhook?.sendAnnouncement({
            title: '🔥 Chuỗi thắng 5 trận PvP 1v1 liên tiếp!',
            description: `Chiến binh \`${uid}\` vừa đạt chuỗi 5 trận thắng liên tiếp trên Đấu trường PvP BCN Arena!`,
            color: 0xf97316,
          });
        }
      }
    };

    await Promise.all([
      updateOne(
        p1Id,
        winnerId === null ? 'DRAW' : winnerId === p1Id ? 'WIN' : 'LOSS',
      ),
      updateOne(
        p2Id,
        winnerId === null ? 'DRAW' : winnerId === p2Id ? 'WIN' : 'LOSS',
      ),
    ]);
  }

  private async awardWinCoinsIfUnderDailyCap(
    userId: string,
    opponentId: string,
    matchId: string,
  ) {
    const day = businessDate(new Date());
    const dayStart = new Date(`${day}T00:00:00.000+07:00`);
    // Fail-closed on DB error + anti-collusion: max 3 rewarded wins/day and max 1 vs same opponent/day
    const [todayWins, todayWinsVsOpponent] = await Promise.all([
      this.prisma.pvpMatch.count({
        where: {
          winnerId: userId,
          status: PvpMatchStatus.COMPLETED,
          endedAt: { gte: dayStart },
        },
      }),
      this.prisma.pvpMatch.count({
        where: {
          winnerId: userId,
          status: PvpMatchStatus.COMPLETED,
          endedAt: { gte: dayStart },
          OR: [
            { player1Id: userId, player2Id: opponentId },
            { player1Id: opponentId, player2Id: userId },
          ],
        },
      }),
    ]);
    if (todayWins > PVP_DAILY_COIN_MATCH_CAP || todayWinsVsOpponent > 1) return;

    const idempotencyKey = `pvp:win:${matchId}:${userId}`;
    const reason = `Thưởng thắng trận PvP 1v1 (${matchId.slice(-6)})`;
    if (getCoinProviderMode() === 'live') {
      if (!this.liveRewardAdapter || !this.coinTrackingService) return;
      const prep = await this.liveRewardAdapter.preparePayload({
        userId,
        amount: PVP_WIN_COINS,
        idempotencyKey,
        source: CoinRewardSource.PVP_MATCH,
        description: reason,
        metadata: { kind: 'PVP_MATCH', matchId },
      });
      if (!prep.ok || !prep.payload) return;
      const tracked = await this.coinTrackingService.recordPending({
        userId,
        amount: prep.payload.amount,
        source: CoinRewardSource.PVP_MATCH,
        reason,
        referenceId: matchId,
        idempotencyKey,
        requestPayload: prep.payload,
      });
      if (tracked.status === 'SUCCESS') return;
      const res = await this.liveRewardAdapter.dispatchPayload(prep.payload);
      if (res.status === 'SUCCESS') {
        await this.coinTrackingService.recordSuccess(
          idempotencyKey,
          res.externalTxId,
          res.responsePayload,
        );
      } else if (res.status === 'UNKNOWN' || res.status === 'PENDING') {
        await this.coinTrackingService.recordUnknown(
          idempotencyKey,
          res.errorMessage,
          res.responsePayload,
          res.errorCode,
        );
      } else if (res.status === 'FAILED') {
        await this.coinTrackingService.recordFailed(
          idempotencyKey,
          res.errorMessage,
          res.responsePayload,
          res.errorCode,
        );
      }
      return;
    }

    if (this.mockWalletService) {
      await this.mockWalletService.creditReward({
        userId,
        amount: PVP_WIN_COINS,
        idempotencyKey,
        source: 'PVP_MATCH',
        description: reason,
      });
    }
  }

  // --------------------------------------------------------------------------
  // ADMIN MANAGEMENT
  // --------------------------------------------------------------------------

  async getAdminOverview() {
    const [total, waiting, inProgress, completed, cancelled, ratedPlayers] =
      await Promise.all([
        this.prisma.pvpMatch.count(),
        this.prisma.pvpMatch.count({
          where: { status: PvpMatchStatus.WAITING },
        }),
        this.prisma.pvpMatch.count({
          where: { status: PvpMatchStatus.IN_PROGRESS },
        }),
        this.prisma.pvpMatch.count({
          where: { status: PvpMatchStatus.COMPLETED },
        }),
        this.prisma.pvpMatch.count({
          where: { status: PvpMatchStatus.CANCELLED },
        }),
        this.prisma.pvpUserRating.count(),
      ]);

    return { total, waiting, inProgress, completed, cancelled, ratedPlayers };
  }

  async listAdminMatches(status?: string, page = 1, limit = 15) {
    const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
    const safeLimit = Number.isFinite(limit)
      ? Math.min(50, Math.max(1, Math.floor(limit)))
      : 15;
    const validStatuses = new Set<string>(Object.values(PvpMatchStatus));
    const where =
      status && validStatuses.has(status)
        ? { status: status as PvpMatchStatus }
        : {};

    const [total, rows] = await Promise.all([
      this.prisma.pvpMatch.count({ where }),
      this.prisma.pvpMatch.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
    ]);

    const ids = Array.from(
      new Set(
        rows
          .flatMap((m) => [m.player1Id, m.player2Id])
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const profiles =
      this.profilesService && ids.length > 0
        ? await this.profilesService.resolveUsers(ids).catch(() => new Map())
        : new Map();

    return {
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
      items: rows.map((m) => ({
        id: m.id,
        inviteCode: m.inviteCode,
        status: m.status,
        player1Id: m.player1Id,
        player1Name: profiles.get(m.player1Id)?.fullName ?? m.player1Id,
        player1Score: m.player1Score,
        player2Id: m.player2Id,
        player2Name: m.player2Id
          ? (profiles.get(m.player2Id)?.fullName ?? m.player2Id)
          : null,
        player2Score: m.player2Score,
        winnerId: m.winnerId,
        createdAt: m.createdAt.toISOString(),
        endedAt: m.endedAt?.toISOString() ?? null,
      })),
    };
  }

  async cancelAdminMatch(matchId: string) {
    const updated = await this.prisma.pvpMatch.updateMany({
      where: {
        id: matchId,
        status: { in: [PvpMatchStatus.WAITING, PvpMatchStatus.IN_PROGRESS] },
      },
      data: { status: PvpMatchStatus.CANCELLED, endedAt: new Date() },
    });
    if (updated.count === 0) {
      const match = await this.prisma.pvpMatch.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new NotFoundException('Không tìm thấy trận đấu PvP.');
      }
      throw new BadRequestException(
        'Trận đấu đã kết thúc hoặc đã bị hủy trước đó.',
      );
    }

    this.emitMatch(matchId, { type: 'MATCH_CANCELLED', matchId });
    return { id: matchId, status: PvpMatchStatus.CANCELLED };
  }

  async resetAdminUserRating(userId: string) {
    const existing = await this.prisma.pvpUserRating.findUnique({
      where: { userId },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy hồ sơ ELO của người chơi.');
    }
    return this.prisma.pvpUserRating.update({
      where: { userId },
      data: {
        elo: 1000,
        wins: 0,
        losses: 0,
        draws: 0,
        winStreak: 0,
        bestWinStreak: 0,
      },
    });
  }

  async resetAdminSeasonRatings() {
    const res = await this.prisma.pvpUserRating.updateMany({
      data: { elo: 1000, winStreak: 0 },
    });
    return { resetCount: res.count };
  }
}
