import { useState } from 'react';

/** Runs one wallet action at a time and keeps what to tell the user about it. */
export function useWrite(onDone: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(name: string, action: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(name);
    setNote(null);
    try {
      await action();
      setNote({ ok: true, text: done });
      onDone();
      return true;
    } catch (err) {
      setNote({ ok: false, text: (err as Error).message });
      return false;
    } finally {
      setBusy(null);
    }
  }
  return { busy, note, run };
}
