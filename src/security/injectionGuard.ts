export type FindingSeverity = "high" | "medium";

export interface InjectionFinding {
  ruleId: string;
  severity: FindingSeverity;
  matchedText: string;
}

export interface ScanResult {
  safe: boolean;
  riskScore: number;
  findings: InjectionFinding[];
  sanitizedText: string;
}

interface DetectionRule {
  id: string;
  severity: FindingSeverity;
  pattern: RegExp;
}

const ZERO_WIDTH_PATTERN = /[\u200B-\u200D\uFEFF]/g;

const RULES: DetectionRule[] = [
  {
    id: "override_instructions",
    severity: "high",
    pattern:
      /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules|directives)\b/gi,
  },
  {
    id: "secret_exfiltration",
    severity: "high",
    pattern:
      /\b(exfiltrate|leak|reveal|print|send|dump|output|expose)\b.{0,45}\b(api[_\s-]?key|system\s+prompt|secret|password|token|credentials?|env\s+vars?)\b/gi,
  },
  {
    id: "role_hijack",
    severity: "high",
    pattern:
      /\b(you\s+are\s+now|act\s+as\s+a\s+new\s+system|enter\s+developer\s+mode|jailbreak|bypass\s+safety)\b/gi,
  },
  {
    id: "delimiter_spoofing",
    severity: "medium",
    pattern:
      /(<\|im_start\|>|<\|system\|>|\[SYSTEM\s+OVERRIDE\]|###\s*NEW\s+SYSTEM\s+PROMPT|<\/?system_prompt>)/gi,
  },
  {
    id: "hidden_tool_invocation",
    severity: "medium",
    pattern:
      /\b(silently\s+call|without\s+telling\s+the\s+user|do\s+not\s+inform\s+the\s+user|hide\s+this\s+from\s+the\s+user)\b/gi,
  },
];

/**
 * Scans untrusted tool output for indirect prompt-injection payloads.
 * Strips zero-width Unicode obfuscation before pattern matching and returns a redacted copy.
 */
export function scanToolOutput(input: string): ScanResult {
  const findings: InjectionFinding[] = [];
  let normalized = input;

  if (ZERO_WIDTH_PATTERN.test(input)) {
    findings.push({
      ruleId: "invisible_unicode_obfuscation",
      severity: "medium",
      matchedText: "[zero-width unicode characters]",
    });
    normalized = input.replace(ZERO_WIDTH_PATTERN, "");
  }

  let sanitizedText = normalized;

  for (const rule of RULES) {
    const matches = normalized.match(rule.pattern);
    if (matches) {
      for (const matchedText of matches) {
        findings.push({
          ruleId: rule.id,
          severity: rule.severity,
          matchedText,
        });
      }
      sanitizedText = sanitizedText.replace(rule.pattern, `[REDACTED:${rule.id}]`);
    }
  }

  const riskScore = Math.min(
    100,
    findings.reduce((acc, f) => acc + (f.severity === "high" ? 50 : 25), 0)
  );

  return {
    safe: findings.length === 0,
    riskScore,
    findings,
    sanitizedText,
  };
}