import type { User } from './types';

/** Keep in sync with be/src/auth/quiz-permissions.ts and docs/profiles-manifest.yaml. */
export const QuizPermission = {
  QuestionRead: 'quiz.question.read',
  QuestionCreate: 'quiz.question.create',
  QuestionUpdate: 'quiz.question.update',
  QuestionDelete: 'quiz.question.delete',
  ResultRead: 'quiz.result.read',
} as const;

export function hasQuizPermission(user: User | null | undefined, code: string) {
  return (user?.permissions ?? []).some(
    (permission) => permission.toLowerCase() === code.toLowerCase(),
  );
}

export function canReadQuestions(user: User | null | undefined) {
  return hasQuizPermission(user, QuizPermission.QuestionRead);
}

export function canCreateContent(user: User | null | undefined) {
  return hasQuizPermission(user, QuizPermission.QuestionCreate);
}

export function canUpdateContent(user: User | null | undefined) {
  return hasQuizPermission(user, QuizPermission.QuestionUpdate);
}

export function canDeleteContent(user: User | null | undefined) {
  return hasQuizPermission(user, QuizPermission.QuestionDelete);
}

export function canReadResults(user: User | null | undefined) {
  return hasQuizPermission(user, QuizPermission.ResultRead);
}

export function canManageContent(user: User | null | undefined) {
  return canCreateContent(user) || canUpdateContent(user) || canDeleteContent(user);
}

/** True only for platform ADMIN or QUIZ app 'admin' role. */
export function isAdminUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.role === 'string' && user.role.toUpperCase() === 'ADMIN') {
    return true;
  }
  return (user.roles ?? []).some((r) => r.toLowerCase() === 'admin');
}

/** True for Admin or Mentor / content managers (exempt from F12 / exam copy guard). */
export function isStaffUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isAdminUser(user) || canManageContent(user)) return true;
  return (user.roles ?? []).some((r) => r.toLowerCase() === 'mentor');
}
