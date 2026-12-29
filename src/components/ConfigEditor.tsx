import React from 'react';
import type { DataSourcePluginOptionsEditorProps } from '@grafana/data';
import {
  Button,
  DataSourceHttpSettings,
  FieldSet,
  InlineField,
  InlineFieldRow,
  Input,
  SecretInput,
  Switch,
  TextArea,
} from '@grafana/ui';
import { DEFAULT_SETTINGS, hasCustomBannedCommands, resolveSettings } from '../settings';
import type { SplunkDataSourceOptions, SplunkSecureJsonData } from '../types';

type Props = DataSourcePluginOptionsEditorProps<SplunkDataSourceOptions, SplunkSecureJsonData>;
type NumberKey = 'maxRangeSeconds' | 'maxRows' | 'pageSize' | 'pollIntervalMs' | 'maxPolls' | 'requestTimeoutMs';

const DEFAULT_HEADER_NAME = 'Authorization';

const LIMITS: Array<{ key: NumberKey; label: string; tooltip: string; min: number }> = [
  { key: 'maxRangeSeconds', label: 'Max time range (s)', tooltip: 'Used in safe mode. 0 = no limit.', min: 0 },
  { key: 'maxRows', label: 'Max rows', tooltip: 'Rows returned per query. 0 = no limit.', min: 0 },
  { key: 'pageSize', label: 'Page size', tooltip: 'Rows fetched per request, at most 5000.', min: 1 },
  {
    key: 'pollIntervalMs',
    label: 'Poll interval (ms)',
    tooltip: 'Longest time between two job status checks.',
    min: 100,
  },
  {
    key: 'maxPolls',
    label: 'Max polls',
    tooltip: 'Max polls × poll interval is the longest wait for a search.',
    min: 1,
  },
  { key: 'requestTimeoutMs', label: 'Request timeout (ms)', tooltip: 'Limit per HTTP request. 0 = none.', min: 0 },
];

export function ConfigEditor({ options, onOptionsChange }: Props) {
  const { jsonData, secureJsonData, secureJsonFields } = options;
  const settings = resolveSettings(jsonData);
  const customList = hasCustomBannedCommands(jsonData);
  const headerName = jsonData.httpHeaderName1 ?? DEFAULT_HEADER_NAME;

  const update = (patch: Partial<SplunkDataSourceOptions>) =>
    onOptionsChange({ ...options, jsonData: { ...jsonData, ...patch } });

  const updateLimit = (key: NumberKey, text: string) => {
    const value = text.trim() === '' ? NaN : Number(text);
    // An empty field goes back to the default.
    update({ [key]: Number.isFinite(value) ? value : undefined });
  };

  return (
    <>
      <DataSourceHttpSettings
        defaultUrl="https://localhost:8089"
        dataSourceConfig={options}
        onChange={onOptionsChange}
      />

      <FieldSet label="Token (instead of basic auth)">
        <InlineFieldRow>
          <InlineField label="Header name" labelWidth={20}>
            <Input
              id="splunk-header-name"
              width={30}
              value={headerName}
              onChange={(e) => update({ httpHeaderName1: e.currentTarget.value })}
            />
          </InlineField>
          <InlineField label="Header value" labelWidth={20} tooltip='"Bearer <token>". Stored encrypted by Grafana.'>
            <SecretInput
              id="splunk-header-value"
              width={50}
              isConfigured={Boolean(secureJsonFields?.httpHeaderValue1)}
              value={secureJsonData?.httpHeaderValue1 ?? ''}
              placeholder="Bearer <token>"
              onChange={(e) =>
                onOptionsChange({
                  ...options,
                  // Grafana only sends the header if its name is saved too, also when it is the suggested one.
                  jsonData: { ...jsonData, httpHeaderName1: headerName },
                  secureJsonData: { ...secureJsonData, httpHeaderValue1: e.currentTarget.value },
                })
              }
              onReset={() =>
                onOptionsChange({
                  ...options,
                  secureJsonFields: { ...secureJsonFields, httpHeaderValue1: false },
                  secureJsonData: { ...secureJsonData, httpHeaderValue1: '' },
                })
              }
            />
          </InlineField>
        </InlineFieldRow>
      </FieldSet>

      <FieldSet label="Guardrails">
        <p>
          These checks run in the browser and prevent mistakes. To restrict what users can do, restrict the role of the
          Splunk user.
        </p>
        <InlineField label="Safe mode" labelWidth={26} tooltip="Enforces the maximum time range.">
          <Switch
            id="splunk-safe-mode"
            value={settings.safeMode}
            onChange={(e) => update({ safeMode: e.currentTarget.checked })}
          />
        </InlineField>
        {LIMITS.map(({ key, label, tooltip, min }) => (
          <InlineField key={key} label={label} labelWidth={26} tooltip={tooltip}>
            <Input
              // Applied on blur, so that the field can be emptied while typing.
              key={settings[key]}
              id={`splunk-${key}`}
              type="number"
              width={20}
              min={min}
              defaultValue={settings[key]}
              onBlur={(e) => updateLimit(key, e.currentTarget.value)}
            />
          </InlineField>
        ))}
      </FieldSet>

      <FieldSet label="Banned commands">
        <InlineField label="Allow all commands" labelWidth={26} tooltip="Turns this check off. Not recommended.">
          <Switch
            id="splunk-allow-dangerous"
            value={settings.allowDangerousCommands}
            onChange={(e) => update({ allowDangerousCommands: e.currentTarget.checked })}
          />
        </InlineField>
        <InlineField label="Use own list" labelWidth={26} tooltip="Replaces the default list.">
          <Switch
            id="splunk-own-list"
            value={customList}
            onChange={(e) =>
              update(
                e.currentTarget.checked
                  ? { overrideBannedCommands: true, bannedCommands: settings.bannedCommands }
                  : { overrideBannedCommands: false, bannedCommands: undefined }
              )
            }
          />
        </InlineField>
        <InlineField
          label="Banned commands"
          labelWidth={26}
          disabled={!customList}
          tooltip="One per line. A plain word matches the command of that name, anything else is a regular expression for the whole search."
        >
          <TextArea
            id="splunk-banned-commands"
            cols={40}
            rows={11}
            value={settings.bannedCommands}
            onChange={(e) => update({ overrideBannedCommands: true, bannedCommands: e.currentTarget.value })}
          />
        </InlineField>
        {customList && (
          <Button
            variant="secondary"
            onClick={() => update({ overrideBannedCommands: true, bannedCommands: DEFAULT_SETTINGS.bannedCommands })}
          >
            Copy the default list
          </Button>
        )}
      </FieldSet>
    </>
  );
}
