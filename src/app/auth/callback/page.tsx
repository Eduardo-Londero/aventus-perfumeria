"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabase, hasSupabasePublicConfig } from "@/lib/supabaseClient";
import type { Session } from "@supabase/supabase-js";

function safeInternalPath(value: string | null, fallback: string): string {
  // Solo rutas internas: empieza con una sola `/`, no `//`, no `\`, no `http(s):`.
  if (
    value &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !/^[a-z][a-z0-9+.-]*:/i.test(value)
  ) {
    return value;
  }
  return fallback;
}

function AuthCallbackInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [message, setMessage] = useState("Completando inicio de sesión...");

  // Evita redirigir dos veces (exchangeCodeForSession + onAuthStateChange + getSession).
  const finishedRef = useRef(false);
  const subscriptionRef = useRef<{ unsubscribe: () => void } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timeout: number | undefined;

    if (!hasSupabasePublicConfig()) {
      router.replace("/login");
      return;
    }

    const supabase = getSupabase();
    const safeNext = safeInternalPath(params.get("next"), "/mi-cuenta");
    const wantsAdmin = safeNext.startsWith("/admin");

    const finish = async (ok: boolean, session?: Session | null) => {
      if (cancelled || finishedRef.current) return;
      finishedRef.current = true;

      if (timeout !== undefined) window.clearTimeout(timeout);
      subscriptionRef.current?.unsubscribe();

      if (!ok || !session) {
        // Preservar `next` para que, tras reintentar, vuelva a donde iba.
        const failedNext = `/login?next=${encodeURIComponent(safeNext)}&reason=google`;
        setMessage("No se pudo completar el inicio de sesión.");
        router.replace(failedNext);
        return;
      }

      let target = safeNext;

      // Si venía hacia /admin, no alcanza con Supabase Auth: hay que emitir
      // la cookie de administrador (`aventus_admin_session`). Un usuario
      // Google no-admin NO entra al panel.
      if (wantsAdmin) {
        try {
          const res = await fetch("/api/auth/admin-login-google", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
          });
          const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
          if (!res.ok || !data?.ok) {
            router.replace(`/login?next=${encodeURIComponent(safeNext)}&reason=admin_required`);
            return;
          }
          target = safeNext;
        } catch {
          router.replace(`/login?next=${encodeURIComponent(safeNext)}&reason=admin_required`);
          return;
        }
      }

      // `replace` evita que "volver atrás" regrese a `/auth/callback` y reprocese
      // el `code`. `refresh` revalida server components/middleware con la cookie.
      router.replace(target);
      router.refresh();
    };

    // `onAuthStateChange` registra `data.subscription`. NO referenciar `data`
    // dentro del callback antes de que `data` esté asignado.
    const listener = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) void finish(true, session);
    });
    subscriptionRef.current = listener.data.subscription;

    timeout = window.setTimeout(() => {
      void finish(false, null);
    }, 8000);

    const code = params.get("code");
    (async () => {
      try {
        if (code) {
          // Flujo PKCE (Google OAuth con `flowType=pkce`), si Supabase devuelve `code`.
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) {
            setMessage("No se pudo completar el inicio de sesión.");
            await finish(false, null);
            return;
          }
          await finish(true, data.session ?? null);
          return;
        }

        // Flujo `implicit`: Supabase procesa `#access_token...` y emite SIGNED_IN.
        // `getSession` cubre el caso donde el evento ya pasó.
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          setMessage("No se pudo completar el inicio de sesión.");
          await finish(false, null);
          return;
        }
        if (data.session) {
          await finish(true, data.session);
        }
      } catch {
        setMessage("No se pudo completar el inicio de sesión.");
        await finish(false, null);
      }
    })();

    return () => {
      cancelled = true;
      if (timeout !== undefined) window.clearTimeout(timeout);
      subscriptionRef.current?.unsubscribe();
    };
  }, [router, params]);

  return (
    <div className="min-h-screen bg-cream-50 flex items-center justify-center px-4">
      <div className="text-center">
        <p className="text-charcoal-600 text-sm">{message}</p>
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense fallback={null}>
      <AuthCallbackInner />
    </Suspense>
  );
}
