'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, CheckCircle, Flag, ListChecks, PaperPlaneTilt, Target, Trophy } from '@phosphor-icons/react';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeBlock, FormattedText } from '@/components/code-block';
import { QuizImage } from '@/components/quiz-image';
import { QuizReview } from '@/components/quiz-review';
import { TopicClock } from '@/components/topic-clock';
import { Empty, ErrorState, Loading, Status, ConfirmDialog } from '@/components/ui';
import { ApiError, request } from '@/lib/api';
import { topicOpen } from '@/lib/format';
import type { Pagination, Quiz, QuizSession, SessionResult, Topic } from '@/lib/types';

/** Session TTL only for cleanup — not an exam timer. Topic startsAt/endsAt still gate access. */
const SESSION_TTL_MINUTES = 365 * 24 * 60;

async function loadTopicQuizzes(topicId: string, sessionId?: string): Promise<Quiz[]> {
  const suffix = sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : '';
  const first = await request.get<Pagination<Quiz>>(`/topic/${topicId}/quizzes?page=1&limit=100${suffix}`);
  const pages = await Promise.all(Array.from({ length: first.pagination.totalPages - 1 }, (_, index) =>
    request.get<Pagination<Quiz>>(`/topic/${topicId}/quizzes?page=${index + 2}&limit=100${suffix}`)));
  return [first, ...pages].flatMap((page) => page.items);
}

function weightLabel(value: number) { return Number(value.toFixed(2)).toLocaleString('vi-VN', { maximumFractionDigits: 2 }); }

function optionsOf(quiz: Quiz): Array<[string, string, string, boolean]> {
  if (Array.isArray(quiz.options)) return quiz.options.map((option) => [option.id ?? option.label, option.label, option.content, Boolean(option.isCode)]);
  const isCode = Boolean(quiz.options.is_code);
  return Object.entries(quiz.options.data || {}).map(([label, content]) => [label, label, content, isCode]);
}

function TopicQuizPage() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const courseId = searchParams.get('courseId');
  const leaderboardHref = `/topics/${id}/leaderboard${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ''}`;
  const [topic, setTopic] = useState<Topic | null>(null);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [session, setSession] = useState<QuizSession | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState(0);
  const [result, setResult] = useState<SessionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [error, setError] = useState('');
  const [savingCount, setSavingCount] = useState(0);
  const [failedSave, setFailedSave] = useState<{ quizId: string } | null>(null);
  const latestChoice = useRef<Record<string, string>>({});
  const inFlight = useRef(new Set<string>());
  const [sessionLost, setSessionLost] = useState(false);
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});

  const startFresh = useCallback(async () => {
    const active = await request.post<QuizSession>(`/topic/${id}/session/start`, {
      expiresInMinutes: SESSION_TTL_MINUTES,
    });
    const quizData = await loadTopicQuizzes(id, active.id);
    setSession(active);
    setQuizzes(quizData);
    setAnswers(active.answers || {});
    setCurrent(0);
    setResult(null);
    setError('');
    setSessionLost(false);
    setFailedSave(null);
  }, [id]);

  const restartFresh = async () => {
    if (!session) return;
    setConfirmRestart(false);
    setSaving(true); setError('');
    try {
      await request.post(`/attempt/session/${session.id}/abandon`);
      await startFresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể làm lại');
    } finally {
      setSaving(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [topicData, quizData] = await Promise.all([
        request.get<Topic>(`/topic/${id}`),
        loadTopicQuizzes(id),
      ]);
      setTopic(topicData); setQuizzes(quizData);
      if (!topicOpen(topicData.availability)) return;
      // Resume only — do not auto-start (avoids ghost IN_PROGRESS rows in history).
      const active = await request.get<QuizSession | null>(`/topic/${id}/session/resume`);
      if (active && active.status === 'IN_PROGRESS') {
        const sessionQuizData = await loadTopicQuizzes(id, active.id);
        setSession(active);
        setQuizzes(sessionQuizData);
        const restored = active.answers || {};
        setAnswers(restored);
        const resumeIndex = active.currentQuizId
          ? sessionQuizData.findIndex((item) => item.id === active.currentQuizId)
          : -1;
        setCurrent(resumeIndex >= 0 ? resumeIndex : 0);
      } else {
        setSession(null);
        setAnswers({});
        setCurrent(0);
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thể tải bài quiz'); }
    finally { setLoading(false); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const begin = async () => {
    setSaving(true); setError('');
    try { await startFresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thể bắt đầu bài quiz'); }
    finally { setSaving(false); }
  };

  const quiz = quizzes[current];
  const answeredCount = useMemo(() => Object.keys(answers).length, [answers]);
  const unansweredCount = Math.max(0, quizzes.length - answeredCount);
  const flaggedCount = quizzes.filter((item) => flagged[item.id]).length;
  const sessionId = session?.id;
  const flagKey = sessionId ? `bcn-quiz-flags:${sessionId}` : '';
  useEffect(() => {
    if (!flagKey) return;
    try { setFlagged(JSON.parse(sessionStorage.getItem(flagKey) || '{}')); } catch { setFlagged({}); }
  }, [flagKey]);
  const toggleFlag = () => {
    if (!quiz) return;
    const next = { ...flagged, [quiz.id]: !flagged[quiz.id] };
    if (!next[quiz.id]) delete next[quiz.id];
    setFlagged(next);
    try { sessionStorage.setItem(flagKey, JSON.stringify(next)); } catch { /* đánh dấu chỉ là tiện ích, bỏ qua nếu không lưu được */ }
  };

  // Mỗi câu chỉ có một request lưu bay cùng lúc và đáp án mới nhất luôn thắng, để đáp án cũ không ghi đè đáp án mới trên server.
  useEffect(() => { latestChoice.current = {}; inFlight.current = new Set(); }, [sessionId]);
  const save = useCallback(async (quizId: string) => {
    // Gắn vòng lưu với phiên đã khởi tạo nó: nếu người học làm lại giữa chừng, kết quả của phiên cũ bị bỏ qua.
    const choices = latestChoice.current;
    const flight = inFlight.current;
    if (!sessionId || flight.has(quizId)) return;
    flight.add(quizId);
    setSavingCount((count) => count + 1);
    try {
      let sent: string | undefined;
      while (choices[quizId] !== sent && latestChoice.current === choices) {
        sent = choices[quizId];
        try {
          await request.post(`/attempt/session/${sessionId}/save`, { currentQuizId: quizId, selectedAnswer: sent });
        } catch (reason) {
          if (latestChoice.current !== choices) return;
          if (reason instanceof ApiError && /not in progress|expired/i.test(reason.message)) setSessionLost(true);
          else setFailedSave({ quizId });
          return;
        }
      }
      if (latestChoice.current === choices) setFailedSave((value) => (value?.quizId === quizId ? null : value));
    } finally {
      flight.delete(quizId);
      setSavingCount((count) => count - 1);
    }
  }, [sessionId]);

  // Mất mạng hoặc server lỗi tạm thời: tự thử lại sau 5 giây hoặc ngay khi mạng quay lại.
  useEffect(() => {
    if (!failedSave || sessionLost) return;
    const retry = () => void save(failedSave.quizId);
    const timer = window.setTimeout(retry, 5000);
    window.addEventListener('online', retry);
    return () => { window.clearTimeout(timer); window.removeEventListener('online', retry); };
  }, [failedSave, sessionLost, save]);

  const choose = useCallback((optionId: string, label: string) => {
    if (!quiz || !session || result || sessionLost) return;
    setAnswers((value) => ({ ...value, [quiz.id]: label }));
    latestChoice.current[quiz.id] = optionId;
    void save(quiz.id);
  }, [quiz, session, result, sessionLost, save]);

  useEffect(() => {
    if (!session || result || confirmSubmit || confirmRestart || !quiz) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'PageDown' && current < quizzes.length - 1) { event.preventDefault(); setCurrent(current + 1); return; }
      if (event.key === 'PageUp' && current > 0) { event.preventDefault(); setCurrent(current - 1); return; }
      const options = optionsOf(quiz);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (options.length === 0) return;
        event.preventDefault();
        const currentAnswer = answers[quiz.id];
        const currentIndex = options.findIndex(([, label]) => label === currentAnswer);
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex = currentIndex === -1
          ? (step === 1 ? 0 : options.length - 1)
          : (currentIndex + step + options.length) % options.length;
        choose(options[nextIndex][0], options[nextIndex][1]);
        return;
      }
      if (event.key === 'ArrowLeft' && current > 0) {
        if (!target.closest('.answer-list')) {
          event.preventDefault();
          setCurrent((c) => c - 1);
          return;
        }
      }
      if (event.key === 'ArrowRight' && current < quizzes.length - 1) {
        if (!target.closest('.answer-list')) {
          event.preventDefault();
          setCurrent((c) => c + 1);
          return;
        }
      }
      const index = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : options.findIndex(([, label]) => label.toLowerCase() === event.key.toLowerCase());
      if (event.key.length === 1 && index >= 0 && index < options.length) { event.preventDefault(); choose(options[index][0], options[index][1]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session, result, confirmSubmit, confirmRestart, quiz, quizzes.length, current, choose, answers]);

  useEffect(() => {
    document.querySelector('.question-map button.current')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [current, session]);

  // Đang làm bài: ẩn sidebar/topbar của app để lấy bố cục toàn màn hình kiểu Figma.
  useEffect(() => {
    const playing = Boolean(session && !result);
    document.body.classList.toggle('quiz-playing', playing);
    return () => { document.body.classList.remove('quiz-playing'); };
  }, [session, result]);

  const saveLabel = failedSave ? 'Chưa lưu được đáp án' : savingCount > 0 ? 'Đang lưu…' : answeredCount > 0 ? 'Đã lưu' : '';
  const submitting = useRef(false);
  const submit = async () => {
    if (!session || submitting.current) return;
    if (savingCount > 0) {
      setError('Đang lưu đáp án vừa chọn, vui lòng đợi 1 giây rồi bấm Nộp bài.');
      return;
    }
    submitting.current = true;
    setConfirmSubmit(false);
    setSaving(true); setError('');
    try { setResult(await request.post<SessionResult>(`/attempt/session/${session.id}/submit`)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thể nộp bài'); }
    finally { setSaving(false); submitting.current = false; }
  };

  if (loading) return <Loading label="Đang chuẩn bị bài quiz" />;
  if (error && !session && !topic) return <ErrorState message={error} retry={() => void load()} />;
  if (topic && !topicOpen(topic.availability)) {
    return (
      <>
        <header className="page-heading"><div><h1>Chưa đến lúc làm bài</h1><p>Chủ đề này {topic.availability === 'SCHEDULED' ? 'chưa mở' : 'đã đóng'}.</p></div><Status value={topic.availability || 'CLOSED'} /></header>
        <Empty title={topic.availability === 'SCHEDULED' ? 'Bài thi chưa mở' : 'Bài thi đã đóng'} description={topic.startsAt || topic.endsAt ? `Lịch: ${topic.startsAt ? new Date(topic.startsAt).toLocaleString('vi-VN') : 'không giới hạn'} đến ${topic.endsAt ? new Date(topic.endsAt).toLocaleString('vi-VN') : 'không giới hạn'}.` : 'Quay lại khóa học để xem các chủ đề khác.'} />
        <Link className="button secondary" href={leaderboardHref}>Xem bảng xếp hạng</Link>
      </>
    );
  }
  if (!topic || !quizzes.length) return <><Empty title="Topic chưa có câu hỏi" description="Quay lại sau khi nội dung được cập nhật." /><Link className="button secondary" href={leaderboardHref}>Xem bảng xếp hạng</Link></>;
  if (result) return (
    <div className="topic-review-wrapper">
      <section className="topic-result" aria-labelledby="topic-result-title">
        <div className="topic-result-head">
          <CheckCircle size={44} weight="duotone" aria-hidden="true" />
          <div><h1 id="topic-result-title">{topic.name}</h1></div>
        </div>
        <p className="topic-result-score"><strong>{result.leaderboard.attemptScore}</strong><span>/ {result.leaderboard.maxScore} điểm</span></p>
        <ul className="topic-result-chips">
          <li>Đúng {result.correctCount}/{result.attemptedQuizCount} câu</li>
          <li>Sai {result.attemptedQuizCount - result.correctCount} câu</li>
          <li>Chính xác {Math.round(result.score * 100)}%</li>
          <li>{result.leaderboard.isOfficial ? 'Xếp hạng ngày' : 'Hạng chính thức của bạn'} #{result.leaderboard.rank ?? '—'}</li>
        </ul>
        <p className={`topic-result-note${result.leaderboard.isOfficial ? ' is-official' : ''}`}>{result.leaderboard.isOfficial ? 'Đây là lần làm đầu tiên của bộ câu hỏi này nên được tính vào bảng xếp hạng.' : `Lượt ôn tập: không tính vào bảng xếp hạng. Điểm chính thức của bạn là ${result.leaderboard.score}/${result.leaderboard.maxScore} (lần làm đầu tiên, ngày ${result.leaderboard.businessDate.split('-').reverse().join('/')}).`}</p>
      </section>
      <QuizReview
        items={result.quizResults}
        actions={(
          <>
            {courseId ? <Link className="button" href={`/courses/${courseId}`}>Về khóa học</Link> : <Link className="button" href="/courses">Xem khóa học</Link>}
            <Link className="button secondary" href="/history">Lịch sử làm bài</Link>
            <button type="button" className="button secondary" disabled={saving} onClick={() => void startFresh()}>Làm lại</button>
            <Link className="button secondary" href={leaderboardHref} target="_blank" rel="noopener noreferrer">Xem bảng xếp hạng</Link>
          </>
        )}
      />
    </div>
  );
  if (!session) {
    const totalQuestions = topic.leaderboard?.totalQuestions ?? quizzes.length;
    const weight = topic.leaderboard?.questionWeight ?? 0;
    const approx = weight && !Number.isInteger(weight) ? '≈ ' : '= ';
    return (
      <div className="topic-intro">
        <section className="topic-hero">
          <h1>{topic.name}</h1>
          <p className="topic-lead">Làm trọn bộ câu hỏi trong một lượt. Chỉ lần nộp đầu tiên của bộ câu hỏi được tính vào bảng xếp hạng.</p>
          {topic.endsAt ? <TopicClock endsAt={topic.endsAt} /> : null}
        </section>
        <dl className="topic-stats">
          <div><dt><ListChecks aria-hidden="true" /> Số câu hỏi</dt><dd>{totalQuestions}</dd></div>
          <div><dt><Trophy aria-hidden="true" /> Điểm tối đa</dt><dd>{topic.leaderboard?.maxScore ?? '—'}</dd></div>
          <div><dt><Target aria-hidden="true" /> Mỗi câu đúng</dt><dd>{weight ? <>{approx}{weightLabel(weight)} <small>điểm</small></> : '—'}</dd></div>
        </dl>
        <div className="topic-grid">
          <article className="topic-card">
            <h2>Cách tính điểm</h2>
            <ul className="topic-rules">
              <li>{weight ? <>Mỗi câu có trọng số bằng nhau. Mỗi câu đúng {approx}{weightLabel(weight)} điểm; sai = 0.</> : 'Mỗi câu có trọng số bằng nhau; câu sai không có điểm.'}</li>
              <li>Điểm cuối cùng dựa trên tổng số câu đúng và làm tròn về số nguyên.</li>
              <li>Chỉ lần nộp đầu tiên của bộ câu hỏi được tính vào bảng xếp hạng; các lần sau là ôn tập, không cộng điểm.</li>
              <li>Tiến độ được lưu, bạn có thể thoát giữa chừng rồi làm tiếp.</li>
            </ul>
          </article>
          <aside className="topic-card topic-start">
            <h2>Sẵn sàng chưa?</h2>
            <p>Bắt đầu khi sẵn sàng. Bài làm dở vẫn được giữ nếu bạn quay lại.</p>
            {error ? <p className="form-error">{error}</p> : null}
            <button type="button" className="button" disabled={saving} onClick={() => void begin()}>
              Bắt đầu làm bài <ArrowRight />
            </button>
            <div className="topic-links">
              {courseId ? <Link className="button secondary" href={`/courses/${courseId}`}>Về khóa học</Link> : null}
              <Link className="button secondary" href={leaderboardHref}>Xem bảng xếp hạng</Link>
            </div>
          </aside>
        </div>
      </div>
    );
  }

  const content = quiz.content || { text: quiz.question || '' };
  return (
    <>
      {/* Topbar riêng của bài làm kiểu Figma: quay lại | tên chủ đề | thao tác */}
      <div className="quiz-topbar">
        <Link className="button secondary" href={courseId ? `/courses/${courseId}` : '/courses'}><ArrowLeft /> Quay lại</Link>
        <h1>{topic.name}</h1>
        <div className="list-actions"><Link className="button secondary" href={leaderboardHref} target="_blank" rel="noopener noreferrer">Xem bảng xếp hạng</Link><button type="button" className="button secondary" disabled={saving} onClick={() => setConfirmRestart(true)}>Bỏ bài dở & làm lại</button></div>
      </div>
      <div className="quiz-progress" aria-label={`Tiến độ làm bài: ${answeredCount} trên ${quizzes.length} câu`}>
        <span>Câu {current + 1} / {quizzes.length}</span>
        <div className="quiz-progress-bar"><span style={{ width: `${quizzes.length ? Math.round((answeredCount / quizzes.length) * 100) : 0}%` }} /></div>
        <span>{quizzes.length ? Math.round((answeredCount / quizzes.length) * 100) : 0}% hoàn thành</span>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      {failedSave ? (
        <div className="notice notice-danger" role="alert">
          <strong>Chưa lưu được đáp án câu {quizzes.findIndex((item) => item.id === failedSave.quizId) + 1}.</strong>
          <p>Kiểm tra kết nối mạng. Hệ thống tự thử lại sau vài giây; bạn cũng có thể thử ngay. Đừng đóng trang cho tới khi báo &quot;Đã lưu&quot;.</p>
          <button type="button" className="button secondary" onClick={() => void save(failedSave.quizId)}>Thử lại ngay</button>
        </div>
      ) : null}
      {sessionLost ? (
        <div className="notice notice-danger" role="alert">
          <strong>Phiên làm bài này không còn hiệu lực.</strong>
          <p>Không thể lưu thêm đáp án vào phiên này. Bạn có thể bắt đầu một phiên mới.</p>
          <button type="button" className="button secondary" disabled={saving} onClick={() => { setSaving(true); void startFresh().catch((reason) => setError(reason instanceof Error ? reason.message : 'Không thể bắt đầu phiên mới')).finally(() => setSaving(false)); }}>Bắt đầu phiên mới</button>
        </div>
      ) : null}
      <div className="quiz-layout">
        <section className="panel quiz-question">
          <div className="quiz-question-head">
            <span className="quiz-points"><Target aria-hidden="true" /> ≈ {weightLabel(topic.leaderboard?.questionWeight ?? 0)} điểm/câu</span>
            {topic.endsAt ? <TopicClock endsAt={topic.endsAt} /> : null}
            <p className={`save-status ${failedSave ? 'is-error' : savingCount > 0 ? 'is-saving' : ''}`} role="status" aria-live="polite">{saveLabel}</p>
          </div>
          <h2 id="question-text"><FormattedText text={content.text} /></h2>
          {content.code ? <CodeBlock code={content.code} /> : null}
          {content.image ? <QuizImage src={content.image} alt="Minh họa cho câu hỏi" /> : null}
          <div className="answer-list" role="radiogroup" aria-labelledby="question-text">{optionsOf(quiz).map(([optionId, label, text, isCode], index, options) => {
            const selected = answers[quiz.id] === label;
            const tabbable = selected || (!answers[quiz.id] && index === 0);
            const onArrow = (event: React.KeyboardEvent<HTMLButtonElement>) => {
              const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[event.key];
              if (!step || saving || sessionLost) return;
              event.preventDefault();
              event.stopPropagation();
              const next = (index + step + options.length) % options.length;
              choose(options[next][0], options[next][1]);
              (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            };
            return (
              <button
                key={optionId}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={tabbable ? 0 : -1}
                className={`answer ${selected ? 'selected' : ''}`}
                disabled={saving || sessionLost}
                onKeyDown={onArrow}
                onClick={() => choose(optionId, label)}
              >
                <span>{label}</span>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  {isCode ? <code className="quiz-inline-code">{text}</code> : <FormattedText text={text} />}
                </span>
                {selected ? <Check weight="bold" aria-hidden="true" /> : <span />}
              </button>
            );
          })}</div>
          <p className="answer-hint">Chọn một đáp án. Phím tắt: bấm A–D hoặc 1–4 để chọn, phím mũi tên ↑/↓ để đổi đáp án, ←/→ hoặc PageUp/PageDown để chuyển câu.</p>
          <button type="button" className={`button secondary quiz-flag ${flagged[quiz.id] ? 'is-flagged' : ''}`} aria-pressed={Boolean(flagged[quiz.id])} onClick={toggleFlag}><Flag weight={flagged[quiz.id] ? 'fill' : 'regular'} /> {flagged[quiz.id] ? 'Bỏ đánh dấu xem lại' : 'Đánh dấu xem lại'}</button>
          <div className="list-actions" style={{ justifyContent: 'space-between', marginTop: 24 }}>
            <button className="button secondary" disabled={current === 0} onClick={() => setCurrent((value) => value - 1)}><ArrowLeft /> Câu trước</button>
            {current < quizzes.length - 1 ? <button className="button" onClick={() => setCurrent((value) => value + 1)}>Câu tiếp <ArrowRight /></button> : <button className="button" disabled={saving || savingCount > 0} onClick={() => setConfirmSubmit(true)}><PaperPlaneTilt /> Nộp bài</button>}
          </div>
          {current < quizzes.length - 1 ? <button type="button" className="button secondary quiz-submit-inline" disabled={saving || savingCount > 0} onClick={() => setConfirmSubmit(true)}><PaperPlaneTilt /> Nộp bài</button> : null}
        </section>
        <aside className="panel quiz-nav">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Danh sách câu</h3>
            <span className="status status-completed" style={{ fontSize: 12, padding: '3px 8px' }}>
              {answeredCount}/{quizzes.length} đã làm
            </span>
          </div>
          {flaggedCount > 0 ? (
            <p className="review-score" style={{ color: 'var(--warning)', margin: '0 0 10px', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Flag weight="fill" size={14} /> {flaggedCount} câu đánh dấu xem lại
            </p>
          ) : null}
          <div className="question-map">{quizzes.map((item, index) => {
            const done = Boolean(answers[item.id]);
            const flag = Boolean(flagged[item.id]);
            return (
              <button
                key={item.id}
                type="button"
                className={`${index === current ? 'current' : ''} ${done ? 'answered' : ''} ${flag ? 'flagged' : ''}`}
                aria-current={index === current ? 'step' : undefined}
                aria-label={`Câu ${index + 1}: ${done ? 'đã làm' : 'chưa làm'}${flag ? ', đánh dấu xem lại' : ''}${index === current ? ', đang xem' : ''}`}
                onClick={() => setCurrent(index)}
              >
                {index + 1}
              </button>
            );
          })}</div>
          <p className="map-legend">
            <Check size={12} weight="bold" style={{ verticalAlign: '-1px' }} /> đã làm · <Flag size={12} weight="fill" style={{ verticalAlign: '-1px' }} /> đánh dấu xem lại · khung đậm: câu đang xem
          </p>
          <button className="button quiz-nav-submit" disabled={saving} onClick={() => setConfirmSubmit(true)}>
            <PaperPlaneTilt /> Nộp bài
          </button>
        </aside>
      </div>
      <ConfirmDialog
        open={confirmSubmit}
        title="Nộp bài?"
        message={`${unansweredCount ? `Còn ${unansweredCount} câu chưa làm` : 'Bạn đã trả lời tất cả các câu'}${flaggedCount ? `, ${flaggedCount} câu đang đánh dấu xem lại` : ''}. Sau khi nộp bạn sẽ xem kết quả và không sửa được đáp án lần này. Câu bỏ trống được tính sai.`}
        confirmLabel="Nộp bài"
        cancelLabel="Quay lại làm tiếp"
        cancelPrimary
        busy={saving}
        onCancel={() => setConfirmSubmit(false)}
        onConfirm={() => void submit()}
      />
      <ConfirmDialog
        open={confirmRestart}
        title="Bỏ bài dở và làm lại?"
        message="Tiến độ hiện tại sẽ bị hủy. Bạn bắt đầu phiên mới từ đầu."
        confirmLabel="Làm lại từ đầu"
        danger
        busy={saving}
        onCancel={() => setConfirmRestart(false)}
        onConfirm={() => void restartFresh()}
      />
    </>
  );
}

export default function TopicQuizPageSuspense() {
  return (
    <Suspense fallback={<Loading label="Đang chuẩn bị bài quiz" />}>
      <TopicQuizPage />
    </Suspense>
  );
}
