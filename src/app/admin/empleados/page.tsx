"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/context/ToastContext";

interface Employee {
  id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  document: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
}

interface EmployeeListResponse {
  ok: boolean;
  employees: Employee[];
  used: number;
  max: number;
  available: number;
  message?: string;
}

interface CreateFormState {
  username: string;
  password: string;
  first_name: string;
  last_name: string;
  phone: string;
  document: string;
}

const emptyCreate: CreateFormState = {
  username: "",
  password: "",
  first_name: "",
  last_name: "",
  phone: "",
  document: "",
};

function displayName(e: Employee): string {
  const full = [e.first_name, e.last_name].filter(Boolean).join(" ").trim();
  return full || e.full_name || e.username || "Empleado";
}

export default function AdminEmpleadosPage() {
  const { showToast } = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [used, setUsed] = useState(0);
  const [max, setMax] = useState(5);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState<CreateFormState>(emptyCreate);
  const [creating, setCreating] = useState(false);

  const [editing, setEditing] = useState<Employee | null>(null);
  const [editForm, setEditForm] = useState({
    first_name: "",
    last_name: "",
    phone: "",
    document: "",
    password: "",
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const available = useMemo(() => Math.max(0, max - used), [max, used]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/employees", { cache: "no-store" });
      const data = (await res.json()) as EmployeeListResponse;
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudieron cargar los empleados.");
      setEmployees(data.employees ?? []);
      setUsed(data.used ?? 0);
      setMax(data.max ?? 5);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al cargar empleados.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (available <= 0) {
      showToast("Máximo 5 empleados. Eliminá uno para liberar lugar.", "error");
      return;
    }
    if (!createForm.username.trim()) {
      showToast("El usuario es obligatorio.", "error");
      return;
    }
    if (createForm.password.length < 8) {
      showToast("La contraseña debe tener al menos 8 caracteres.", "error");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/admin/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: createForm.username.trim().toLowerCase(),
          password: createForm.password,
          first_name: createForm.first_name.trim() || null,
          last_name: createForm.last_name.trim() || null,
          phone: createForm.phone.trim() || null,
          document: createForm.document.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo crear.");
      showToast("Empleado creado.", "success");
      setCreateForm(emptyCreate);
      setShowCreate(false);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo crear.", "error");
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (employee: Employee) => {
    setEditing(employee);
    setEditForm({
      first_name: employee.first_name ?? "",
      last_name: employee.last_name ?? "",
      phone: employee.phone ?? "",
      document: employee.document ?? "",
      password: "",
    });
  };

  const handleEdit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!editing) return;
    if (editForm.password && editForm.password.length < 8) {
      showToast("La nueva contraseña debe tener al menos 8 caracteres.", "error");
      return;
    }
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/admin/employees/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: editForm.first_name.trim() || null,
          last_name: editForm.last_name.trim() || null,
          phone: editForm.phone.trim() || null,
          document: editForm.document.trim() || null,
          ...(editForm.password ? { password: editForm.password } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo guardar.");
      showToast("Empleado actualizado.", "success");
      setEditing(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo guardar.", "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const toggleActive = async (employee: Employee) => {
    try {
      const res = await fetch(`/api/admin/employees/${employee.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !employee.is_active }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo actualizar.");
      showToast(employee.is_active ? "Empleado desactivado." : "Empleado activado.", "success");
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo actualizar.", "error");
    }
  };

  const handleDelete = async (employee: Employee) => {
    const name = displayName(employee);
    if (!window.confirm(`¿Eliminar a "${name}"? Los registros de auditoría y pedidos se conservan. Se libera el lugar.`)) return;
    try {
      const res = await fetch(`/api/admin/employees/${employee.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo eliminar.");
      showToast("Empleado eliminado.", "success");
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo eliminar.", "error");
    }
  };

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Gestión de empleados</h1>
          <p className="text-sm text-gray-500 mt-1">
            {used} permitidos usados de {max} • {available} disponibles • las cuentas desactivadas cuentan; eliminar libera el lugar.
          </p>
        </div>
        <button
          onClick={() => setShowCreate((v) => !v)}
          disabled={available <= 0}
          className="px-4 py-2 rounded-lg bg-gold-600 text-white hover:bg-gold-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          Nuevo empleado
        </button>
      </div>

      <div className="mb-6 bg-white rounded-xl border border-gray-200 p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-gray-700">Empleados {used}/{max}</span>
          <span className="text-sm text-gray-500">{available} disponibles</span>
        </div>
        <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
          <div className="h-full bg-gold-600" style={{ width: `${Math.min(100, (used / max) * 100)}%` }} />
        </div>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-gray-200 p-4 mb-6 space-y-3">
          <h2 className="font-semibold text-gray-900">Crear empleado</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Usuario *</span>
              <input
                value={createForm.username}
                onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
                placeholder="usuario"
                required
                minLength={3}
                maxLength={30}
                pattern="[a-z0-9][a-z0-9._-]*"
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Contraseña *</span>
              <input
                type="password"
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
                placeholder="mínimo 8 caracteres"
                required
                minLength={8}
                maxLength={128}
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Nombre (opcional)</span>
              <input
                value={createForm.first_name}
                onChange={(e) => setCreateForm({ ...createForm, first_name: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Apellido (opcional)</span>
              <input
                value={createForm.last_name}
                onChange={(e) => setCreateForm({ ...createForm, last_name: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Teléfono (opcional)</span>
              <input
                value={createForm.phone}
                onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Documento (opcional)</span>
              <input
                value={createForm.document}
                onChange={(e) => setCreateForm({ ...createForm, document: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </label>
          </div>
          <p className="text-xs text-gray-500">Sin email obligatorio. No se pide ni se muestra un email personal.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-2 border rounded-lg text-sm">Cancelar</button>
            <button type="submit" disabled={creating} className="px-3 py-2 rounded-lg bg-gold-600 text-white text-sm disabled:opacity-50">
              {creating ? "Creando..." : "Crear empleado"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="p-6 text-center text-sm text-gray-500">Cargando empleados...</p>
      ) : error ? (
        <p className="p-6 text-center text-sm text-red-600">{error}</p>
      ) : employees.length === 0 ? (
        <div className="p-8 text-center bg-white rounded-xl border border-gray-200 text-sm text-gray-500">
          No hay empleados. Creá hasta 5 cuentas con usuario y contraseña.
        </div>
      ) : (
        <div className="overflow-x-auto bg-white rounded-xl border border-gray-200">
          <table className="w-full min-w-[860px]">
            <thead className="bg-gray-50">
              <tr className="text-xs text-gray-500 uppercase tracking-wider">
                <th className="px-4 py-3 text-left">Usuario</th>
                <th className="px-4 py-3 text-left">Nombre</th>
                <th className="px-4 py-3 text-left">Teléfono</th>
                <th className="px-4 py-3 text-left">Documento</th>
                <th className="px-4 py-3 text-left">Estado</th>
                <th className="px-4 py-3 text-left">Último login</th>
                <th className="px-4 py-3 text-left">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {employees.map((employee) => (
                <tr key={employee.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-sm font-medium text-gray-900">{employee.username || "—"}</td>
                  <td className="px-4 py-3 text-sm text-gray-700">{displayName(employee)}</td>
                  <td className="px-4 py-3 text-sm text-gray-600">{employee.phone || "—"}</td>
                  <td className="px-4 py-3 text-sm text-gray-600">{employee.document || "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 text-xs rounded-full ${employee.is_active ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
                      {employee.is_active ? "Activo" : "Desactivado"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500">
                    {employee.last_login_at ? new Date(employee.last_login_at).toLocaleString("es-AR") : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => openEdit(employee)} className="px-2 py-1 text-sm text-gold-700 hover:text-gold-900">Editar</button>
                      <button onClick={() => void toggleActive(employee)} className="px-2 py-1 text-sm text-gray-600 hover:text-gray-900">
                        {employee.is_active ? "Desactivar" : "Activar"}
                      </button>
                      <button onClick={() => void handleDelete(employee)} className="px-2 py-1 text-sm text-red-600 hover:text-red-800">Eliminar</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl p-6 max-w-lg w-full shadow-xl">
            <h2 className="text-lg font-bold mb-4">Editar empleado: {editing.username}</h2>
            <form onSubmit={handleEdit} className="space-y-3">
              <label className="text-sm block">
                <span className="block text-gray-600 mb-1">Nombre (opcional)</span>
                <input value={editForm.first_name} onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </label>
              <label className="text-sm block">
                <span className="block text-gray-600 mb-1">Apellido (opcional)</span>
                <input value={editForm.last_name} onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </label>
              <label className="text-sm block">
                <span className="block text-gray-600 mb-1">Teléfono (opcional)</span>
                <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </label>
              <label className="text-sm block">
                <span className="block text-gray-600 mb-1">Documento (opcional)</span>
                <input value={editForm.document} onChange={(e) => setEditForm({ ...editForm, document: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </label>
              <label className="text-sm block">
                <span className="block text-gray-600 mb-1">Nueva contraseña (opcional, mín. 8)</span>
                <input type="password" value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" minLength={8} maxLength={128} />
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t">
                <button type="button" onClick={() => setEditing(null)} className="px-3 py-2 border rounded-lg text-sm">Cancelar</button>
                <button type="submit" disabled={savingEdit} className="px-3 py-2 rounded-lg bg-gold-600 text-white text-sm disabled:opacity-50">{savingEdit ? "Guardando..." : "Guardar"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
