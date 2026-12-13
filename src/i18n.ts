import { useSyncExternalStore } from 'react';

export const languages = { 'zh-TW': '繁體中文', 'zh-CN': '简体中文', en: 'English', ja: '日本語' } as const;
export type UiLanguage = keyof typeof languages;

const loaders = {
  'zh-CN': () => import('../electron/i18n/zh-CN.json'),
  en: () => import('../electron/i18n/en.json'),
  ja: () => import('../electron/i18n/ja.json')
};
const catalogs: Partial<Record<UiLanguage, Record<string, string>>> = {};
const supported = (value: unknown): value is UiLanguage => typeof value === 'string' && Object.hasOwn(languages, value);
let language: UiLanguage = supported(window.desktop?.uiLanguage) ? window.desktop.uiLanguage : 'zh-TW';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const currentLanguage = () => language;
let languageChange = Promise.resolve();

async function loadCatalog(locale: UiLanguage) {
  if (locale !== 'zh-TW' && !catalogs[locale]) catalogs[locale] = (await loaders[locale]()).default;
}

export async function initUiLanguage() {
  try { await loadCatalog(language); }
  catch { language = 'zh-TW'; }
  document.documentElement.lang = language;
  window.requestIdleCallback?.(() => {
    const locales = Object.keys(loaders) as (keyof typeof loaders)[];
    for (const locale of locales) void loadCatalog(locale).catch(() => {});
  }, { timeout: 1500 });
}

export function useUiLanguage() {
  return useSyncExternalStore(subscribe, currentLanguage);
}

function applyLanguage(next: UiLanguage) {
  language = next;
  document.documentElement.lang = next;
  for (const listener of listeners) listener();
}

export function setUiLanguage(next: string) {
  if (!supported(next)) return Promise.resolve();
  const change = languageChange.then(async () => {
    if (next === language) return;
    await loadCatalog(next);
    const previous = language;
    applyLanguage(next);
    try {
      const result = await window.desktop?.setUiLanguage?.(next);
      if (result && !result.ok) throw new Error(result.error);
    } catch (error) {
      applyLanguage(previous);
      throw error;
    }
  });
  languageChange = change.catch(() => {});
  return change;
}

function format(message: string, values: unknown[]) {
  if (!values.length) return message;
  return message.replace(/\{(\d+)\}/g, (token, index) => values[Number(index)] === undefined ? token : String(values[Number(index)]));
}

export function t(message: string, ...values: unknown[]): string {
  const catalog = catalogs[language];
  return format(catalog && Object.hasOwn(catalog, message) ? catalog[message] : message, values);
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const templates = new Map<UiLanguage, { pattern: RegExp; tokens: number[]; translated: string }[]>();

// The desktop returns messages in its original format, including the values supplied by the operation.
export function desktopText(message: string): string {
  const catalog = catalogs[language];
  if (!catalog || !message) return message;
  if (Object.hasOwn(catalog, message)) return catalog[message];
  let patterns = templates.get(language);
  if (!patterns) {
    patterns = Object.entries(catalog).flatMap(([source, translated]) => {
      const slots = [...source.matchAll(/\{(\d+)\}/g)];
      if (!slots.length || !/\p{Script=Han}{2}/u.test(source)) return [];
      const tokens = slots.map(slot => Number(slot[1]));
      const pattern = source.split(/\{\d+\}/).map(escapeRegex).join('([\\s\\S]*?)');
      return [{ pattern: new RegExp(`^${pattern}$`), tokens, translated }];
    });
    templates.set(language, patterns);
  }
  for (const { pattern, tokens, translated } of patterns) {
    const match = pattern.exec(message);
    if (!match) continue;
    const values: string[] = [];
    tokens.forEach((token, index) => { values[token] = match[index + 1]; });
    return format(translated, values);
  }
  return message;
}
