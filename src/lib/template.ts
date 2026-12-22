const TEMPLATE_VAR_REGEX = /\{\{(date(?::[^}]+)?|time|datetime|uuid|clipboard)\}\}/;

export function hasTemplateVariables(text: string): boolean {
  return TEMPLATE_VAR_REGEX.test(text);
}

export function needsClipboardVariable(text: string): boolean {
  return text.includes("{{clipboard}}");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDatePattern(pattern: string, now: Date): string {
  return pattern
    .replace(/YYYY/g, String(now.getFullYear()))
    .replace(/MM/g, pad2(now.getMonth() + 1))
    .replace(/DD/g, pad2(now.getDate()))
    .replace(/HH/g, pad2(now.getHours()))
    .replace(/mm/g, pad2(now.getMinutes()))
    .replace(/ss/g, pad2(now.getSeconds()));
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function resolveTemplateVariables(
  text: string,
  clipboardText: string,
  now: Date = new Date()
): string {
  const dateStr = formatDatePattern("YYYY-MM-DD", now);
  const timeStr = formatDatePattern("HH:mm", now);
  const datetimeStr = `${dateStr} ${timeStr}`;

  return text
    .replace(/\{\{datetime\}\}/g, datetimeStr)
    .replace(/\{\{date:([^}]+)\}\}/g, (_m, fmt: string) => formatDatePattern(fmt.trim(), now))
    .replace(/\{\{date\}\}/g, dateStr)
    .replace(/\{\{time\}\}/g, timeStr)
    .replace(/\{\{uuid\}\}/g, () => generateUuid())
    .replace(/\{\{clipboard\}\}/g, clipboardText);
}
