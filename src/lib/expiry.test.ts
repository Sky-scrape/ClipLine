import { describe, expect, it } from "vitest";
import { computeExpiryTimestamp, formatRemainingTime, inferExpiryPreset } from "./expiry";

describe("expiry helpers", () => {
  const fixedNow = new Date(2026, 3, 5, 10, 0, 0, 0).getTime();

  it("computes expiry timestamps for all presets", () => {
    expect(computeExpiryTimestamp("none", fixedNow)).toBeUndefined();
    expect(computeExpiryTimestamp("1h", fixedNow)).toBe(fixedNow + 60 * 60 * 1000);
    expect(computeExpiryTimestamp("24h", fixedNow)).toBe(fixedNow + 24 * 60 * 60 * 1000);

    const todayEnd = computeExpiryTimestamp("today", fixedNow)!;
    const endDate = new Date(todayEnd);
    expect(endDate.getHours()).toBe(23);
    expect(endDate.getMinutes()).toBe(59);
    expect(endDate.getSeconds()).toBe(59);
  });

  it("infers presets back from timestamps", () => {
    expect(inferExpiryPreset(undefined, fixedNow)).toBe("none");
    expect(inferExpiryPreset(computeExpiryTimestamp("1h", fixedNow), fixedNow)).toBe("1h");
    expect(inferExpiryPreset(computeExpiryTimestamp("today", fixedNow), fixedNow)).toBe("today");
    expect(inferExpiryPreset(computeExpiryTimestamp("24h", fixedNow), fixedNow)).toBe("24h");
  });

  it("formats remaining time cleanly", () => {
    const now = Date.now();
    expect(formatRemainingTime(undefined)).toBeNull();
    expect(formatRemainingTime(now - 1000)).toBe("即将摘下");
    expect(formatRemainingTime(now + 15 * 60 * 1000)).toBe("剩余 15m");
    expect(formatRemainingTime(now + 3 * 60 * 60 * 1000)).toBe("剩余 3h");
  });
});
