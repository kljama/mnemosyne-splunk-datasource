import React, { useState } from 'react';
import { Alert, Button, InlineField, LinkButton, Stack, TextArea } from '@grafana/ui';

interface Props {
  id: string;
  label: string;
  value: string;
  rows?: number;
  placeholder?: string;
  /** Returns the reason why the search would be blocked, or null */
  check?: (spl: string) => string | null;
  onCommit: (spl: string) => void;
  /** Without it there is no "Run" button and changes are only passed on */
  onRun?: () => void;
}

const DOCS_URL = 'https://docs.splunk.com/Documentation/Splunk/latest/SearchReference/WhatsInThisManual';

/** Text area for SPL. Changes are passed on when the field loses focus, with Ctrl/Cmd+Enter and with "Run". */
export function SplEditor({ id, label, value, rows = 6, placeholder, check, onCommit, onRun }: Props) {
  const [text, setText] = useState(value);
  // Takes over a query that was changed elsewhere, e.g. by the filter buttons of a log line.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setText(value);
  }

  const blocked = text.trim() ? (check?.(text) ?? null) : null;

  const commit = (next: string) => {
    if (next !== value) {
      onCommit(next);
    }
  };
  const run = () => {
    commit(text);
    onRun?.();
  };

  return (
    <Stack direction="column" gap={1}>
      <InlineField label={label} labelWidth={16} grow>
        <TextArea
          id={id}
          name="queryText"
          value={text}
          rows={rows}
          placeholder={placeholder}
          onChange={(e) => setText(e.currentTarget.value)}
          onBlur={() => {
            if (text !== value) {
              run();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              run();
            }
          }}
        />
      </InlineField>

      {blocked && <Alert title={blocked} severity="error" />}

      <Stack direction="row" gap={1}>
        {/* Keeps the focus in the text area, otherwise blur and click would both run the query. */}
        {onRun && (
          <Button
            icon="play"
            onMouseDown={(e) => e.preventDefault()}
            onClick={run}
            disabled={!text.trim() || Boolean(blocked)}
          >
            Run
          </Button>
        )}
        <Button
          variant="secondary"
          icon="trash-alt"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setText('');
            commit('');
            onRun?.();
          }}
        >
          Clear
        </Button>
        <LinkButton variant="secondary" icon="book" href={DOCS_URL} target="_blank" rel="noreferrer">
          SPL Docs
        </LinkButton>
      </Stack>
    </Stack>
  );
}
