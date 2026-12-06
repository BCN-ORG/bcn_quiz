'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowCircleUp,
  Check,
  Coins,
  Crown,
  LockKey,
  LockOpen,
  PlusCircle,
  ShieldStar,
  SignOut,
  Sword,
  Trophy,
  UserMinus,
  UsersThree,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { request } from '@/lib/api';
import { ConfirmDialog, Loading } from '@/components/ui';

type GuildJoinPolicy = 'OPEN' | 'APPROVAL';

interface GuildSummary {
  id: string;
  name: string;
  tag: string;
  description: string;
  memberCount: number;
  maxMembers: number;
  joinPolicy: GuildJoinPolicy;
  myRequestStatus: 'PENDING' | null;
  latestBossDamage: number;
}

interface GuildJoinRequestItem {
  id: string;
  userId: string;
  fullName: string;
  message: string;
  createdAt: string;
}

interface MyGuildDetail {
  id: string;
  name: string;
  tag: string;
  description: string;
  myRole: string;
  maxMembers: number;
  joinPolicy: GuildJoinPolicy;
  nextUpgrade: { nextMaxMembers: number; cost: number } | null;
  pendingRequestsCount: number;
  weeklyBossTitle: string | null;
  totalWeeklyDamage: number;
  members: Array<{
    userId: string;
    role: string;
    fullName: string | null;
    weeklyDamage: number;
  }>;
}

interface GuildBossRank {
  rank: number;
  guildId: string;
  name: string;
  tag: string;
  totalDamage: number;
  participantCount: number;
}

export default function GuildsPage() {
  const [myGuild, setMyGuild] = useState<MyGuildDetail | null>(null);
  const [guilds, setGuilds] = useState<GuildSummary[]>([]);
  const [bossLb, setBossLb] = useState<{
    seasonTitle: string | null;
    leaderboard: GuildBossRank[];
  }>({ seasonTitle: null, leaderboard: [] });
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [description, setDescription] = useState('');
  const [joinPolicy, setJoinPolicy] = useState<GuildJoinPolicy>('APPROVAL');
  const [joinRequests, setJoinRequests] = useState<GuildJoinRequestItem[]>([]);
  const [kickTarget, setKickTarget] = useState<{ userId: string; name: string } | null>(null);
  const [upgradeConfirm, setUpgradeConfirm] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [me, all, lb] = await Promise.all([
        request.get<{ guild: MyGuildDetail | null }>('/guilds/me'),
        request.get<GuildSummary[]>('/guilds'),
        request.get<{ seasonTitle: string | null; leaderboard: GuildBossRank[] }>(
          '/guilds/leaderboard',
        ),
      ]);
      setMyGuild(me.guild);
      setGuilds(all ?? []);
      setBossLb(lb ?? { seasonTitle: null, leaderboard: [] });

      if (me.guild && (me.guild.myRole === 'LEADER' || me.guild.myRole === 'OFFICER')) {
        const reqRes = await request
          .get<{ items: GuildJoinRequestItem[] }>('/guilds/me/requests')
          .catch(() => ({ items: [] }));
        setJoinRequests(reqRes.items ?? []);
      } else {
        setJoinRequests([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu Bang hội.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const [createConfirm, setCreateConfirm] = useState(false);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setCreateConfirm(true);
  };

  const handleConfirmCreate = async () => {
    if (busy) return;
    setCreateConfirm(false);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await request.post('/guilds', { name, tag, description, joinPolicy });
      setName('');
      setTag('');
      setDescription('');
      setNotice('Đã thành lập Bang hội thành công (-100 Coin · 10 thành viên).');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo Bang hội.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (g: GuildSummary) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await request.post<{ requested?: boolean }>(`/guilds/${g.id}/join`, {});
      if (res?.requested) {
        setNotice(`Đã gửi đơn xin gia nhập [${g.tag}] ${g.name}. Đang chờ Chủ bang xét duyệt.`);
      } else {
        setNotice(`Đã gia nhập [${g.tag}] ${g.name}!`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gia nhập.');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewRequest = async (requestId: string, decision: 'APPROVED' | 'REJECTED') => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await request.post(`/guilds/me/requests/${requestId}/review`, { decision });
      setNotice(decision === 'APPROVED' ? 'Đã phê duyệt thành viên mới.' : 'Đã từ chối đơn xin gia nhập.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xử lý đơn.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmKick = async () => {
    if (!kickTarget || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await request.delete(`/guilds/me/members/${kickTarget.userId}`);
      setNotice(`Đã mời ${kickTarget.name} ra khỏi Bang hội.`);
      setKickTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kick thành viên.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleJoinPolicy = async () => {
    if (!myGuild || busy) return;
    const nextPolicy: GuildJoinPolicy = myGuild.joinPolicy === 'APPROVAL' ? 'OPEN' : 'APPROVAL';
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await request.patch('/guilds/me/settings', { joinPolicy: nextPolicy });
      setNotice(
        nextPolicy === 'APPROVAL'
          ? 'Đã bật chế độ Cần xét duyệt khi gia nhập.'
          : 'Đã chuyển sang chế độ Công khai (tự do gia nhập).',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi cài đặt Bang hội.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmUpgrade = async () => {
    if (!myGuild?.nextUpgrade || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await request.post<{ maxMembers: number; costCoins?: number }>('/guilds/me/upgrade', {});
      setUpgradeConfirm(false);
      setNotice(`Đã nâng cấp sức chứa Bang hội lên ${res.maxMembers} thành viên!`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể nâng cấp sức chứa.');
      setUpgradeConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setLeaveConfirm(false);
    try {
      await request.post('/guilds/leave', {});
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể rời Bang hội.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading label="Đang tải Bang hội học tập..." />;

  const maxMemberDmg = myGuild
    ? Math.max(1, ...myGuild.members.map((m) => m.weeklyDamage))
    : 1;

  return (
    <div className="arena-page">
      <section className="arena-hero arena-hero--guild">
        <div className="arena-hero__main">
          <span className="arena-hero__eyebrow">
            <ShieldStar size={13} weight="fill" /> Tổ đội học tập · Đua Boss Tuần
          </span>
          <h1 className="arena-hero__title">Bang Hội Học Tập & Đua Boss Tuần</h1>
          <p className="arena-hero__sub">
            Lập tổ đội khởi đầu 10 thành viên (nâng cấp tối đa 50 người), cùng đánh Boss Tuần để cộng dồn sát thương tranh Top Bang hội.
          </p>
        </div>

        {myGuild ? (
          <div className="arena-hero__aside">
            <div className="pvp-rating-strip">
              <div className="pvp-rating-stat">
                <small>Bang của bạn</small>
                <strong>[{myGuild.tag}] {myGuild.name}</strong>
              </div>
              <div className="pvp-rating-divider" />
              <div className="pvp-rating-stat">
                <small>Sát thương tuần</small>
                <strong style={{ color: '#fde047' }}>
                  {myGuild.totalWeeklyDamage.toLocaleString('vi-VN')}
                </strong>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {error ? (
        <div role="alert" className="arena-notice arena-notice--error">
          <WarningCircle size={18} weight="fill" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="arena-two-col">
        <div className="arena-stack">
      {myGuild ? (
        <section className="arena-card">
          <div className="arena-section-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span className="gd-tag-badge">{myGuild.tag}</span>
              <div>
                <h2 className="arena-section-title" style={{ fontSize: 19 }}>
                  {myGuild.name}
                </h2>
                <p style={{ margin: '2px 0 0', color: 'var(--muted)', fontSize: 13 }}>
                  {myGuild.description || 'Bang hội học tập BCN Arena'}
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {myGuild.myRole === 'LEADER' ? (
                <button
                  type="button"
                  className="button secondary btn-sm"
                  disabled={busy}
                  onClick={() => void handleToggleJoinPolicy()}
                  title="Chuyển đổi chế độ gia nhập Bang hội"
                >
                  {myGuild.joinPolicy === 'APPROVAL' ? (
                    <>
                      <LockKey size={15} weight="bold" /> Cần xét duyệt
                    </>
                  ) : (
                    <>
                      <LockOpen size={15} weight="bold" /> Công khai
                    </>
                  )}
                </button>
              ) : (
                <span className="status">
                  {myGuild.joinPolicy === 'APPROVAL' ? 'Cần xét duyệt' : 'Công khai'}
                </span>
              )}
              {myGuild.myRole === 'LEADER' && myGuild.nextUpgrade ? (
                <button
                  type="button"
                  className="button btn-sm"
                  disabled={busy}
                  onClick={() => setUpgradeConfirm(true)}
                >
                  <ArrowCircleUp size={15} weight="bold" />
                  Nâng lên {myGuild.nextUpgrade.nextMaxMembers} người ({myGuild.nextUpgrade.cost} Coin)
                </button>
              ) : null}
              <button
                type="button"
                className="button secondary btn-sm"
                disabled={busy}
                onClick={() => setLeaveConfirm(true)}
              >
                <SignOut size={15} /> Rời Bang hội
              </button>
            </div>
          </div>

          {notice ? (
            <div className="notice notice-success" style={{ marginTop: 0 }}>
              {notice}
            </div>
          ) : null}

          <div className="arena-kpi-grid">
            <div className="arena-kpi-card">
              <div className="arena-kpi-icon">
                <UsersThree size={22} weight="fill" />
              </div>
              <div className="arena-kpi-meta">
                <span className="arena-kpi-label">Quân số hiện tại</span>
                <span className="arena-kpi-value">
                  {myGuild.members.length}/{myGuild.maxMembers}
                </span>
              </div>
            </div>

            <div className="arena-kpi-card">
              <div className="arena-kpi-icon arena-kpi-icon--crimson">
                <Sword size={22} weight="fill" />
              </div>
              <div className="arena-kpi-meta">
                <span className="arena-kpi-label">
                  Tổng sát thương {myGuild.weeklyBossTitle || 'Boss tuần'}
                </span>
                <span className="arena-kpi-value">
                  {myGuild.totalWeeklyDamage.toLocaleString('vi-VN')}
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 10 }}>
            <strong style={{ fontSize: 13.5, color: 'var(--muted)' }}>
              Đóng góp của thành viên tuần này
            </strong>
            {myGuild.members.map((m) => {
              const barPct =
                m.weeklyDamage > 0
                  ? Math.max(6, Math.round((m.weeklyDamage / maxMemberDmg) * 100))
                  : 0;
              return (
                <div key={m.userId} className="gd-member-row">
                  <div className="gd-member-top">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      {m.role === 'LEADER' ? (
                        <Crown size={15} weight="fill" color="#f59e0b" />
                      ) : null}
                      <strong>{m.fullName || m.userId}</strong>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: 'var(--surface)',
                          color: 'var(--muted)',
                          border: '1px solid var(--line)',
                        }}
                      >
                        {m.role === 'LEADER'
                          ? 'Bang chủ'
                          : m.role === 'OFFICER'
                            ? 'Phó bang'
                            : 'Thành viên'}
                      </span>
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span className="arena-lb-score" style={{ fontSize: 13 }}>
                        {m.weeklyDamage.toLocaleString('vi-VN')} DMG
                      </span>
                      {((myGuild.myRole === 'LEADER' && m.role !== 'LEADER') ||
                        (myGuild.myRole === 'OFFICER' && m.role === 'MEMBER')) ? (
                        <button
                          type="button"
                          className="button danger btn-sm"
                          disabled={busy}
                          onClick={() =>
                            setKickTarget({
                              userId: m.userId,
                              name: m.fullName || m.userId,
                            })
                          }
                          title="Mời thành viên này khỏi Bang hội"
                          style={{ minHeight: 28, padding: '3px 8px', fontSize: 12 }}
                        >
                          <UserMinus size={14} weight="bold" /> Kick
                        </button>
                      ) : null}
                    </span>
                  </div>
                  <div className="arena-progress" style={{ height: 6 }}>
                    <div
                      className="arena-progress__fill"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {(myGuild.myRole === 'LEADER' || myGuild.myRole === 'OFFICER') &&
          joinRequests.length > 0 ? (
            <div
              style={{
                display: 'grid',
                gap: 10,
                paddingTop: 14,
                borderTop: '1px solid var(--line)',
              }}
            >
              <strong style={{ fontSize: 14, color: 'var(--text)' }}>
                Đơn xin gia nhập đang chờ duyệt ({joinRequests.length})
              </strong>
              {joinRequests.map((reqItem) => (
                <div key={reqItem.id} className="list-row" style={{ minHeight: 56 }}>
                  <div>
                    <strong>{reqItem.fullName}</strong>
                    <small>
                      {reqItem.message
                        ? `"${reqItem.message}" · `
                        : ''}
                      {new Date(reqItem.createdAt).toLocaleString('vi-VN')}
                    </small>
                  </div>
                  <div className="list-actions">
                    <button
                      type="button"
                      className="button btn-sm"
                      disabled={busy}
                      onClick={() => void handleReviewRequest(reqItem.id, 'APPROVED')}
                    >
                      <Check size={14} weight="bold" /> Duyệt
                    </button>
                    <button
                      type="button"
                      className="button danger btn-sm"
                      disabled={busy}
                      onClick={() => void handleReviewRequest(reqItem.id, 'REJECTED')}
                    >
                      <X size={14} weight="bold" /> Từ chối
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : (
        <form className="arena-card" onSubmit={(e) => void handleCreate(e)}>
          <div className="arena-section-head">
            <h2 className="arena-section-title">
              <PlusCircle size={20} weight="fill" color="var(--accent)" />
              Thành lập Bang hội mới
            </h2>
            {tag.trim() ? (
              <span className="gd-tag-badge">{tag.trim().toUpperCase()}</span>
            ) : null}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 12,
            }}
          >
            <div className="arena-field">
              <label htmlFor="guild-name">Tên Bang hội (3–32 ký tự)</label>
              <input
                id="guild-name"
                type="text"
                required
                className="arena-input"
                placeholder="VD: Chiến Binh Thuật Toán"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="arena-field">
              <label htmlFor="guild-tag">Tag Bang hội (2–6 ký tự)</label>
              <input
                id="guild-tag"
                type="text"
                required
                maxLength={6}
                className="arena-input arena-input--code"
                placeholder="VD: BCN"
                value={tag}
                onChange={(e) => setTag(e.target.value.toUpperCase())}
              />
            </div>
          </div>

          <div className="arena-field">
            <label htmlFor="guild-desc">Mô tả mục tiêu học tập</label>
            <input
              id="guild-desc"
              type="text"
              className="arena-input"
              placeholder="VD: Cùng nhau cày 500 câu hỏi mỗi tuần và phá đảo Boss!"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="arena-field">
            <label htmlFor="guild-policy">Chế độ gia nhập</label>
            <select
              id="guild-policy"
              className="ui-select"
              value={joinPolicy}
              onChange={(e) => setJoinPolicy(e.target.value as GuildJoinPolicy)}
            >
              <option value="APPROVAL">Cần Chủ bang xét duyệt (Riêng tư / Khuyên dùng)</option>
              <option value="OPEN">Công khai (Ai cũng có thể vào ngay)</option>
            </select>
          </div>

          {notice ? (
            <div className="notice notice-success" style={{ marginTop: 0 }}>
              {notice}
            </div>
          ) : null}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                color: 'var(--muted)',
                fontWeight: 600,
              }}
            >
              <Coins size={16} weight="fill" color="#f59e0b" />
              Phí mở bang: <b style={{ color: 'var(--text)' }}>100 Coin</b> (10 thành viên · nâng cấp thêm sau)
            </span>
            <button type="submit" className="button" disabled={busy}>
              <PlusCircle size={17} weight="fill" />
              {busy ? 'Đang khởi tạo…' : 'Tạo Bang hội (100 Coin)'}
            </button>
          </div>
        </form>
      )}

      {/* Browse Guilds */}
      {!myGuild ? (
        <section className="arena-card">
          <div className="arena-section-head">
            <h2 className="arena-section-title">
              <UsersThree size={20} weight="fill" color="var(--accent)" />
              Danh sách Bang hội đang mở ({guilds.length})
            </h2>
          </div>

          {guilds.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13.5 }}>
              Chưa có Bang hội nào — hãy là người đầu tiên thành lập!
            </p>
          ) : (
            <div className="gd-browse-grid">
              {guilds.map((g) => {
                const full = g.memberCount >= g.maxMembers;
                const fillPct = Math.min(
                  100,
                  Math.round((g.memberCount / Math.max(1, g.maxMembers)) * 100),
                );
                return (
                  <article key={g.id} className="gd-browse-card">
                    <div style={{ display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                          <span className="gd-tag-badge">{g.tag}</span>
                          <strong style={{ fontSize: 15 }}>{g.name}</strong>
                        </div>
                        <span className="status" style={{ fontSize: 11 }}>
                          {g.joinPolicy === 'APPROVAL' ? 'Cần duyệt' : 'Tự do'}
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                        {g.description || 'Bang hội học tập BCN Arena'}
                      </p>
                    </div>

                    <div style={{ display: 'grid', gap: 10 }}>
                      <div style={{ display: 'grid', gap: 4 }}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 12,
                            color: 'var(--muted)',
                            fontWeight: 600,
                          }}
                        >
                          <span>Thành viên</span>
                          <span>
                            {g.memberCount}/{g.maxMembers}
                          </span>
                        </div>
                        <div className="arena-progress" style={{ height: 6 }}>
                          <div
                            className="arena-progress__fill"
                            style={{ width: `${fillPct}%` }}
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy || full || g.myRequestStatus === 'PENDING'}
                        onClick={() => void handleJoin(g)}
                      >
                        {full
                          ? 'Đã đủ thành viên'
                          : g.myRequestStatus === 'PENDING'
                            ? 'Đã gửi đơn — Chờ duyệt'
                            : g.joinPolicy === 'APPROVAL'
                              ? 'Gửi đơn xin gia nhập'
                              : 'Gia nhập ngay'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
        </div>

      {/* Guild Boss Leaderboard */}
      <section className="arena-card">
        <div className="arena-section-head">
          <h2 className="arena-section-title">
            <Trophy size={20} weight="fill" color="#f59e0b" />
            Bảng Xếp Hạng Guild Boss Tuần
            {bossLb.seasonTitle ? ` · ${bossLb.seasonTitle}` : ''}
          </h2>
        </div>

        {bossLb.leaderboard.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13.5 }}>
            Chưa có Bang hội nào ghi nhận sát thương Boss trong tuần này.
          </p>
        ) : (
          <div className="arena-lb-list">
            {bossLb.leaderboard.map((g) => (
              <div
                key={g.guildId}
                className={`arena-lb-row ${g.rank <= 3 ? `is-top-${g.rank}` : ''}`}
              >
                <div className="arena-lb-left">
                  <span className="arena-rank-pill">#{g.rank}</span>
                  <span className="gd-tag-badge">{g.tag}</span>
                  <div style={{ minWidth: 0 }}>
                    <div className="arena-lb-name">{g.name}</div>
                    <div className="arena-lb-sub">
                      {g.participantCount} thành viên tham gia đánh Boss
                    </div>
                  </div>
                </div>
                <span className="arena-lb-score">
                  {g.totalDamage.toLocaleString('vi-VN')} DMG
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
      </div>

      <ConfirmDialog
        open={createConfirm}
        title="Xác nhận thành lập Bang hội"
        message={`Thành lập Bang hội [${tag.trim().toUpperCase() || 'TAG'}] ${name.trim() || ''} với phí khởi tạo 100 Coin (giới hạn ban đầu 10 thành viên)?`}
        confirmLabel="Thanh toán 100 Coin"
        busy={busy}
        onConfirm={() => void handleConfirmCreate()}
        onCancel={() => setCreateConfirm(false)}
      />

      <ConfirmDialog
        open={Boolean(kickTarget)}
        title="Xác nhận mời khỏi Bang hội"
        message={`Bạn chắc chắn muốn mời ${kickTarget?.name ?? 'thành viên này'} ra khỏi Bang hội?`}
        confirmLabel="Xác nhận Kick"
        danger
        busy={busy}
        onConfirm={() => void handleConfirmKick()}
        onCancel={() => setKickTarget(null)}
      />

      <ConfirmDialog
        open={upgradeConfirm && Boolean(myGuild?.nextUpgrade)}
        title="Nâng cấp sức chứa Bang hội"
        message={
          myGuild?.nextUpgrade
            ? `Nâng giới hạn thành viên từ ${myGuild.maxMembers} lên ${myGuild.nextUpgrade.nextMaxMembers} người với chi phí ${myGuild.nextUpgrade.cost} Coin?`
            : ''
        }
        confirmLabel={
          myGuild?.nextUpgrade
            ? `Thanh toán ${myGuild.nextUpgrade.cost} Coin`
            : 'Xác nhận'
        }
        busy={busy}
        onConfirm={() => void handleConfirmUpgrade()}
        onCancel={() => setUpgradeConfirm(false)}
      />
      <ConfirmDialog
        open={leaveConfirm && Boolean(myGuild)}
        title="Xác nhận rời Bang hội"
        message={
          myGuild?.myRole === 'LEADER'
            ? myGuild.members.length <= 1
              ? `Bạn là thành viên duy nhất của [${myGuild.tag}] ${myGuild.name}. Rời bang sẽ giải tán Bang hội này vĩnh viễn!`
              : `Bạn đang là Bang chủ của [${myGuild.tag}] ${myGuild.name}. Nếu rời bang, quyền Bang chủ sẽ tự động chuyển cho thành viên gia nhập sớm nhất.`
            : `Bạn chắc chắn muốn rời khỏi Bang hội [${myGuild?.tag ?? ''}] ${myGuild?.name ?? ''}?`
        }
        confirmLabel="Xác nhận rời bang"
        danger
        cancelPrimary
        busy={busy}
        onConfirm={() => void handleLeave()}
        onCancel={() => setLeaveConfirm(false)}
      />
    </div>
  );
}
