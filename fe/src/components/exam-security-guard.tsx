'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ShieldWarning } from '@phosphor-icons/react';
import { useAuth } from './auth-provider';
import { isStaffUser } from '@/lib/permissions';

const EXAM_ROUTE_PREFIXES = ['/topics/', '/boss', '/tower', '/pvp', '/mistakes'];

function isExamRoute(pathname: string): boolean {
  return EXAM_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isEditableOrDialogTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable) {
    return true;
  }
  // Allow selecting/copying inside SupportModal or other dialogs
  return Boolean(el.closest?.('.dialog'));
}

/**
 * Client-side Anti-DevTools (F12) & Anti-AI Copy/Paste guard.
 * Automatically bypassed for Admin & Mentor/Staff accounts.
 * Avoids unreliable outerWidth-innerWidth heuristics that false-positive on browser zoom or sidebars.
 */
export function ExamSecurityGuard() {
  const { user, loading } = useAuth();
  const pathname = usePathname() || '';
  const [tabWarnCount, setTabWarnCount] = useState(0);
  const [showTabWarn, setShowTabWarn] = useState(false);

  const exempt = loading || isStaffUser(user);
  const inExam = isExamRoute(pathname);

  // 1. Block DevTools hotkeys globally for non-staff; block right-click & copy hotkeys on exam routes
  useEffect(() => {
    if (exempt) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      // Block F12, Ctrl/Cmd+Shift+I/J/C, Ctrl/Cmd+U globally for non-staff
      if (
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
        (ctrlOrMeta && key === 'u')
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // On exam routes, also block Ctrl/Cmd+C / X / A outside inputs & dialogs
      if (inExam && ctrlOrMeta && (key === 'c' || key === 'x' || key === 'a')) {
        if (!isEditableOrDialogTarget(e.target)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (!inExam || isEditableOrDialogTarget(e.target)) return;
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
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
      if (isEditableOrDialogTarget(e.target)) return;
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

  return showTabWarn && inExam ? (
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
  ) : null;
}
