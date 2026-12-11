import { describe, expect, it } from "vitest";
import { sanitizeAuditData } from "@/lib/server/auditService";

describe("sanitizeAuditData", () => {
  it("redacta secretos recursivos sin borrar datos comunes ni costos internos admin", () => {
    const input = {
      name: "Producto",
      cost_cents: 500,
      password: "123456",
      token: "abc",
      access_token: "abc",
      service_role: "abc",
      service_role_key: "abc",
      nested: { refresh_token: "x", apikey: "x", safe: "ok" },
      list: [{ secret: "x", value: 1 }],
    };
    expect(sanitizeAuditData(input)).toEqual({
      name: "Producto",
      cost_cents: 500,
      password: "[REDACTED]",
      token: "[REDACTED]",
      access_token: "[REDACTED]",
      service_role: "[REDACTED]",
      service_role_key: "[REDACTED]",
      nested: { refresh_token: "[REDACTED]", apikey: "[REDACTED]", safe: "ok" },
      list: [{ secret: "[REDACTED]", value: 1 }],
    });
  });
});
