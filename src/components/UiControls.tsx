import { desktopText, t } from '../i18n';
import { Minus, Plus, X } from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

const buttonStyles = {
  primary: 'button primary',
  secondary: 'button secondary',
  danger: 'button danger',
  mark: 'button mark-button',
  icon: 'icon-button',
  text: 'text-button'
};

export function Button({ variant, className, ...props }: ComponentPropsWithoutRef<'button'> & { variant?: keyof typeof buttonStyles }) {
  const style = variant ? buttonStyles[variant] : undefined;
  return <button className={style && className ? `${style} ${className}` : style || className} {...props} />;
}

export function WindowCloseButton({ onClick }: { onClick(): void }) {
  return <Button type="button" className="window-control window-control-close" aria-label={t('關閉視窗')} title={t('關閉視窗')} onClick={onClick}>
    <X size={16} aria-hidden="true" />
  </Button>;
}

export function SelectField({ label, labelClassName, ...props }: ComponentPropsWithoutRef<'select'> & {
  label: string; labelClassName?: string;
}) {
  return <label className={labelClassName ? `field-label ${labelClassName}` : 'field-label'}>{label}<select {...props} /></label>;
}

export function DialogError({ children }: { children: ReactNode }) {
  return <p className="dialog-error" role="alert">{typeof children === 'string' ? desktopText(children) : children}</p>;
}

export function LyricsPreview({ value, label }: { value: string; label: string }) {
  return <textarea className="recognition-preview" aria-label={label} value={value} readOnly spellCheck={false} />;
}

export function LyricsResult({ title, summary, className, children }: {
  title: string; summary: string; className?: string; children: ReactNode;
}) {
  return <div className={className ? `recognition-result ${className}` : 'recognition-result'}>
    <div><strong>{title}</strong><span>{summary}</span></div>
    {children}
  </div>;
}

export function AiInputSummary({ icon, text, title, service }: { icon: ReactNode; text: string; title?: string; service: string }) {
  return <div className="recognition-audio">{icon}<span title={title}>{text}</span><span className="recognition-local">{service}</span></div>;
}

export function ProgressBar({ percent, label }: { percent?: number | null; label: string }) {
  return <progress max={100} value={percent ?? undefined} aria-label={label} />;
}

export function CancelOperationButton({ canceling, onClick }: { canceling: boolean; onClick(): void }) {
  return <Button variant="secondary" disabled={canceling} onClick={onClick}>{canceling ? t('正在取消…') : t('取消作業')}</Button>;
}

export function TimeAdjustButtons({ disabled, variant, shift }: {
  disabled: boolean; variant?: keyof typeof buttonStyles; shift(delta: number): void;
}) {
  return <>
    <Button variant={variant} disabled={disabled} onClick={() => shift(-0.01)}><Minus size={14} />{t('0.01 秒')}</Button>
    <Button variant={variant} disabled={disabled} onClick={() => shift(0.01)}><Plus size={14} />{t('0.01 秒')}</Button>
  </>;
}
