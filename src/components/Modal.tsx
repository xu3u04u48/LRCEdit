import { desktopText, t } from '../i18n';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { DesktopPrompt } from '../desktop';
import { Button, DialogError, WindowCloseButton } from './UiControls';

interface Props {
  title: string;
  description?: string;
  className?: string;
  role?: 'alertdialog';
  children: ReactNode;
  onClose(): void;
}

export function Modal({ title, description, className, role, children, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement as HTMLElement | null;
    element.showModal();
    element.querySelector<HTMLElement>('[data-modal-default]')?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={dialog} className={`modal${className ? ` ${className}` : ''}`} role={role} aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined} onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="modal-heading">
        <div><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div>
        <WindowCloseButton onClick={onClose} />
      </div>
      {children}
    </dialog>
  );
}

export function ModalActions({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={className ? `modal-actions ${className}` : 'modal-actions'}>{children}</div>;
}

export function ModalCloseButton({ onClick, disabled, variant = 'primary' }: {
  onClick(): void; disabled?: boolean; variant?: 'primary' | 'secondary';
}) {
  return <Button type="button" variant={variant} disabled={disabled} onClick={onClick}>{t('關閉')}</Button>;
}

export function DesktopPromptModal({ prompt, answer }: { prompt: DesktopPrompt; answer(index: number, filename?: string): void }) {
  const hasFilename = prompt.filename !== undefined;
  const [filename, setFilename] = useState(prompt.filename ?? '');
  const filenameId = useId();
  const valid = !hasFilename || Boolean(filename.trim());

  return <Modal className="desktop-prompt" role={hasFilename ? undefined : 'alertdialog'} title={t(prompt.title)}
    description={desktopText(prompt.message)} onClose={() => answer(prompt.cancelId)}>
    <form onSubmit={event => {
      event.preventDefault();
      if (hasFilename && valid) answer(prompt.defaultId, filename);
    }}>
      {prompt.detail && <p className="desktop-prompt-detail">{hasFilename ? prompt.detail : desktopText(prompt.detail)}</p>}
      {hasFilename && <>
        <label className="field-label" htmlFor={filenameId}>{t('檔名')}</label>
        <input className="prompt-filename" id={filenameId} value={filename} maxLength={255} data-modal-default
          onFocus={event => event.target.select()} onChange={event => setFilename(event.target.value)} />
        {prompt.error && <DialogError>{prompt.error}</DialogError>}
      </>}
      <ModalActions>
        {prompt.buttons.map((label, index) => {
          const submit = hasFilename && index === prompt.defaultId;
          const variant = index === prompt.dangerId ? 'danger' : prompt.buttons.length === 1 ? 'primary' : index === prompt.cancelId ? 'secondary' :
            index === prompt.defaultId || prompt.defaultId === prompt.cancelId ? 'primary' : 'secondary';
          return <Button key={label} type={submit ? 'submit' : 'button'} variant={variant} disabled={submit && !valid}
            data-modal-default={!hasFilename && index === prompt.defaultId ? true : undefined}
            onClick={submit ? undefined : () => answer(index)}>{t(label)}</Button>;
        })}
      </ModalActions>
    </form>
  </Modal>;
}

export function ConfirmModal({ title, description, action, disabled, onClose, onConfirm }: {
  title: string; description: string; action: string; disabled?: boolean;
  onClose(): void;
  onConfirm(): void;
}) {
  return <Modal title={title} description={description} onClose={onClose}>
    <ModalActions>
      <Button variant="secondary" onClick={onClose}>{t('取消')}</Button>
      <Button variant="danger" disabled={disabled} onClick={onConfirm}>{action}</Button>
    </ModalActions>
  </Modal>;
}
