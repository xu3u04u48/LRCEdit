import { useCallback, useState } from 'react';

export function useDialogLifecycle<Name extends string>() {
  const [stack, setStack] = useState<{ name: Name }[]>([]);
  const current = stack.at(-1);

  const open = useCallback((name: Name, mode: 'child' | 'root' = 'child') => {
    const entry = { name };
    setStack(previous => {
      if (mode === 'root') return [entry];
      return previous.at(-1)?.name === name ? previous : [...previous, entry];
    });
  }, []);

  const close = useCallback(() => {
    // A delayed cancellation must only close the dialog that started it.
    if (current) setStack(previous => previous.at(-1) === current ? previous.slice(0, -1) : previous);
  }, [current]);

  const dismissAll = useCallback(() => setStack([]), []);

  return { dialog: current?.name ?? null, open, close, dismissAll };
}
