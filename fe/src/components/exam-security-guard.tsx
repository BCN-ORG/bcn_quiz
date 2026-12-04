'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ShieldWarning } from '@phosphor-icons/react';
import { useAuth } from './auth-provider';
import { isAdminUser } from '@/lib/permissions';

const EXAM_ROUTE_PREFIXES = ['/topics/', '/boss', '/tower', '/pvp', '/mistakes'];

function isExamRoute(pathname: string): boolean {
  return EXAM_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Client-side Anti-DevTools (F12) & Anti-AI Copy/Paste guard.
 * Automatically bypassed for Admin accounts (role === 'ADMIN' or roles includes 'admin').
 */
export function ExamSecurityGuard() {
  const { user, loading } = useAuth();
  const pathname = usePathname() || '';
  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  const [tabWarnCount, setTabWarnCount] = useState(0);
  const [showTabWarn, setShowTabWarn] = useState(false);

  const exempt = loading || isAdminUser(user);
  const inExam = isExamRoute(pathname);

  // 1. Global F12 / DevTools hotkeys + contextmenu block for non-Admins
  useEffect(() => {
    if (exempt) {
      setDevtoolsOpen(false);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      // Block F12, Ctrl/Cmd+Shift+I/J/C, Ctrl/Cmd+U
      if (
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
        (ctrlOrMeta && key === 'u')
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // On exam routes, also block Ctrl/Cmd+C / X / A outside text inputs
      if (inExam && ctrlOrMeta && (key === 'c' || key === 'x' || key === 'a')) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);

    // Heuristic detection for docked DevTools (desktop only to avoid mobile keyboard false positives)
    const checkDevtools = () => {
      if (window.innerWidth < 768) {
        setDevtoolsOpen(false);
        return;
      }
      const widthGap = window.outerWidth - window.innerWidth;
      const heightGap = window.outerHeight - window.innerHeight;
      const suspected = widthGap > 180 || heightGap > 180;
      setDevtoolsOpen(suspected);
    };

    checkDevtools();
    const timer = window.setInterval(checkDevtools, 1200);
    window.addEventListener('resize', checkDevtools);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('resize', checkDevtools);
      window.clearInterval(timer);
    };
  }, [exempt, inExam]);

  // 2. Exam-route specific: block copy/cut/drag, disable text select & hide CodeBlock copy button, warn on tab switch
  useEffect(() => {
    if (exempt || !inExam) {
      document.body.classList.remove('exam-anti-ai');
      setShowTabWarn(false);
      return;
    }

    document.body.classList.add('exam-anti-ai');

    const blockClipboard = (e: ClipboardEvent | DragEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
    };

    const onVisibility = () => {
      if (document.hidden) {
        setTabWarnCount((c) => c + 1);
        setShowTabWarn(true);
      }
    };

    document.addEventListener('copy', blockClipboard, true);
    document.addEventListener('cut', blockClipboard, true);
    document.addEventListener('dragstart', blockClipboard, true);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.body.classList.remove('exam-anti-ai');
      document.removeEventListener('copy', blockClipboard, true);
      document.removeEventListener('cut', blockClipboard, true);
      document.removeEventListener('dragstart', blockClipboard, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [exempt, inExam]);

  if (exempt) return null;

  return (
    <>
      {devtoolsOpen ? (
        <div
          className="security-devtools-overlay"
          role="alertdialog"
          aria-modal="true"
          aria-label="Cảnh báo công cụ nhà phát triển"
        >
          <div className="security-devtools-card">
            <ShieldWarning size={48} weight="duotone" color="var(--danger)" />
            <h2>Phát hiện mở công cụ nhà phát triển (F12 / DevTools)</h2>
            <p>
              Để đảm bảo công bằng và chống gian lận trong quá trình học &amp; làm
              bài, vui lòng đóng DevTools để tiếp tục sử dụng hệ thống.
            </p>
          </div>
        </div>
      ) : null}

      {showTabWarn && inExam && !devtoolsOpen ? (
        <div className="security-tab-toast" role="status">
          <ShieldWarning size={20} weight="fill" color="var(--warning)" />
          <span>
            Hệ thống ghi nhận bạn vừa chuyển tab ({tabWarnCount} lần). Vui lòng tự
            làm bài, không dùng AI hoặc công cụ hỗ trợ bên ngoài.
          </span>
          <button
            type="button"
            className="button secondary btn-sm"
            onClick={() => setShowTabWarn(false)}
          >
            Đã hiểu
          </button>
        </div>
      ) : null}
    </>
  );
}
