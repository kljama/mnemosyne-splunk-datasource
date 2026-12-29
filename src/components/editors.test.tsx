import React, { useState } from 'react';
import type { DataSourceSettings } from '@grafana/data';
import { fireEvent, render, screen } from '@testing-library/react';
import { resolveSettings } from '../settings';
import type { SplunkDataSourceOptions, SplunkSecureJsonData } from '../types';
import { ConfigEditor } from './ConfigEditor';
import { SplEditor } from './SplEditor';

jest.mock('@grafana/ui', () => ({
  ...jest.requireActual('@grafana/ui'),
  // Belongs to Grafana and needs a running application
  DataSourceHttpSettings: () => null,
}));

type Options = DataSourceSettings<SplunkDataSourceOptions, SplunkSecureJsonData>;

function renderConfig(jsonData: SplunkDataSourceOptions = {}) {
  let current = { jsonData, secureJsonFields: {} } as Options;
  const Wrapper = () => {
    const [options, setOptions] = useState(current);
    current = options;
    return <ConfigEditor options={options} onOptionsChange={setOptions} />;
  };
  const { container } = render(<Wrapper />);
  const field = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;
  return { field, saved: () => current };
}

describe('ConfigEditor', () => {
  it('shows the settings that are enforced', () => {
    const { field } = renderConfig();
    const settings = resolveSettings({});
    expect(field('splunk-safe-mode').checked).toBe(settings.safeMode);
    expect(field('splunk-maxRows').value).toBe(String(settings.maxRows));
    expect(field('splunk-banned-commands').value).toBe(settings.bannedCommands);
  });

  it('saves the suggested header name together with the token', () => {
    const { field, saved } = renderConfig();
    fireEvent.change(field('splunk-header-value'), { target: { value: 'Bearer x' } });
    expect(saved().jsonData.httpHeaderName1).toBe('Authorization');
    expect(saved().secureJsonData?.httpHeaderValue1).toBe('Bearer x');
  });

  it('returns to the default when a number is cleared', () => {
    const { field, saved } = renderConfig({ maxRows: 50 });
    fireEvent.change(field('splunk-maxRows'), { target: { value: '' } });
    fireEvent.blur(field('splunk-maxRows'));
    expect(saved().jsonData.maxRows).toBeUndefined();
    expect(field('splunk-maxRows').value).toBe('2000');
  });

  it('switches between the default and an own list', () => {
    const { field, saved } = renderConfig();
    expect(field('splunk-banned-commands').disabled).toBe(true);
    fireEvent.click(field('splunk-own-list'));
    fireEvent.change(field('splunk-banned-commands'), { target: { value: 'dbxquery' } });
    expect(resolveSettings(saved().jsonData).bannedCommands).toBe('dbxquery');
    fireEvent.click(field('splunk-own-list'));
    expect(resolveSettings(saved().jsonData)).toEqual(resolveSettings({}));
  });
});

describe('SplEditor', () => {
  const setup = (value = 'search a') => {
    const onCommit = jest.fn();
    const onRun = jest.fn();
    const check = (spl: string) => (spl.includes('delete') ? 'blocked' : null);
    render(<SplEditor id="x" label="SPL" value={value} check={check} onCommit={onCommit} onRun={onRun} />);
    return { onCommit, onRun, input: screen.getByRole('textbox') };
  };

  it('runs on blur only after a change', () => {
    const { input, onCommit, onRun } = setup();
    fireEvent.blur(input);
    expect(onRun).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'search b' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith('search b');
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('takes over a query that was changed elsewhere', () => {
    const { rerender } = render(<SplEditor id="x" label="SPL" value="search a" onCommit={jest.fn()} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'half typed' } });
    rerender(<SplEditor id="x" label="SPL" value="search b" onCommit={jest.fn()} />);
    expect(screen.getByRole('textbox')).toHaveValue('search b');
  });

  it('commits the current text before running it', () => {
    const { input, onCommit, onRun } = setup();
    fireEvent.change(input, { target: { value: 'search b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(onCommit.mock.invocationCallOrder[0]).toBeLessThan(onRun.mock.invocationCallOrder[0]);
  });

  it('has no "Run" button if Grafana runs the query itself', () => {
    render(<SplEditor id="x" label="SPL" value="search a" onCommit={jest.fn()} />);
    expect(screen.queryByRole('button', { name: 'Run' })).not.toBeInTheDocument();
  });

  it('explains why a query is blocked', () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: 'search a | delete' } });
    expect(screen.getByText('blocked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled();
  });
});
