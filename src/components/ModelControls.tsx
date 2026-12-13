import { Download } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RecognitionDevice } from '../desktop';
import { Button, SelectField } from './UiControls';

export const megabytes = (bytes: number) => Math.ceil(bytes / 1024 / 1024);

interface Option { id: string; label: string }

export function ModelSelect({ label, labelClassName, value, options, fallback, onChange }: {
  label: string; labelClassName?: string; value: string;
  options?: (Option & { size: number; installed: boolean })[];
  fallback: Option;
  onChange(value: string): void;
}) {
  return <SelectField label={label} labelClassName={labelClassName} value={value} onChange={event => onChange(event.target.value)}>
    {options ? options.map(item => <option value={item.id} key={item.id}>
      {item.label} · {megabytes(item.size)} MB{item.installed ? ' · 已下載' : ''}
    </option>) : <option value={fallback.id}>{fallback.label}</option>}
  </SelectField>;
}

export function DeviceSelect({ labelClassName, value, options, fallback, onChange }: {
  labelClassName?: string; value: RecognitionDevice; options?: { id: RecognitionDevice; label: string }[];
  fallback: string; onChange(value: RecognitionDevice): void;
}) {
  return <SelectField label="運算硬體" labelClassName={labelClassName} value={value}
    onChange={event => onChange(event.target.value as RecognitionDevice)}>
    {(options ?? [{ id: 'gpu', label: fallback }]).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
  </SelectField>;
}

export function ModelSetup({ title, working, installed, size, onClick, children }: {
  title: string; working: boolean; installed: boolean; size: number; onClick(): void; children: ReactNode;
}) {
  return <div className="recognition-setup">
    <div><strong>{title}</strong>{children}</div>
    <Button variant={installed ? 'secondary' : 'primary'} disabled={working} title={installed ? `重新下載約 ${megabytes(size)} MB` : undefined} onClick={onClick}>
      <Download size={16} />{installed ? '重新下載' : '下載模型與引擎'}
    </Button>
  </div>;
}
