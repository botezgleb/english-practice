"use client";

import { useSyncExternalStore } from "react";
import type { Settings, WordList, WordStat } from "./words";

export type AppState = {
  lists: WordList[];
  settings: Settings;
  stats: Record<string, WordStat>;
};

const STORAGE_KEY = "eng-practice:v1";

const DEFAULT_STATE: AppState = {
  lists: [],
  settings: { direction: "mixed", answerMode: "choice", focusMistakes: false, focusHard: false, skipKnown: false },
  stats: {},
};

/** Снимок для сервера и первой гидрации — по нему понимаем, что данные ещё не загружены. */
export const SERVER_STATE: AppState = DEFAULT_STATE;

let state: AppState | null = null;
const listeners = new Set<() => void>();

function load(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return {
      lists: parsed.lists ?? [],
      settings: { ...DEFAULT_STATE.settings, ...parsed.settings },
      stats: parsed.stats ?? {},
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function getSnapshot(): AppState {
  if (state === null) state = load();
  return state;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      state = load();
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function update(fn: (s: AppState) => AppState) {
  state = fn(getSnapshot());
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // переполнено хранилище — работаем без сохранения
  }
  listeners.forEach((l) => l());
}

export function useAppState() {
  const s = useSyncExternalStore(subscribe, getSnapshot, () => SERVER_STATE);
  return { state: s, ready: s !== SERVER_STATE };
}
