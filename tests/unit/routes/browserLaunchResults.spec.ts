import { createServerApp } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserRouter } from '../../../server/src/routes/browser.routes.ts';
import { testRunnerRouter } from '../../../server/src/routes/test-runner.routes.ts';
import { browserService } from '../../../server/src/services/browser.service.ts';
import { testRunnerService } from '../../../server/src/services/test-runner.service.ts';

const app = createServerApp();
app.use('/api/browser', browserRouter);
app.use('/api/test-runner', testRunnerRouter);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('operation results with unsuccessful outcomes', () => {
  it('returns a successful response envelope with the failed browser launch result', async () => {
    const result = { success: false, message: 'Browser may still be starting...' };
    vi.spyOn(browserService, 'launchBrowser').mockResolvedValue(result as never);

    const response = await request(app).post('/api/browser/launch').expect(200);

    expect(response.body).toEqual({ success: true, data: result });
  });

  it('returns a successful response envelope when there is no test run to stop', async () => {
    vi.spyOn(testRunnerService, 'stopTests').mockReturnValue(false);

    const response = await request(app).post('/api/test-runner/stop').expect(200);

    expect(response.body).toEqual({ success: true, data: { stopped: false } });
  });
});
