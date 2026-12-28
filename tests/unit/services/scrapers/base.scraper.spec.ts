import { describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { performLoginWithSelectors, type LoginSelectors } from '../../../../server/src/services/scrapers/base.scraper';

const selectors: LoginSelectors = {
  usernameInput: '#user',
  passwordInput: '#pass',
  submitButton: '#submit',
  successIndicator: '#account',
};
const PASSWORD = 'invented-pw-7Qx';

function makePage({ passwordField, passwordFillError }: {
  passwordField: boolean;
  passwordFillError?: Error;
}) {
  const passwordHandle = {
    fill: vi.fn(() => (passwordFillError ? Promise.reject(passwordFillError) : Promise.resolve())),
    click: vi.fn(),
  };
  const usernameHandle = { fill: vi.fn().mockResolvedValue(undefined), click: vi.fn() };
  const submitHandle = { click: vi.fn().mockResolvedValue(undefined) };
  const page = {
    goto: vi.fn().mockResolvedValue(undefined),
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    $: vi.fn(async (sel: string) => {
      if (sel === selectors.usernameInput) return usernameHandle;
      if (sel === selectors.passwordInput) return passwordField ? passwordHandle : null;
      if (sel === selectors.submitButton) return submitHandle;
      return null;
    }),
  } as unknown as Page;
  return { page, passwordHandle };
}

describe('performLoginWithSelectors', () => {
  it('does not leak the password when filling the password field fails', async () => {
    const playwrightError = new Error(`locator.fill: Timeout 5000ms exceeded.\nCall log: fill("${PASSWORD}")`);
    const { page } = makePage({ passwordField: true, passwordFillError: playwrightError });
    const checkLoginStatus = vi.fn().mockResolvedValue(false);

    const err = await performLoginWithSelectors(page, 'https://example.test/login', selectors, checkLoginStatus, 'user@example.test', PASSWORD)
      .catch((e: unknown) => e as Error);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('Could not fill the password field');
    expect((err as Error).message).not.toContain(PASSWORD);
    expect(JSON.stringify(err)).not.toContain(PASSWORD);
  });

  it('returns true when login succeeds', async () => {
    const { page, passwordHandle } = makePage({ passwordField: true });
    const checkLoginStatus = vi.fn()
      .mockResolvedValueOnce(false) // already logged in?
      .mockResolvedValue(true); // poll after submit

    await expect(
      performLoginWithSelectors(page, 'https://example.test/login', selectors, checkLoginStatus, 'user@example.test', PASSWORD)
    ).resolves.toBe(true);
    expect(passwordHandle.fill).toHaveBeenCalledWith(PASSWORD);
  });

  it('returns false when the password field is missing', async () => {
    const { page } = makePage({ passwordField: false });
    const checkLoginStatus = vi.fn().mockResolvedValue(false);

    await expect(
      performLoginWithSelectors(page, 'https://example.test/login', selectors, checkLoginStatus, 'user@example.test', PASSWORD)
    ).resolves.toBe(false);
  });
});
