'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  Headset,
  PaperPlaneTilt,
} from '@phosphor-icons/react';
import { request } from '@/lib/api';
import { Empty, Loading, PaginationNav } from '@/components/ui';

type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
type TicketCategory =
  | 'BUG'
  | 'QUIZ_ERROR'
  | 'COIN_ISSUE'
  | 'GUILD'
  | 'ACCOUNT'
  | 'OTHER';

interface AdminTicket {
  id: string;
  userId: string;
  userFullName: string;
  userEmail: string;
  category: TicketCategory;
  subject: string;
  message: string;
  pageUrl: string | null;
  status: TicketStatus;
  adminReply: string | null;
  repliedByName: string | null;
  repliedAt: string | null;
  createdAt: string;
}

interface AdminTicketsRes {
  items: AdminTicket[];
  summary: { openCount: number; inProgressCount: number; total: number };
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

const CATEGORY_LABELS: Record<TicketCategory, string> = {
  BUG: 'Lỗi hệ thống',
  QUIZ_ERROR: 'Sai câu hỏi / code',
  COIN_ISSUE: 'Coin / Ví / Shop',
  GUILD: 'Bang hội / Boss / PvP',
  ACCOUNT: 'Tài khoản',
  OTHER: 'Khác',
};

const STATUS_OPTIONS: Array<{ value: TicketStatus; label: string }> = [
  { value: 'OPEN', label: 'Chờ tiếp nhận' },
  { value: 'IN_PROGRESS', label: 'Đang xử lý' },
  { value: 'RESOLVED', label: 'Đã giải quyết' },
  { value: 'CLOSED', label: 'Đã đóng' },
];

export function AdminSupport() {
  const [data, setData] = useState<AdminTicketsRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [page, setPage] = useState(1);
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [draftStatuses, setDraftStatuses] = useState<Record<string, TicketStatus>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (statusFilter) params.set('status', statusFilter);
      if (categoryFilter) params.set('category', categoryFilter);
      const res = await request.get<AdminTicketsRes>(
        `/support/admin/tickets?${params.toString()}`,
      );
      setData(res);
      setDraftReplies((prev) => {
        const next = { ...prev };
        for (const t of res.items) {
          if (next[t.id] === undefined) next[t.id] = t.adminReply ?? '';
        }
        return next;
      });
      setDraftStatuses((prev) => {
        const next = { ...prev };
        for (const t of res.items) {
          if (next[t.id] === undefined) next[t.id] = t.status;
        }
        return next;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách hỗ trợ');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, categoryFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (ticket: AdminTicket) => {
    setSavingId(ticket.id);
    setNotice(null);
    setError(null);
    try {
      await request.patch(`/support/admin/tickets/${ticket.id}`, {
        status: draftStatuses[ticket.id] ?? ticket.status,
        adminReply: draftReplies[ticket.id] ?? '',
      });
      setNotice(`Đã cập nhật & gửi thông báo cho ${ticket.userFullName}.`);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể lưu phản hồi');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section className="panel" aria-label="Quản lý Báo lỗi & Hỗ trợ">
      <div className="section-title" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Headset size={24} weight="duotone" color="var(--accent)" />
          <div>
            <h2 style={{ margin: 0 }}>Báo lỗi &amp; Hỗ trợ người dùng</h2>
            <small style={{ color: 'var(--muted)' }}>
              Đang mở: <b>{data?.summary.openCount ?? 0}</b> · Đang xử lý:{' '}
              <b>{data?.summary.inProgressCount ?? 0}</b> · Tổng:{' '}
              <b>{data?.summary.total ?? 0}</b>
            </small>
          </div>
        </div>
        <button type="button" className="button secondary btn-sm" onClick={() => void load()}>
          <ArrowsClockwise size={16} /> Làm mới
        </button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <label className="field">
          <span>Trạng thái</span>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Danh mục</span>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Tất cả danh mục</option>
            {(Object.keys(CATEGORY_LABELS) as TicketCategory[]).map((k) => (
              <option key={k} value={k}>
                {CATEGORY_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {notice ? <div className="notice notice-success" style={{ marginBottom: 14 }}>{notice}</div> : null}
      {error ? <div className="notice notice-danger" style={{ marginBottom: 14 }}>{error}</div> : null}

      {loading && !data ? (
        <Loading label="Đang tải yêu cầu hỗ trợ" />
      ) : !data || data.items.length === 0 ? (
        <Empty
          title="Chưa có yêu cầu hỗ trợ nào"
          description="Khi học viên gửi báo lỗi hoặc câu hỏi từ thanh công cụ, yêu cầu sẽ xuất hiện tại đây."
        />
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {data.items.map((t) => (
            <article
              key={t.id}
              className="ui-card"
              style={{ padding: 18, display: 'grid', gap: 12 }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong style={{ fontSize: 16 }}>{t.subject}</strong>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
                    <b>{t.userFullName}</b>
                    {t.userEmail ? ` (${t.userEmail})` : ''} ·{' '}
                    {CATEGORY_LABELS[t.category] || t.category} ·{' '}
                    {new Date(t.createdAt).toLocaleString('vi-VN')}
                    {t.pageUrl ? (
                      <>
                        {' '}
                        · Trang: <code>{t.pageUrl}</code>
                      </>
                    ) : null}
                  </div>
                </div>
                <span className={`status status-${t.status.toLowerCase()}`}>
                  {STATUS_OPTIONS.find((o) => o.value === t.status)?.label || t.status}
                </span>
              </div>

              <p
                style={{
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--surface-2)',
                  fontSize: 13.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {t.message}
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) 190px auto',
                  gap: 10,
                  alignItems: 'end',
                }}
              >
                <label className="field">
                  <span>Phản hồi của Admin (sẽ thông báo trực tiếp cho học viên)</span>
                  <textarea
                    rows={2}
                    value={draftReplies[t.id] ?? ''}
                    onChange={(e) =>
                      setDraftReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    placeholder="Nhập hướng dẫn xử lý hoặc phản hồi..."
                  />
                </label>
                <label className="field">
                  <span>Trạng thái</span>
                  <select
                    value={draftStatuses[t.id] ?? t.status}
                    onChange={(e) =>
                      setDraftStatuses((prev) => ({
                        ...prev,
                        [t.id]: e.target.value as TicketStatus,
                      }))
                    }
                  >
                    {STATUS_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="button"
                  disabled={savingId === t.id}
                  onClick={() => void handleSave(t)}
                >
                  <PaperPlaneTilt size={16} weight="bold" />
                  {savingId === t.id ? 'Đang lưu…' : 'Gửi phản hồi'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {data ? (
        <PaginationNav
          page={data.pagination.page}
          totalPages={data.pagination.totalPages}
          total={data.pagination.total}
          onChange={setPage}
        />
      ) : null}
    </section>
  );
}
