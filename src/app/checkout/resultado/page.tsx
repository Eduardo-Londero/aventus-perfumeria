"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { getSupabase } from "@/lib/supabaseClient";

interface PaymentState {
  ok: boolean;
  paid?: boolean;
  paymentStatus?: string;
  paymentPaidAt?: string | null;
}

function ResultadoInner() {
  const params = useSearchParams();
  const status = params.get("status");
  const order = params.get("order");

  // Fuente de verdad: `orders.payment_status`, actualizado por el webhook.
  // No confiar el `status` que viene en la query de vuelta de Mercado Pago.
  const [payment, setPayment] = useState<PaymentState | null>(null);

  useEffect(() => {
    if (!order) return;
    let cancelled = false;
    (async () => {
      try {
        const supabase = getSupabase();
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (!accessToken) return;
        const res = await fetch(`/api/mercadopago/status?order=${encodeURIComponent(order)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const data = await res.json();
        if (!cancelled && data.ok) setPayment(data);
      } catch {
        /* la query `status` sigue como fallback visual */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [order]);

  // `paid` SOLO desde la DB (webhook). La query `status` de vuelta de MP no
  // garantiza que el webhook ya haya marcado el pedido como pagado.
  const paid = payment?.paid === true;
  const pending =
    !paid && (status === "pending" || status === "success" || payment?.paymentStatus === "pending");

  const title = paid ? "Pago aprobado" : pending ? "Pago pendiente" : "Pago no completado";
  const message = paid
    ? "Tu pago fue aprobado. Te notificaremos cuando el pedido se confirme."
    : pending
    ? "Tu pago está pendiente de acreditación. Podés consultar el estado en Mis pedidos."
    : "El pago no se completó. Podés intentar nuevamente desde el checkout.";

  return (
    <div className="min-h-screen bg-cream-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white border border-charcoal-100 p-8 text-center">
        <h1 className="font-serif text-2xl text-charcoal-900 mb-3">{title}</h1>
        <p className="text-charcoal-600 mb-6">{message}</p>
        {order && (
          <p className="text-sm text-charcoal-500 mb-6">
            Pedido: <span className="font-medium">{order}</span>
          </p>
        )}
        {payment?.paymentStatus && (
          <p className="text-xs text-charcoal-400 mb-6">
            Estado del pago: <span className="font-medium">{payment.paymentStatus}</span>
            {payment.paymentPaidAt ? ` · ${new Date(payment.paymentPaidAt).toLocaleString("es-AR")}` : ""}
          </p>
        )}
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link href="/mi-pedidos" className="btn-primary">
            Ver mis pedidos
          </Link>
          <Link href="/perfumes" className="btn-secondary">
            Seguir explorando
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function CheckoutResultadoPage() {
  return (
    <Suspense fallback={null}>
      <ResultadoInner />
    </Suspense>
  );
}
