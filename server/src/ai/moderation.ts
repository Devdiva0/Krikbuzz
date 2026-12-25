import { AIProvider } from './provider.js';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

const ABUSIVE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(f+[*u@]+c*k+|f+u+c+k+|fuk|sh+[*i1!]+t+|b+[*i1!]+t+c+h+|a+[*s$]+[*s$]+h+o+l+e+|b+a+s+t+a+r+d+|d+i+c+k+h+e+a+d+|c+u+n+t+|w+h+o+r+e+|s+l+u+t+|m+o+t+h+e+r+f+u+c+k|b+e+h+e+n+c+h+o+d|m+a+d+a+r+c+h+o+d|c+h+[uo]+[uo]+t+i+y+a+|bc)\b/i,
    reason: 'Profanity or verbal abuse is not allowed in fan chat',
  },
  {
    pattern:
      /\b(kill\s+yourself|kys|i\s+will\s+kill\s+you|die\s+in\s+hell|go\s+die|murder\s+you|bomb\s+the\s+stadium)\b/i,
    reason: 'Threats or violent harassment are blocked',
  },
  {
    pattern:
      /\b(n+i+g+g+e+r+|n+i+g+g+a+|f+a+g+g+o+t+|r+e+t+a+r+d+|k+i+k+e+|c+h+i+n+k+|p+a+k+i+)\b/i,
    reason: 'Hate speech or slurs are strictly prohibited',
  },
  {
    pattern:
      /\b((you|ur|u)\s+(are|r)?\s*(an?\s+)?(stupid|idiot|moron|trash|pathetic|loser|scum)|shut\s+up\s+(idiot|moron|loser))\b/i,
    reason: 'Personal harassment and insults are blocked',
  },
  {
    pattern: /(https?:\/\/\S*(free-money|crypto-giveaway|bet-guaranteed|scam|phishing)\S*)/i,
    reason: 'Suspicious spam or scam links are blocked',
  },
];

const COMPACT_ABUSIVE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(?:f+u+c+k+|b(?:e)?h+e+n+c+h+o+d+|c+h+[uo]+[uo]+t+i+y+a+|^bc$)/i,
    reason: 'Profanity or verbal abuse is not allowed in fan chat',
  },
];

function normalizeForCheck(text: string): string {
  return text
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactForCheck(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[^a-z]/g, '');
}

export async function moderateChatMessage(
  ai: AIProvider,
  text: string
): Promise<ModerationResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }

  const normalized = normalizeForCheck(trimmed);
  const compact = compactForCheck(trimmed);
  for (const rule of ABUSIVE_PATTERNS) {
    if (rule.pattern.test(trimmed) || rule.pattern.test(normalized)) {
      return { allowed: false, reason: rule.reason };
    }
  }
  for (const rule of COMPACT_ABUSIVE_PATTERNS) {
    if (rule.pattern.test(compact)) {
      return { allowed: false, reason: rule.reason };
    }
  }

  if (ai.hasExternalKey()) {
    const verdict = await ai.complete(
      [
        {
          role: 'system',
          content:
            'You are a strict live sports fan chat moderator. Reply ONLY with valid JSON: {"allowed": boolean, "reason": string}. Block hate speech, slurs, harassment, threats, explicit profanity, sexual abuse, or spam/scams. Allow normal enthusiastic cricket banter, rivalry teasing ("Kohli is unbeatable", "Australia will choke"), and emojis.',
        },
        {
          role: 'user',
          content: JSON.stringify({ message: trimmed }),
        },
      ],
      { temperature: 0, maxTokens: 60, timeoutMs: 3000 }
    );

    if (verdict) {
      try {
        const jsonMatch = /\{[\s\S]*\}/.exec(verdict);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
          if (parsed.allowed === false) {
            return {
              allowed: false,
              reason: parsed.reason || 'Message flagged as abusive by AI moderation',
            };
          }
        }
      } catch {
        // Ignore malformed AI JSON and keep rule-based check
      }
    }
  }

  return { allowed: true };
}
