import { expect, test } from '@grafana/plugin-e2e';

// Runs against the mock in tests/mock-splunk and against a real Splunk, see README.
const DASHBOARD = '/d/splunk-test';
const HOSTS = '| makeresults count=3 | streamstats count as n | eval host="sw-".n';

test.describe('dashboard', () => {
  test('expands a multi-value variable that was filled by Splunk', async ({ page }) => {
    await page.goto(`${DASHBOARD}?var-host=sw-1&var-host=sw-2`);
    const panel = page.getByTestId('data-testid Panel header Selected hosts');
    await expect(panel.getByText('sw-1', { exact: true })).toBeVisible();
    await expect(panel.getByText('sw-2', { exact: true })).toBeVisible();
    await expect(panel.getByText('sw-3', { exact: true })).toHaveCount(0);
  });

  test('shows the error message of Splunk', async ({ page }) => {
    await page.goto(DASHBOARD);
    const panel = page.getByTestId('data-testid Panel header Rejected search');
    // Grafana 12 also shows the message on hover, Grafana 13 only on click.
    await panel.getByTestId('data-testid Panel status error').click();
    await expect(page.getByText("Unknown search command 'nosuchcmd'.").first()).toBeVisible();
  });
});

test.describe('security', () => {
  test('keeps the values from the link of a dashboard inside their comparisons', async ({ page }) => {
    const searches: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/search/jobs')) {
        searches.push(new URLSearchParams(r.postData() ?? '').get('search') ?? '');
      }
    });
    // One variable with several values and one with a single value
    await page.goto(
      `${DASHBOARD}?var-host=${encodeURIComponent('a OR n=1')}&var-single=${encodeURIComponent('b OR n=2')}`
    );
    await expect.poll(() => searches.find((s) => s.includes('a OR n=1'))).toContain('host="a OR n=1"');
    await expect.poll(() => searches.find((s) => s.includes('b OR n=2'))).toContain('host="b OR n=2"');
  });

  test('lets viewers search, but not use the rest of the Splunk API', async ({ page, playwright, baseURL }) => {
    const login = `viewer-${Date.now()}`;
    const created = await page.request.post('/api/admin/users', { data: { login, name: login, password: login } });
    expect(created.ok()).toBe(true);
    const viewer = await playwright.request.newContext({ baseURL });
    expect((await viewer.post('/login', { data: { user: login, password: login } })).ok()).toBe(true);
    const splunk = '/api/datasources/proxy/uid/splunk-test/services';

    const form = { search: `${HOSTS} | table host`, output_mode: 'json' };
    expect((await viewer.post(`${splunk}/search/jobs`, { form })).status()).toBe(201);
    expect((await viewer.get(`${splunk}/authentication/users`)).status()).toBe(403);
    expect((await viewer.post(`${splunk}/receivers/simple`, { data: 'x' })).status()).toBe(403);
    await viewer.dispose();
  });
});

test.describe('explore', () => {
  test('shows raw events as logs and filters by a field', async ({ page }) => {
    const splunk = '/api/datasources/proxy/uid/splunk-test/services/receivers/simple';
    const now = new Date().toISOString();
    const written = await page.request.post(`${splunk}?index=main&sourcetype=plugin_test&host=sw-1`, {
      headers: { 'Content-Type': 'text/plain' },
      data: `${now} link down port=1/0/1 level=error\n${now} link up port=1/0/2 level=info`,
    });
    expect(written.ok()).toBe(true);

    const queries = [{ refId: 'A', queryText: 'index=main sourcetype=plugin_test' }];
    const panes = { a: { datasource: 'splunk-test', queries, range: { from: 'now-5m', to: 'now' } } };
    const down = page.getByText('link down').first();
    const up = page.getByText('link up').first();
    // Splunk needs a moment to index new events.
    await expect(async () => {
      await page.goto(`/explore?schemaVersion=1&panes=${encodeURIComponent(JSON.stringify(panes))}`);
      await expect(down).toBeVisible({ timeout: 5000 });
      await expect(up).toBeVisible({ timeout: 1000 });
    }).toPass();

    await down.click();
    // The details list the fields by name: host, index, level, port, ...
    await page
      .getByRole('button', { name: /^Filter for value/ })
      .nth(3)
      .click();
    await expect(page.locator('textarea[name="queryText"]')).toHaveValue(/\| search "port"="1\/0\/1"/);
    await expect(up).toHaveCount(0);
    await expect(down).toBeVisible();
  });
});

test.describe('query editor', () => {
  test('returns every column and removes the search job', async ({ panelEditPage, page }) => {
    const deleted = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/search/jobs/'));
    await panelEditPage.datasource.set('Splunk');
    await panelEditPage.setVisualization('Table');
    const editor = panelEditPage.getQueryEditorRow('A').locator('textarea[name="queryText"]');
    await editor.fill(`${HOSTS} | table host n`);
    await editor.press('Control+Enter');
    await expect(panelEditPage.panel.fieldNames).toContainText(['host', 'n']);
    await expect(panelEditPage.panel.data).toContainText(['sw-1', '1', 'sw-2', '2', 'sw-3', '3']);
    expect((await deleted).status()).toBe(200);
  });

  test('blocks a banned command with the default settings', async ({ panelEditPage }) => {
    await panelEditPage.datasource.set('Splunk');
    const row = panelEditPage.getQueryEditorRow('A');
    await row.locator('textarea[name="queryText"]').fill('search index=main | delete');
    await expect(row.getByText('The command "delete" is blocked')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
  });
});

test.describe('config editor', () => {
  test('connects with the provisioned settings', async ({ gotoDataSourceConfigPage, page }) => {
    await gotoDataSourceConfigPage('splunk-test');
    await expect(page.locator('#splunk-safe-mode')).toBeChecked();
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(page.getByText('Connected to Splunk')).toBeVisible();
  });

  test('reports a failed connection', async ({ createDataSourceConfigPage, page }) => {
    await createDataSourceConfigPage({ type: 'mnemosyne-splunk-datasource' });
    await page.getByPlaceholder('https://localhost:8089').fill('http://127.0.0.1:1');
    await page.getByRole('button', { name: 'Save & test' }).click();
    await expect(page.getByText('HTTP 502 Bad Gateway')).toBeVisible();
  });
});
