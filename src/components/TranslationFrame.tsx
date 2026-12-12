import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Modal } from './Modal';

export type TranslationProvider = 'qwen' | 'gemini';
export const TranslationHost = createContext<{
  register(provider: TranslationProvider, close: () => void): () => void;
  reportBusy(provider: TranslationProvider, busy: boolean): void;
} | null>(null);

interface Props {
  provider: TranslationProvider; busy: boolean; title: string; description: string;
  onClose(): void;
  children: ReactNode;
}

export function TranslationFrame({ provider, busy, title, description, onClose, children }: Props) {
  const host = useContext(TranslationHost);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => host?.register(provider, () => close.current()), [host, provider]);
  useLayoutEffect(() => { host?.reportBusy(provider, busy); }, [host, provider, busy]);
  return host ? <div className="translation-page">{children}</div>
    : <Modal className="translation-modal" title={title} description={description} onClose={onClose}><div className="translation-page">{children}</div></Modal>;
}
