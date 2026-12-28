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
