import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../src/config.js';
import {
  buildDigestScript,
  buildSummaryPrompt,
  summarizeText,
  synthesizeSpeech,
} from '../src/services/ai-voice.js';

// The ai-voice helpers only read the AI config fields, so a partial cast is fine.
function cfg(over: Partial<Config> = {}): Config {
  return {
    ANTHROPIC_API_KEY: 'sk-ant',
    ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
    TTS_API_KEY: 'sk-tts',
    TTS_BASE_URL: 'https://api.openai.com/v1',
    TTS_MODEL: 'tts-1',
    TTS_VOICE: 'alloy',
    ...over,
  } as Config;
}

describe('buildSummaryPrompt', () => {
  it('includes the subject and body, capped', () => {
    const prompt = buildSummaryPrompt({ subject: 'Weekly AI', text: 'x'.repeat(9000) });
    expect(prompt).toContain('Subject: Weekly AI');
    expect(prompt).toContain('read aloud');
    // Body is capped at 8000 chars (+ the framing text around it).
    expect(prompt.length).toBeLessThan(8000 + 600);
  });

  it('falls back when there is no body', () => {
    expect(buildSummaryPrompt({ subject: 'Hi', text: '   ' })).toContain(
      'summarize from the subject',
    );
  });
});

describe('buildDigestScript', () => {
  it('greets when there is nothing to read', () => {
    expect(buildDigestScript([])).toContain('all caught up');
  });

  it('numbers each issue with sender, subject, and summary', () => {
    const script = buildDigestScript([
      { senderName: 'Stratechery', subject: 'Aggregation', summary: 'Platforms win.' },
      { senderName: 'Money Stuff', subject: 'Banks', summary: 'Funny finance.' },
    ]);
    expect(script).toContain('2 newsletters');
    expect(script).toContain('1. From Stratechery: Aggregation. Platforms win.');
    expect(script).toContain('2. From Money Stuff: Banks. Funny finance.');
  });
});

describe('summarizeText', () => {
  it('posts to the Anthropic API and returns the trimmed summary', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ content: [{ text: '  Platforms win.  ' }] }),
    })) as unknown as typeof fetch;

    const out = await summarizeText({ config: cfg(), fetchImpl }, { subject: 'S', text: 'B' });
    expect(out).toBe('Platforms win.');
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant');
    expect(JSON.parse(init.body as string).model).toBe('claude-haiku-4-5-20251001');
  });
});

describe('synthesizeSpeech', () => {
  it('posts to the TTS endpoint and returns an audio buffer', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new TextEncoder().encode('mp3-bytes').buffer,
    })) as unknown as typeof fetch;

    const out = await synthesizeSpeech({ config: cfg(), fetchImpl }, 'hello');
    expect(out.contentType).toBe('audio/mpeg');
    expect(out.audio.toString()).toBe('mp3-bytes');
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/audio/speech');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-tts');
    const body = JSON.parse(init.body as string);
    expect(body.voice).toBe('alloy');
    expect(body.input).toBe('hello');
  });
});
