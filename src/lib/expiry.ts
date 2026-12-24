export type ExpiryPreset = "none" | "30m" | "1h" | "3h" | "today" | "24h" | "3d" | "7d";

export const EXPIRY_OPTIONS: ReadonlyArray<{ preset: Exclude<ExpiryPreset, "none">; label: string; menuLabel: string }> = [
  { preset: "30m", label: "30 分钟后", menuLabel: "30 分钟后" },
  { preset: "1h", label: "1 小时后", menuLabel: "1 小时后" },
  { preset: "3h", label: "3 小时后", menuLabel: "3 小时后" },
  { preset: "today", label: "今日 23:59", menuLabel: "今日结束 (23:59)" },
  { preset: "24h", label: "24 小时后", menuLabel: "24 小时后" },
  { preset: "3d", label: "3 天后", menuLabel: "3 天后" },
  { preset: "7d", label: "7 天后", menuLabel: "7 天后" },
];

export function computeExpiryTimestamp(preset: ExpiryPreset, now = Date.now()): number | undefined {
  if (preset === "none") return undefined;
  if (preset === "30m") return now + 30 * 60 * 1000;
  if (preset === "1h") return now + 60 * 60 * 1000;
  if (preset === "3h") return now + 3 * 60 * 60 * 1000;
  if (preset === "24h") return now + 24 * 60 * 60 * 1000;
  if (preset === "3d") return now + 3 * 24 * 60 * 60 * 1000;
  if (preset === "7d") return now + 7 * 24 * 60 * 60 * 1000;
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return end.getTime();
}

export function inferExpiryPreset(expiresAt?: number, now = Date.now()): ExpiryPreset {
  if (!expiresAt) return "none";
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  if (Math.abs(expiresAt - endOfToday.getTime()) <= 2000) {
    return "today";
  }
  const diff = expiresAt - now;
  if (diff <= 45 * 60 * 1000) return "30m";
  if (diff <= 2 * 60 * 60 * 1000) return "1h";
  if (diff <= 12 * 60 * 60 * 1000) return "3h";
  if (diff <= 36 * 60 * 60 * 1000) return "24h";
  if (diff <= 5 * 24 * 60 * 60 * 1000) return "3d";
  return "7d";
}

export function formatRemainingTime(expiresAt?: number): string | null {
  if (!expiresAt) return null;
  const diffMs = expiresAt - Date.now();
  if (diffMs <= 0) return "即将摘下";
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `剩余 ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `剩余 ${hours}h`;
  const days = Math.floor(hours / 24);
  return `剩余 ${days}d`;
}
