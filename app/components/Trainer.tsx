"use client";

import { useEffect, useRef, useState } from "react";
import { update } from "../lib/store";
import {
  checkAnswer,
  correctStreak,
  makeQuestion,
  type CheckResult,
  type Question,
  type Settings,
  type WordPair,
  type WordStat,
} from "../lib/words";

type Session = { correct: number; wrong: number; streak: number; best: number };

/**
 * Обновляет статистику слова. streak — серия верных ответов подряд:
 * верный ответ продолжает её, ошибка сбрасывает; при «Я ответил верно»
 * восстанавливаем серию, какой она была до ошибки.
 */
function recordStat(key: string, delta: Partial<WordStat>, restoreStreak?: number) {
  update((s) => {
    const prev = s.stats[key] ?? { correct: 0, wrong: 0 };
    const streak =
      restoreStreak !== undefined
        ? restoreStreak + 1
        : (delta.wrong ?? 0) > 0
          ? 0
          : correctStreak(prev) + (delta.correct ?? 0);
    return {
      ...s,
      stats: {
        ...s.stats,
        [key]: {
          correct: Math.max(0, prev.correct + (delta.correct ?? 0)),
          wrong: Math.max(0, prev.wrong + (delta.wrong ?? 0)),
          streak,
        },
      },
    };
  });
}

export function Trainer({
  pool,
  settings,
  stats,
}: {
  pool: WordPair[];
  settings: Settings;
  stats: Record<string, WordStat>;
}) {
  const recent = useRef<string[]>([]);
  const statsRef = useRef(stats);
  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  const [q, setQ] = useState<Question>(() => makeQuestion(pool, settings, stats, []));
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<CheckResult | "skipped" | null>(null);
  const [overridden, setOverridden] = useState(false);
  // серия по слову до ответа — чтобы вернуть её, если ошибку отменили
  const streakBefore = useRef(0);
  const [session, setSession] = useState<Session>({ correct: 0, wrong: 0, streak: 0, best: 0 });

  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const answered = result !== null;
  const isRight = result === "correct" || result === "typo" || overridden;

  function next() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    recent.current = [...recent.current, q.key].slice(-10);
    const nq = makeQuestion(pool, settings, statsRef.current, recent.current);
    setQ(nq);
    setPicked(null);
    setTyped("");
    setResult(null);
    setOverridden(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function finish(res: CheckResult | "skipped") {
    setResult(res);
    streakBefore.current = correctStreak(statsRef.current[q.key]);
    const ok = res === "correct" || res === "typo";
    recordStat(q.key, ok ? { correct: 1 } : { wrong: 1 });
    setSession((s) => {
      const streak = ok ? s.streak + 1 : 0;
      return {
        correct: s.correct + (ok ? 1 : 0),
        wrong: s.wrong + (ok ? 0 : 1),
        streak,
        best: Math.max(s.best, streak),
      };
    });
    if (ok && settings.answerMode === "choice") {
      timer.current = setTimeout(next, 700);
    }
  }

  function choose(option: string) {
    if (answered) return;
    setPicked(option);
    finish(option === q.answer ? "correct" : "wrong");
  }

  function submitTyped() {
    if (answered) return next();
    if (!typed.trim()) return;
    finish(checkAnswer(typed, q.answer));
  }

  function skip() {
    if (answered) return;
    finish("skipped");
  }

  function overrideAsCorrect() {
    if (overridden || isRight) return;
    setOverridden(true);
    recordStat(q.key, { correct: 1, wrong: -1 }, streakBefore.current);
    setSession((s) => {
      const streak = s.streak + 1;
      return {
        correct: s.correct + 1,
        wrong: s.wrong - 1,
        streak,
        best: Math.max(s.best, streak),
      };
    });
  }

  // горячие клавиши для режима выбора
  const handlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    handlerRef.current = (e: KeyboardEvent) => {
      if (settings.answerMode !== "choice") return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (!answered && /^[1-9]$/.test(e.key)) {
        const opt = q.options[Number(e.key) - 1];
        if (opt) choose(opt);
      } else if (answered && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        next();
      }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => handlerRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const total = session.correct + session.wrong;
  const accuracy = total ? Math.round((session.correct / total) * 100) : 0;
  const wordStat = stats[q.key];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-4 gap-2 text-center text-sm">
        <Stat label="Верно" value={session.correct} className="text-emerald-600 dark:text-emerald-400" />
        <Stat label="Ошибок" value={session.wrong} className="text-rose-600 dark:text-rose-400" />
        <Stat label="Точность" value={`${accuracy}%`} />
        <Stat label="Серия" value={`${session.streak} / ${session.best}`} />
      </div>

      <div className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-zinc-900 sm:p-8">
        <div className="mb-2 flex items-center justify-between text-xs uppercase tracking-wide text-zinc-500">
          <span>{q.dir === "en-ru" ? "🇬🇧 → 🇷🇺 Переведи на русский" : "🇷🇺 → 🇬🇧 Translate to English"}</span>
          {wordStat && (
            <span title="Статистика по слову за всё время">
              ✓ {wordStat.correct} · ✗ {wordStat.wrong}
              {correctStreak(wordStat) > 1 && ` · ${correctStreak(wordStat)} подряд`}
            </span>
          )}
        </div>
        <h2 className="mb-6 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{q.prompt}</h2>

        {settings.answerMode === "choice" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {q.options.map((opt, i) => {
              const isAnswer = opt === q.answer;
              const isPicked = opt === picked;
              let style =
                "border-black/10 hover:border-black/30 hover:bg-black/[.03] dark:border-white/15 dark:hover:border-white/40 dark:hover:bg-white/[.04]";
              if (answered && isAnswer)
                style = "border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100";
              else if (answered && isPicked)
                style = "border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100";
              else if (answered) style = "border-black/10 opacity-50 dark:border-white/10";
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={answered}
                  onClick={() => choose(opt)}
                  className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${style}`}
                >
                  <kbd className="mt-0.5 rounded border border-current/20 px-1.5 font-mono text-xs opacity-60">{i + 1}</kbd>
                  <span>{opt}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitTyped();
            }}
            className="flex flex-col gap-3"
          >
            <input
              ref={inputRef}
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              readOnly={answered}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={q.dir === "en-ru" ? "Введите перевод…" : "Type the translation…"}
              className={`w-full rounded-xl border bg-transparent px-4 py-3 text-lg outline-none transition-colors focus:border-blue-500 ${
                !answered
                  ? "border-black/15 dark:border-white/20"
                  : isRight
                    ? "border-emerald-500"
                    : "border-rose-500"
              }`}
            />
          </form>
        )}

        {answered && (
          <div
            className={`mt-4 rounded-xl px-4 py-3 text-sm ${
              isRight
                ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100"
                : "bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100"
            }`}
          >
            <p className="font-medium">
              {overridden
                ? "Засчитано ✓"
                : result === "correct"
                  ? "Верно! ✓"
                  : result === "typo"
                    ? "Почти — засчитано, но есть опечатка"
                    : result === "skipped"
                      ? "Правильный ответ:"
                      : "Неверно ✗"}
            </p>
            <p className="mt-1">
              <span className="font-semibold">{q.word.en}</span> — {q.word.ru}
            </p>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {!answered && settings.answerMode === "typing" && (
            <button type="button" onClick={submitTyped} className={btnPrimary}>
              Проверить
            </button>
          )}
          {!answered && (
            <button type="button" onClick={skip} className={btnGhost}>
              Не знаю
            </button>
          )}
          {answered && (
            <button type="button" onClick={next} className={btnPrimary} autoFocus={settings.answerMode === "choice"}>
              Дальше →
            </button>
          )}
          {answered && settings.answerMode === "typing" && !isRight && result === "wrong" && (
            <button type="button" onClick={overrideAsCorrect} className={btnGhost}>
              Я ответил верно
            </button>
          )}
          <span className="ml-auto text-xs text-zinc-500">
            {settings.answerMode === "choice" ? "1–4 — выбор, Enter — дальше" : "Enter — проверить / дальше"}
          </span>
        </div>
      </div>
    </div>
  );
}

const btnPrimary =
  "rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background transition-opacity hover:opacity-85";
const btnGhost =
  "rounded-full border border-black/15 px-5 py-2 text-sm font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]";

function Stat({ label, value, className = "" }: { label: string; value: string | number; className?: string }) {
  return (
    <div className="rounded-xl border border-black/10 bg-white px-2 py-2 dark:border-white/10 dark:bg-zinc-900">
      <div className={`text-lg font-semibold tabular-nums ${className}`}>{value}</div>
      <div className="text-xs text-zinc-500">{label}</div>
    </div>
  );
}
