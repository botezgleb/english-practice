"use client";

import { useMemo, useRef, useState } from "react";
import { update, useAppState } from "../lib/store";
import {
  parseWords,
  readTextFile,
  wordKey,
  type AnswerMode,
  type Direction,
  type WordList,
  type WordPair,
} from "../lib/words";
import { Trainer } from "./Trainer";

const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: "en-ru", label: "EN → RU" },
  { value: "ru-en", label: "RU → EN" },
  { value: "mixed", label: "Смешанно" },
];

const MODES: { value: AnswerMode; label: string }[] = [
  { value: "choice", label: "Выбор из 4" },
  { value: "typing", label: "Ввод ответа" },
];

export function Practice() {
  const { state, ready } = useAppState();
  const { lists, settings, stats } = state;

  const pool = useMemo(() => {
    const seen = new Set<string>();
    const out: WordPair[] = [];
    for (const l of lists) {
      if (!l.enabled) continue;
      for (const w of l.words) {
        const k = wordKey(w);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(w);
        }
      }
    }
    return out;
  }, [lists]);

  const trainerKey = `${settings.direction}:${settings.answerMode}:${lists
    .filter((l) => l.enabled)
    .map((l) => `${l.id}/${l.words.length}`)
    .join(",")}`;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:py-12">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Тренажёр английских слов</h1>
        <p className="text-sm text-zinc-500">
          Загрузите .txt со словами в формате <code className="font-mono">word - перевод</code> — тест будет бесконечным.
        </p>
      </header>

      <section className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Segmented
          label="Направление"
          options={DIRECTIONS}
          value={settings.direction}
          onChange={(direction) => update((s) => ({ ...s, settings: { ...s.settings, direction } }))}
        />
        <Segmented
          label="Ответ"
          options={MODES}
          value={settings.answerMode}
          onChange={(answerMode) => update((s) => ({ ...s, settings: { ...s.settings, answerMode } }))}
        />
        <Toggle
          label="Работа над ошибками"
          hint="Слова, в которых вы чаще ошибались, попадаются намного чаще; выученные — редко"
          checked={settings.focusMistakes}
          onChange={(focusMistakes) => update((s) => ({ ...s, settings: { ...s.settings, focusMistakes } }))}
        />
        <Toggle
          label="Сложные конструкции"
          hint="Длинные слова и фразы (по длине английской или русской стороны) попадаются чаще, короткие — реже"
          checked={settings.focusHard}
          onChange={(focusHard) => update((s) => ({ ...s, settings: { ...s.settings, focusHard } }))}
        />
        <Toggle
          label="Реже выученные"
          hint="Каждый верный ответ подряд вдвое снижает шанс слова; ошибка сбрасывает. Ещё не встречавшиеся слова — чаще"
          checked={settings.skipKnown}
          onChange={(skipKnown) => update((s) => ({ ...s, settings: { ...s.settings, skipKnown } }))}
        />
      </section>

      {!ready ? (
        <div className="h-72 animate-pulse rounded-2xl bg-black/[.04] dark:bg-white/[.05]" />
      ) : pool.length < 2 ? (
        <div className="rounded-2xl border border-dashed border-black/20 p-8 text-center text-zinc-500 dark:border-white/20">
          {lists.length === 0
            ? "Пока нет словарей — загрузите .txt файл ниже."
            : "Включите хотя бы один словарь (нужно минимум 2 слова)."}
        </div>
      ) : (
        <Trainer key={trainerKey} pool={pool} settings={settings} stats={stats} />
      )}

      <Lists lists={lists} poolSize={pool.length} ready={ready} />
    </div>
  );
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-zinc-500">{label}:</span>
      <div className="inline-flex rounded-full border border-black/10 p-0.5 dark:border-white/15">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`rounded-full px-3 py-1 transition-colors ${
              o.value === value ? "bg-foreground text-background" : "hover:bg-black/[.05] dark:hover:bg-white/[.08]"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={hint}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 text-sm"
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? "bg-foreground" : "bg-black/15 dark:bg-white/20"
        }`}
      >
        <span
          className={`absolute top-0.5 size-4 rounded-full bg-background shadow transition-transform ${
            checked ? "translate-x-4.5" : "translate-x-0.5"
          }`}
        />
      </span>
      <span className={checked ? "" : "text-zinc-500"}>{label}</span>
    </button>
  );
}

function Lists({ lists, poolSize, ready }: { lists: WordList[]; poolSize: number; ready: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteName, setPasteName] = useState("");

  function addList(name: string, text: string): string {
    const { words, skipped } = parseWords(text);
    if (!words.length) throw new Error(`«${name}»: не нашёл ни одной пары слов`);
    update((s) => ({
      ...s,
      lists: [...s.lists, { id: crypto.randomUUID(), name, words, enabled: true }],
    }));
    return `«${name}»: ${words.length} слов` + (skipped.length ? ` (пропущено строк: ${skipped.length})` : "");
  }

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    const msgs: string[] = [];
    let error = false;
    for (const f of Array.from(files)) {
      try {
        msgs.push(addList(f.name.replace(/\.txt$/i, ""), await readTextFile(f)));
      } catch (e) {
        error = true;
        msgs.push((e as Error).message);
      }
    }
    setNotice({ text: msgs.join(" · "), error });
    if (fileRef.current) fileRef.current.value = "";
  }

  function onPaste() {
    try {
      const msg = addList(pasteName.trim() || `Список ${lists.length + 1}`, pasteText);
      setNotice({ text: msg });
      setPasteText("");
      setPasteName("");
      setPasteOpen(false);
    } catch (e) {
      setNotice({ text: (e as Error).message, error: true });
    }
  }

  const setEnabled = (id: string, enabled: boolean) =>
    update((s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, enabled } : l)) }));

  const remove = (l: WordList) => {
    if (confirm(`Удалить словарь «${l.name}»?`))
      update((s) => ({ ...s, lists: s.lists.filter((x) => x.id !== l.id) }));
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">
          Словари {ready && poolSize > 0 && <span className="text-sm font-normal text-zinc-500">· в тесте {poolSize} слов</span>}
        </h2>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:opacity-85"
        >
          Загрузить .txt
        </button>
        <button
          type="button"
          onClick={() => setPasteOpen((v) => !v)}
          className="rounded-full border border-black/15 px-4 py-2 text-sm font-medium hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
        >
          Вставить текст
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          multiple
          hidden
          onChange={(e) => onFiles(e.target.files)}
        />
      </div>

      {notice && (
        <p className={`text-sm ${notice.error ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
          {notice.text}
        </p>
      )}

      {pasteOpen && (
        <div className="flex flex-col gap-2 rounded-xl border border-black/10 p-4 dark:border-white/10">
          <input
            value={pasteName}
            onChange={(e) => setPasteName(e.target.value)}
            placeholder="Название словаря"
            className="rounded-lg border border-black/15 bg-transparent px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-white/20"
          />
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={6}
            placeholder={"Adversary - злоумышленник, противник\nHinder - препятствовать"}
            className="rounded-lg border border-black/15 bg-transparent px-3 py-2 font-mono text-sm outline-none focus:border-blue-500 dark:border-white/20"
          />
          <button
            type="button"
            onClick={onPaste}
            className="self-start rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:opacity-85"
          >
            Добавить
          </button>
        </div>
      )}

      {ready && lists.length > 0 && (
        <ul className="flex flex-col divide-y divide-black/10 rounded-xl border border-black/10 dark:divide-white/10 dark:border-white/10">
          {lists.map((l) => (
            <li key={l.id} className="px-4 py-3">
              <details>
                <summary className="flex cursor-pointer list-none items-center gap-3">
                  <input
                    type="checkbox"
                    checked={l.enabled}
                    onChange={(e) => setEnabled(l.id, e.target.checked)}
                    onClick={(e) => e.stopPropagation()}
                    className="size-4 accent-current"
                    aria-label={`Использовать «${l.name}» в тесте`}
                  />
                  <span className="mr-auto truncate font-medium">{l.name}</span>
                  <span className="text-sm text-zinc-500">{l.words.length} слов ▾</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      remove(l);
                    }}
                    className="rounded px-2 text-zinc-400 hover:text-rose-600"
                    aria-label={`Удалить «${l.name}»`}
                  >
                    ✕
                  </button>
                </summary>
                <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  {l.words.map((w) => (
                    <li key={wordKey(w)} className="truncate" title={`${w.en} — ${w.ru}`}>
                      <span className="font-medium">{w.en}</span> <span className="text-zinc-500">— {w.ru}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}

      {ready && lists.length > 0 && (
        <button
          type="button"
          onClick={() => {
            if (confirm("Сбросить статистику ответов по всем словам?")) update((s) => ({ ...s, stats: {} }));
          }}
          className="self-start text-xs text-zinc-500 underline-offset-2 hover:underline"
        >
          Сбросить статистику слов
        </button>
      )}
    </section>
  );
}
