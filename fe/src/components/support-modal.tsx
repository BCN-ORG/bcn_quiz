'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  CheckCircle,
  Clock,
  Headset,
  Image as ImageIcon,
  PaperPlaneTilt,
  Trash,
  X,
} from '@phosphor-icons/react';
import { request, uploadImageFile } from '@/lib/api';
import { QuizImage } from '@/components/quiz-image';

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
  imageUrl?: string | null;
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
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  const handleSelectImage = (file: File | null) => {
    if (!file) {
      setImageFile(null);
      return;
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Chỉ hỗ trợ ảnh định dạng PNG, JPEG hoặc WebP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Ảnh minh chứng vượt quá giới hạn 5MB.');
      return;
    }
    setError(null);
    setImageFile(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const pasted = item.getAsFile();
        if (pasted) {
          handleSelectImage(pasted);
          break;
        }
      }
    }
  };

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
      let imageUrl: string | undefined;
      if (imageFile) {
        const uploaded = await uploadImageFile('/support/upload/signature', imageFile);
        imageUrl = uploaded.secureUrl;
      }
      await request.post('/support/tickets', {
        category,
        subject: subject.trim(),
        message: message.trim(),
        pageUrl: pathname || undefined,
        imageUrl,
      });
      setSubject('');
      setMessage('');
      setImageFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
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
          <form className="form" onSubmit={(e) => void handleSubmit(e)} onPaste={handlePaste}>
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

            <div className="field">
              <span>Ảnh minh chứng (tùy chọn · PNG/JPG/WebP ≤ 5MB · hỗ trợ dán Ctrl+V)</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={submitting}
                  onChange={(e) => handleSelectImage(e.target.files?.[0] ?? null)}
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  className="button secondary btn-sm"
                  disabled={submitting}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImageIcon size={16} weight="duotone" />
                  {imageFile ? 'Đổi ảnh khác' : 'Chọn ảnh chụp màn hình'}
                </button>
                {imageFile ? (
                  <button
                    type="button"
                    className="button danger btn-sm"
                    disabled={submitting}
                    onClick={() => {
                      setImageFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                  >
                    <Trash size={14} weight="bold" /> Gỡ ảnh
                  </button>
                ) : null}
              </div>
              {imagePreviewUrl ? (
                <div
                  style={{
                    marginTop: 6,
                    padding: 8,
                    borderRadius: 10,
                    border: '1px solid var(--line)',
                    background: 'var(--surface-2)',
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={imagePreviewUrl}
                    alt="Xem trước ảnh minh chứng"
                    style={{
                      maxHeight: 160,
                      maxWidth: '100%',
                      borderRadius: 8,
                      objectFit: 'contain',
                    }}
                  />
                </div>
              ) : null}
            </div>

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
                    {t.imageUrl ? (
                      <div style={{ maxWidth: 260 }}>
                        <QuizImage src={t.imageUrl} alt="Ảnh minh chứng" />
                      </div>
                    ) : null}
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
