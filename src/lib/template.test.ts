import { describe, expect, it } from "vitest";
import {
  hasTemplateVariables,
  needsClipboardVariable,
  resolveTemplateVariables,
} from "./template";

describe("template variables", () => {
  const fixedNow = new Date(2026, 3, 5, 9, 7, 4); // 2026-04-05 09:07:04

  it("detects standard and extended template variables", () => {
    expect(hasTemplateVariables("plain text")).toBe(false);
    expect(hasTemplateVariables("today is {{date}}")).toBe(true);
    expect(hasTemplateVariables("formatted {{date:YYYY/MM/DD}}")).toBe(true);
    expect(hasTemplateVariables("id={{uuid}}")).toBe(true);
    expect(hasTemplateVariables("clip={{clipboard}}")).toBe(true);
  });

  it("detects clipboard dependency accurately", () => {
    expect(needsClipboardVariable("hello {{date}}")).toBe(false);
    expect(needsClipboardVariable("paste: {{clipboard}}")).toBe(true);
  });

  it("resolves built-in date, time, datetime, custom date format, and clipboard", () => {
    const res = resolveTemplateVariables(
      "{{date}} | {{time}} | {{datetime}} | {{date:YYYY/MM/DD HH:mm:ss}} | {{clipboard}}",
      "CLIP",
      fixedNow
    );
    expect(res).toBe("2026-04-05 | 09:07 | 2026-04-05 09:07 | 2026/04/05 09:07:04 | CLIP");
  });

  it("resolves {{uuid}} to distinct RFC4122-style v4 strings", () => {
    const a = resolveTemplateVariables("{{uuid}}", "", fixedNow);
    const b = resolveTemplateVariables("{{uuid}}", "", fixedNow);
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(a).toMatch(uuidPattern);
    expect(b).toMatch(uuidPattern);
    expect(a).not.toBe(b);
  });
});
