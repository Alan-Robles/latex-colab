import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Para cuadros de texto controlados: pide dónde dejar el cursor y se aplica justo después
 * de que React escriba el nuevo valor (si se aplica antes, el navegador lo mueve).
 */
export function useCaret(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pending.current !== null) {
      el.focus();
      el.setSelectionRange(pending.current, pending.current);
      pending.current = null;
    }
  }, [ref, value]);
  return (pos: number) => {
    pending.current = pos;
  };
}
