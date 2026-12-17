export type WordPair = { en: string; ru: string };

export type WordList = {
  id: string;
  name: string;
  words: WordPair[];
  enabled: boolean;
};

export type Direction = "en-ru" | "ru-en" | "mixed";
export type AnswerMode = "choice" | "typing";

export type Settings = {
  direction: Direction;
  answerMode: AnswerMode;
  /** Чаще показывать слова, в которых много ошибок. */
  focusMistakes: boolean;
  /** Чаще показывать длинные конструкции, короткие — реже. */
  focusHard: boolean;
  /** Реже показывать слова, на которые много раз подряд ответили верно. */
  skipKnown: boolean;
};

export type WordStat = {
  correct: number;
  wrong: number;
  /** Верных ответов подряд с последней ошибки (в старых данных может отсутствовать). */
  streak?: number;
};

/** Серия верных ответов; для старой статистики без поля streak — оценка. */
export function correctStreak(stat: WordStat | undefined): number {
  if (!stat) return 0;
  return stat.streak ?? (stat.wrong === 0 ? stat.correct : 0);
}

export type Question = {
  word: WordPair;
  key: string;
  dir: "en-ru" | "ru-en";
  prompt: string;
  answer: string;
  options: string[];
};

const CYRILLIC = /[а-яё]/i;
const SEPARATOR = /\s+[-–—]\s+|\t+|\s+=\s+|\s*:\s+/;

export const wordKey = (w: WordPair) => `${w.en}|${w.ru}`.toLowerCase();

/**
 * Разбирает текст вида «word - перевод» (по одному на строку).
 * Разделители: " - ", " – ", " — ", табуляция, " = ", ": ".
 * Если порядок обратный (русский слева) — пара переворачивается.
 */
export function parseWords(text: string): { words: WordPair[]; skipped: string[] } {
  const words: WordPair[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^﻿/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;

    let left: string | undefined;
    let right: string | undefined;

    const m = SEPARATOR.exec(line);
    if (m) {
      left = line.slice(0, m.index);
      right = line.slice(m.index + m[0].length);
    } else {
      // запасной вариант: режем там, где начинается кириллица
      const idx = line.search(CYRILLIC);
      if (idx > 0) {
        left = line.slice(0, idx).replace(/[\s\-–—=:]+$/, "");
        right = line.slice(idx);
      }
    }

    left = left?.trim().replace(/^\d+[.)]\s*/, "");
    right = right?.trim().replace(/[.;]+$/, "");

    if (!left || !right) {
      skipped.push(line);
      continue;
    }

    if (CYRILLIC.test(left) && !CYRILLIC.test(right)) [left, right] = [right, left];

    const pair = { en: left, ru: right };
    const k = wordKey(pair);
    if (seen.has(k)) continue;
    seen.add(k);
    words.push(pair);
  }

  return { words, skipped };
}

/** Читает файл как UTF-8, а если не вышло — как Windows-1251. */
export async function readTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1251").decode(buf);
  }
}

// ---------- проверка ответа ----------

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\(.*?\)/g, " ")
    .replace(/[’`']/g, "'")
    .replace(/[^\p{L}\p{N}' -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const stripTo = (s: string) => s.replace(/^to /, "");

function variants(answer: string): string[] {
  const parts = answer.split(/[,;/]/).map(normalize).filter(Boolean);
  const all = new Set([normalize(answer), ...parts]);
  for (const v of [...all]) all.add(stripTo(v));
  return [...all];
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export type CheckResult = "correct" | "typo" | "wrong";

export function checkAnswer(input: string, answer: string): CheckResult {
  const given = stripTo(normalize(input));
  if (!given) return "wrong";
  const vs = variants(answer);
  if (vs.includes(given)) return "correct";
  // допускаем одну опечатку на каждые ~6 символов
  for (const v of vs) {
    const allowed = Math.floor(v.length / 6);
    if (allowed > 0 && levenshtein(given, v) <= allowed) return "typo";
  }
  return "wrong";
}

// ---------- генерация вопросов ----------

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Обычный режим: слегка подмешиваем слова с ошибками и новые. */
function baseWeight(stat: WordStat | undefined): number {
  if (!stat) return 3; // новые слова — почаще
  const { correct, wrong } = stat;
  return Math.max(0.4, 1 + wrong * 2 - correct * 0.5);
}

/**
 * Режим «работа над ошибками»: вес растёт с долей ошибок и их количеством,
 * слова, которые всегда отвечались верно, почти не попадаются.
 */
function mistakesWeight(stat: WordStat | undefined): number {
  if (!stat) return 1;
  const { correct, wrong } = stat;
  if (wrong === 0) return 0.2;
  const rate = wrong / (correct + wrong);
  return 1 + 12 * rate + 2 * Math.min(wrong, 5);
}

/** Длина пары: берём более длинную сторону — английскую или русскую. */
function complexity(w: WordPair): number {
  return Math.max(normalize(w.en).length, normalize(w.ru).length);
}

/**
 * Множитель сложности по месту слова в пуле (перцентиль длины), чтобы
 * работать одинаково и на коротких словах, и на длинных фразах:
 * самые короткие — ×0.25, самые длинные — ×3.
 */
function difficultyFactors(list: WordPair[], pool: WordPair[]): number[] {
  const lens = pool.map(complexity).sort((a, b) => a - b);
  const n = lens.length;
  return list.map((w) => {
    const c = complexity(w);
    let below = 0;
    let equal = 0;
    for (const l of lens) {
      if (l < c) below++;
      else if (l === c) equal++;
    }
    const pct = n > 1 ? (below + (equal - 1) / 2) / (n - 1) : 0.5;
    return 0.25 + 2.75 * Math.pow(pct, 1.5);
  });
}

/**
 * Режим «реже выученные»: каждый верный ответ подряд вдвое снижает шанс
 * (5 подряд — в 32 раза реже, нижний предел ×0.02), а ещё ни разу не
 * встречавшиеся слова, наоборот, поднимаются, чтобы до них дошла очередь.
 */
function knownFactor(stat: WordStat | undefined): number {
  if (!stat || stat.correct + stat.wrong === 0) return 2;
  return Math.max(0.02, Math.pow(0.5, correctStreak(stat)));
}

function pickWeighted<T>(list: T[], weights: number[]): T {
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) {
    r -= weights[i];
    if (r <= 0) return list[i];
  }
  return list[list.length - 1];
}

export function makeQuestion(
  pool: WordPair[],
  settings: Settings,
  stats: Record<string, WordStat>,
  recent: string[],
): Question {
  const avoid = new Set(recent.slice(-Math.min(5, pool.length - 1)));
  const candidates = pool.filter((w) => !avoid.has(wordKey(w)));
  const list = candidates.length ? candidates : pool;

  const statWeight = settings.focusMistakes ? mistakesWeight : baseWeight;
  const weights = list.map((w) => statWeight(stats[wordKey(w)]));
  if (settings.skipKnown) {
    for (let i = 0; i < weights.length; i++) weights[i] *= knownFactor(stats[wordKey(list[i])]);
  }
  if (settings.focusHard) {
    const f = difficultyFactors(list, pool);
    for (let i = 0; i < weights.length; i++) weights[i] *= f[i];
  }
  const word = pickWeighted(list, weights);

  const dir =
    settings.direction === "mixed"
      ? Math.random() < 0.5
        ? "en-ru"
        : "ru-en"
      : settings.direction;

  const side = (w: WordPair) => (dir === "en-ru" ? w.ru : w.en);
  const prompt = dir === "en-ru" ? word.en : word.ru;
  const answer = side(word);

  const distractors: string[] = [];
  const used = new Set([normalize(answer)]);
  for (const w of shuffle(pool)) {
    if (distractors.length >= 3) break;
    const s = side(w);
    if (used.has(normalize(s))) continue;
    used.add(normalize(s));
    distractors.push(s);
  }

  return {
    word,
    key: wordKey(word),
    dir,
    prompt,
    answer,
    options: shuffle([answer, ...distractors]),
  };
}
