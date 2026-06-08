export type BrowserTextEntry = {
  readonly role?: string;
  readonly name?: string;
  readonly text?: string;
  readonly sensitive?: boolean;
};

const sensitiveTargetPatterns: readonly RegExp[] = [
  /\bpassword\b/i,
  /\bpasscode\b/i,
  /\bpin\b/i,
  /\bone[-\s]?time(?:\s+(?:password|code))?\b/i,
  /\botp\b/i,
  /\b2fa\b/i,
  /\bmfa\b/i,
  /\bverification\s+code\b/i,
  /\bsecurity\s+code\b/i,
  /\bcvv\b/i,
  /\bcvc\b/i,
  /\bcard\s+number\b/i,
  /\bcredit\s+card\b/i,
  /\bdebit\s+card\b/i,
  /\bsocial\s+security\b/i,
  /\bssn\b/i,
  /\brouting\s+number\b/i,
  /\baccount\s+number\b/i,
  /\bapi\s+key\b/i,
  /\bsecret\b/i,
  /\btoken\b/i,
  /\bprivate\s+key\b/i,
  /\brecovery\s+phrase\b/i,
  /\bseed\s+phrase\b/i,
];

function targetText(entry: BrowserTextEntry): string {
  return [entry.role, entry.name].flatMap((part) => (part === undefined ? [] : [part])).join(" ");
}

export function browserSensitiveReason(entry: BrowserTextEntry): string | null {
  const target = targetText(entry);
  if (target.length === 0) return null;
  return sensitiveTargetPatterns.some((pattern) => pattern.test(target)) ? "password, code, payment, identity, or secret" : null;
}

export function browserEntryNeedsSensitiveAck(entry: BrowserTextEntry): boolean {
  return entry.sensitive !== true && browserSensitiveReason(entry) !== null;
}

export function browserSensitiveTarget(entry: BrowserTextEntry): string {
  const name = entry.name?.trim();
  if (name !== undefined && name.length > 0) return name;
  const role = entry.role?.trim();
  return role !== undefined && role.length > 0 ? role : "field";
}

export function browserSensitiveRefusal(entry: BrowserTextEntry, action: string): string {
  const reason = browserSensitiveReason(entry) ?? "private";
  return (
    `I did not ${action} because "${browserSensitiveTarget(entry)}" looks like a ${reason} field.\n\n` +
    `Re-run with sensitive: true only after the user explicitly approves entering that private value.`
  );
}

export function shouldRedactBrowserEntry(entry: BrowserTextEntry): boolean {
  return entry.sensitive === true || browserSensitiveReason(entry) !== null;
}

export function browserTextPreview(entry: BrowserTextEntry, max = 200): string {
  if (shouldRedactBrowserEntry(entry)) return "[sensitive text hidden]";
  return (entry.text ?? "").slice(0, max);
}
