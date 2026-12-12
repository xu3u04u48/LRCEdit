import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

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
        <button className="icon-button" title="關閉視窗" onClick={onClose}><X size={19} /></button>
      </div>
      {children}
    </dialog>
  );
}
