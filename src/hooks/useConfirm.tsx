"use client";

import { useCallback, useState, type ReactNode } from "react";
import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";

interface ConfirmState {
  message: string;
  resolve: (ok: boolean) => void;
}

/**
 * Diálogo de confirmación DENTRO de la página (nunca `window.confirm`).
 *
 * Uso:
 *   const { confirm, dialog } = useConfirm();
 *   ...
 *   onClick={async () => { if (!(await confirm("¿Seguro?"))) return; ... }}
 *   ...
 *   return <>{dialog}</>;
 *
 * Resuelve `true` al confirmar y `false` al cancelar, cerrar o con Escape.
 */
export function useConfirm(): { confirm: (message: string) => Promise<boolean>; dialog: ReactNode } {
  const [state, setState] = useState<ConfirmState | null>(null);

  const confirm = useCallback(
    (message: string) =>
      new Promise<boolean>((resolve) => {
        setState({ message, resolve });
      }),
    []
  );

  const settle = useCallback((ok: boolean) => {
    setState((prev) => {
      prev?.resolve(ok);
      return null;
    });
  }, []);

  const dialog = state ? (
    <Modal
      isOpen
      onClose={() => settle(false)}
      title="Confirmar"
      size="sm"
      showCloseButton={false}
    >
      <p className="text-sm text-charcoal-800 whitespace-pre-line">{state.message}</p>
      <div className="flex justify-end gap-3 mt-6">
        <Button variant="secondary" onClick={() => settle(false)}>
          Cancelar
        </Button>
        <Button onClick={() => settle(true)}>Confirmar</Button>
      </div>
    </Modal>
  ) : null;

  return { confirm, dialog };
}
