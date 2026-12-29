import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiRunner } from '../../../server/src/services/ai-runner.service.js';
import type { AiProvider } from '../../../server/src/services/ai-provider-transport.js';

const provider: AiProvider = {
  id: 'preferred', type: 'api', name: 'Preferred', enabled: true,
  endpoint: 'https://provider.example/v1', apiKey: 'synthetic-api-key', defaultModel: 'test-model',
};
const stream = (chunks: Uint8Array[]) => new Response(new ReadableStream({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk);
    controller.close();
  },
}));
const encode = (value: string) => new TextEncoder().encode(value);
const event = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}`;
const answer = event({ content: 'An ancestor' });

const execute = (runner: ReturnType<typeof createAiRunner>) =>
  runner.run({ provider, prompt: 'Find an ancestor', persist: false }).done;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AI runner', () => {
  it('decodes the same response split at each byte, including within UTF-8 and CRLF', async () => {
    const bytes = encode([
      ': comment', '', event({ reasoning_content: 'private reasoning' }), '',
      event({ content: 'Café ' }), '', event({ content: '🌳' }), '', 'data: [DONE]',
    ].join('\r\n'));
    const runner = createAiRunner();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    for (let split = 0; split <= bytes.length; split++) {
      fetch.mockResolvedValueOnce(stream([bytes.slice(0, split), bytes.slice(split)]));
      await expect(execute(runner)).resolves.toMatchObject({ output: 'Café 🌳', metadata: { success: true } });
    }
    expect(fetch).toHaveBeenCalledWith('https://provider.example/v1/chat/completions', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer synthetic-api-key' }),
      body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'Find an ancestor' }], stream: true }),
      redirect: 'error',
    }));
  });

  it('handles an unterminated content line and ends at the done marker', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(stream([encode(answer)]))
      .mockResolvedValueOnce(stream([encode(`${answer}\ndata: [DONE]\ndata: invalid\n`)]));
    vi.stubGlobal('fetch', fetch);
    const runner = createAiRunner();

    for (let run = 0; run < 2; run++) {
      await expect(execute(runner)).resolves.toMatchObject({ output: 'An ancestor', metadata: { success: true } });
    }
  });

  it('records a stream error, retains answer text received before it, and omits remote error details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream([
      encode(`${answer}\n\ndata: ${JSON.stringify({ error: { message: provider.apiKey } })}\n\n`),
    ])));
    const result = await execute(createAiRunner());

    expect(result).toMatchObject({ output: 'An ancestor', metadata: { success: false, error: expect.stringContaining('during streaming') } });
    expect(JSON.stringify(result)).not.toContain(provider.apiKey);
  });

  it.each([['17', 17], ['date', 23], [null, 60]] as const)(
    'resumes requests to the same endpoint after Retry-After %s', async (retryHeader, seconds) => {
      const now = Date.parse('2026-01-01T12:00:00Z');
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const until = new Date(now + seconds * 1000);
      const header = retryHeader === 'date' ? until.toUTCString() : retryHeader;
      const fetch = vi.fn()
        .mockResolvedValueOnce(new Response(provider.apiKey, { status: 429, headers: header ? { 'Retry-After': header } : {} }))
        .mockResolvedValueOnce(stream([encode(answer)]));
      vi.stubGlobal('fetch', fetch);
      const runner = createAiRunner();

      await expect(execute(runner)).resolves.toMatchObject({
        metadata: { success: false, error: expect.stringContaining(until.toISOString()) },
      });
      clock.mockReturnValue(until.getTime() - 1);
      await expect(execute(runner)).resolves.toMatchObject({ metadata: { success: false } });
      expect(fetch).toHaveBeenCalledOnce();
      clock.mockReturnValue(until.getTime());
      await expect(execute(runner)).resolves.toMatchObject({ output: 'An ancestor', metadata: { success: true } });
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );
});
