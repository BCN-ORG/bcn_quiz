'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  CheckCircle,
  Clock,
  Headset,
  PaperPlaneTilt,
  X,
} from '@phosphor-icons/react';
import { request } from '@/lib/api';

type TicketCategory =
  | 'BUG'
  | 'QUIZ_ERROR'
  | 'COIN_ISSUE'
  | 'GUILD'
  | 'ACCOUNT'
  | 'OTHER';

type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

interface SupportTicketItem {
  id: string;
  category: TicketCategory;
  subject: string;
  message: string;
  pageUrl: string | null;
  status: TicketStatus;
  adminReply: string | null;
  repliedAt: string | null;
  createdAt: string;
}

const CATEGORY_LABELS: Record<TicketCategory, string> = {
  BUG: 'Lỗi hệ thống / giao diện',
  QUIZ_ERROR: 'Sai câu hỏi / mất code / đáp án',
  COIN_ISSUE: 'Vấn đề Coin / Ví / Shop',
  GUILD: 'Bang hội / Boss / PvP',
  ACCOUNT: 'Tài khoản / Phân quyền',
  OTHER: 'Góp ý / Khác',
};

const STATUS_META: Record<TicketStatus, { label: string; cls: string }> = {
  OPEN: { label: 'Chờ tiếp nhận', cls: 'status-pending_review' },
  IN_PROGRESS: { label: 'Đang xử lý', cls: 'status-in_progress' },
  RESOLVED: { label: 'Đã giải quyết', cls: 'status-completed' },
  CLOSED: { label: 'Đã đóng', cls: 'status-closed' },
};

export function SupportModal({
  open,
  initialTab = 'create',
  onClose,
}: {
  open: boolean;
  initialTab?: 'create' | 'history';
  onClose: () => void;
}) {
  const pathname = usePathname();
  const [tab, setTab] = useState<'create' | 'history'>(initialTab);
  const [category, setCategory] = useState<TicketCategory>('BUG');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  const loadMyTickets = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await request.get<{ items: SupportTicketItem[] }>(
        '/support/tickets/me',
      );
      setTickets(res.items || []);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không tải được lịch sử yêu cầu hỗ trợ.',
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError(null);
    setSuccess(null);
    void loadMyTickets();
  }, [open, initialTab, loadMyTickets]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSuccess(null);
    if (subject.trim().length < 3) {
      setError('Tiêu đề cần ít nhất 3 ký tự.');
      return;
    }
    if (message.trim().length < 5) {
      setError('Vui lòng mô tả chi tiết ít nhất 5 ký tự.');
      return;
    }
    setSubmitting(true);
    try {
      await request.post('/support/tickets', {
        category,
        subject: subject.trim(),
        message: message.trim(),
        pageUrl: pathname || undefined,
      });
      setSubject('');
      setMessage('');
      setSuccess('Đã gửi yêu cầu hỗ trợ thành công! Admin sẽ phản hồi sớm nhất.');
      await loadMyTickets();
      setTab('history');
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể gửi yêu cầu hỗ trợ.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={submitting ? undefined : onClose}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Hỗ trợ và Báo lỗi"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(580px, 100%)' }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Headset size={22} weight="duotone" color="var(--accent)" />
            <strong style={{ margin: 0, fontSize: 18 }}>
              Báo lỗi &amp; Hỗ trợ trực tiếp
            </strong>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Đóng"
            onClick={onClose}
            style={{ width: 34, height: 34 }}
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'create'}
            className={tab === 'create' ? 'active' : ''}
            onClick={() => setTab('create')}
          >
            Gửi yêu cầu mới
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={tab === 'history' ? 'active' : ''}
            onClick={() => setTab('history')}
          >
            Yêu cầu của tôi ({tickets.length})
          </button>
        </div>

        {error ? (
          <div className="notice notice-danger" style={{ marginTop: 0, marginBottom: 12 }}>
            {error}
          </div>
        ) : null}
        {success ? (
          <div className="notice notice-success" style={{ marginTop: 0, marginBottom: 12 }}>
            {success}
          </div>
        ) : null}

        {tab === 'create' ? (
          <form className="form" onSubmit={(e) => void handleSubmit(e)}>
            <label className="field">
              <span>Danh mục</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TicketCategory)}
              >
                {(Object.keys(CATEGORY_LABELS) as TicketCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>Tiêu đề ngắn gọn</span>
              <input
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="VD: Câu hỏi #12 bị thiếu đoạn code minh họa"
              />
            </label>

            <label className="field">
              <span>Mô tả chi tiết</span>
              <textarea
                rows={4}
                required
                minLength={5}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Mô tả bước gặp lỗi, tên chủ đề/câu hỏi hoặc điều bạn cần hỗ trợ..."
              />
              <small>
                Trang hiện tại sẽ tự đính kèm: <code>{pathname || '/'}</code>
              </small>
            </label>

            <div className="list-actions" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                className="button secondary"
                onClick={onClose}
                disabled={submitting}
              >
                Hủy
              </button>
              <button type="submit" className="button" disabled={submitting}>
                <PaperPlaneTilt size={16} weight="bold" />
                {submitting ? 'Đang gửi…' : 'Gửi hỗ trợ'}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: 'grid', gap: 10, maxHeight: 380, overflowY: 'auto' }}>
            {loadingList ? (
              <p style={{ color: 'var(--muted)', fontSize: 13.5 }}>Đang tải danh sách…</p>
            ) : tickets.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: 13.5, textAlign: 'center', padding: '20px 0' }}>
                Bạn chưa gửi yêu cầu hỗ trợ nào.
              </p>
            ) : (
              tickets.map((t) => {
                const st = STATUS_META[t.status] ?? STATUS_META.OPEN;
                return (
                  <div
                    key={t.id}
                    style={{
                      padding: 14,
                      borderRadius: 12,
                      border: '1px solid var(--line)',
                      background: 'var(--surface-2)',
                      display: 'grid',
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ margin: 0, fontSize: 14.5 }}>{t.subject}</strong>
                      <span className={`status ${st.cls}`}>{st.label}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      <span>{CATEGORY_LABELS[t.category] || t.category}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Clock size={12} />
                        {new Date(t.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                    <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text)', whiteSpace: 'pre-wrap' }}>
                      {t.message}
                    </p>
                    {t.adminReply ? (
                      <div
                        style={{
                          marginTop: 6,
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'var(--accent-soft)',
                          border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
                          fontSize: 13,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            fontWeight: 700,
                            color: 'var(--accent-strong)',
                            marginBottom: 4,
                          }}
                        >
                          <CheckCircle size={15} weight="fill" />
                          <span>Phản hồi từ Admin</span>
                        </div>
                        <div style={{ color: 'var(--text)', whiteSpace: 'pre-wrap' }}>
                          {t.adminReply}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
