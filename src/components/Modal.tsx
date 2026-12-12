import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './UiControls';

interface Props {
  title: string;
  description?: string;
  className?: string;
  children: ReactNode;
  onClose(): void;
}

export function Modal({ title, description, className, children, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => { element?.close(); previous?.focus(); };
  }, []);

  return (
    <dialog ref={dialog} className={`modal${className ? ` ${className}` : ''}`} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="modal-heading">
        <div><h2 id="modal-title">{title}</h2>{description && <p>{description}</p>}</div>
        <Button variant="icon" title="關閉視窗" onClick={onClose}><X size={19} /></Button>
      </div>
      {children}
    </dialog>
  );
}

export function ModalActions({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={className ? `modal-actions ${className}` : 'modal-actions'}>{children}</div>;
}

export function ConfirmModal({ title, description, action, disabled, onClose, onConfirm }: {
  title: string; description: string; action: string; disabled?: boolean;
  onClose(): void;
  onConfirm(): void;
}) {
  return <Modal title={title} description={description} onClose={onClose}>
    <ModalActions>
      <Button variant="secondary" onClick={onClose}>取消</Button>
      <Button variant="danger" disabled={disabled} onClick={onConfirm}>{action}</Button>
    </ModalActions>
  </Modal>;
}
