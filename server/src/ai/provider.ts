import { Config } from '../config.js';

export interface LLMMessage {
  role: 'system' | 'user';
  content: string;
}

export class AIProvider {
  private readonly cooldownUntil = new Map<string, number>();

  constructor(private readonly config: Config) {}

  hasExternalKey(): boolean {
    return Boolean(this.resolveTarget());
  }

  getProviderName(): string {
    return this.resolveTarget()?.provider ?? 'grounded-local';
  }

  private resolveTarget(): { provider: 'gemini' | 'groq' | 'openrouter' | 'openai'; key: string; model: string } | null {
    const pref = this.config.aiProvider.toLowerCase();
    if (pref === 'none' || pref === 'local') return null;

    if (
      (pref === 'gemini' || pref === 'auto') &&
      this.config.geminiApiKey &&
      !this.isCoolingDown('gemini')
    ) {
      return { provider: 'gemini', key: this.config.geminiApiKey, model: this.config.geminiModel };
    }
    if (
      (pref === 'groq' || pref === 'auto') &&
      this.config.groqApiKey &&
      !this.isCoolingDown('groq')
    ) {
      return { provider: 'groq', key: this.config.groqApiKey, model: this.config.groqModel };
    }
    if (
      (pref === 'openrouter' || pref === 'auto') &&
      this.config.openrouterApiKey &&
      !this.isCoolingDown('openrouter')
    ) {
      return {
        provider: 'openrouter',
        key: this.config.openrouterApiKey,
        model: this.config.openrouterModel,
      };
    }
    if (
      (pref === 'openai' || pref === 'auto') &&
      this.config.openaiApiKey &&
      !this.isCoolingDown('openai')
    ) {
      return { provider: 'openai', key: this.config.openaiApiKey, model: this.config.openaiModel };
    }
    return null;
  }

  private isCoolingDown(provider: string): boolean {
    const until = this.cooldownUntil.get(provider);
    if (!until) return false;
    if (Date.now() >= until) {
      this.cooldownUntil.delete(provider);
      return false;
    }
    return true;
  }

  private startCooldown(provider: string): void {
    this.cooldownUntil.set(provider, Date.now() + 60_000);
  }

  async complete(
    messages: LLMMessage[],
    options: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {}
  ): Promise<string | null> {
    const target = this.resolveTarget();
    if (!target) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4500);
    const temperature = options.temperature ?? 0.2;
    const maxTokens = options.maxTokens ?? 160;

    try {
      if (target.provider === 'gemini') {
        const systemParts = messages
          .filter((m) => m.role === 'system')
          .map((m) => ({ text: m.content }));
        const userParts = messages
          .filter((m) => m.role === 'user')
          .map((m) => ({ text: m.content }));

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          target.model
        )}:generateContent?key=${encodeURIComponent(target.key)}`;

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: systemParts.length > 0 ? { parts: systemParts } : undefined,
            contents: [{ role: 'user', parts: userParts }],
            generationConfig: {
              temperature,
              maxOutputTokens: maxTokens,
            },
          }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if (res.status === 429) this.startCooldown(target.provider);
          console.warn(`[ai] ${target.provider} (${target.model}) HTTP ${res.status}: ${errText.slice(0, 200)}`);
          return null;
        }
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        return text || null;
      }

      const endpoint =
        target.provider === 'groq'
          ? 'https://api.groq.com/openai/v1/chat/completions'
          : target.provider === 'openrouter'
            ? 'https://openrouter.ai/api/v1/chat/completions'
            : 'https://api.openai.com/v1/chat/completions';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${target.key}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: target.model,
          messages,
          temperature,
          max_tokens: maxTokens,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 429) this.startCooldown(target.provider);
        console.warn(`[ai] ${target.provider} (${target.model}) HTTP ${res.status}: ${errText.slice(0, 200)}`);
        return null;
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() || null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[ai] ${target.provider} (${target.model}) request failed: ${msg}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
