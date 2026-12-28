import React from 'react';
import type { DataSource } from '../datasource';
import type { SplunkQuery } from '../types';
import { SplEditor } from './SplEditor';

interface Props {
  datasource?: DataSource;
  /** A new variable starts with an empty string */
  query: SplunkQuery | string;
  onChange: (query: SplunkQuery, definition: string) => void;
}

export function VariableQueryEditor({ datasource, query, onChange }: Props) {
  const current: SplunkQuery = typeof query === 'string' ? { refId: 'variable', queryText: query } : query;
  return (
    <SplEditor
      id="splunk-variable-query"
      label="SPL (variable)"
      value={current.queryText ?? ''}
      rows={5}
      placeholder="index=main | stats count by host"
      check={(spl) => datasource?.checkGuardrails(spl) ?? null}
      // Grafana runs the query itself: 12 when the definition changes, 13 with its own "Run query" button.
      onCommit={(queryText) => onChange({ ...current, queryText }, queryText)}
    />
  );
}
