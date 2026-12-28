import React from 'react';
import type { QueryEditorProps } from '@grafana/data';
import type { DataSource } from '../datasource';
import type { SplunkDataSourceOptions, SplunkQuery } from '../types';
import { SplEditor } from './SplEditor';

type Props = QueryEditorProps<DataSource, SplunkQuery, SplunkDataSourceOptions>;

export function QueryEditor({ datasource, query, onChange, onRunQuery }: Props) {
  return (
    <SplEditor
      id={`splunk-query-${query.refId}`}
      label="SPL"
      value={query.queryText ?? ''}
      placeholder={'index=main sourcetype=syslog host="$host" | timechart count by host'}
      check={(spl) => datasource.checkGuardrails(spl)}
      onCommit={(queryText) => onChange({ ...query, queryText })}
      onRun={onRunQuery}
    />
  );
}
