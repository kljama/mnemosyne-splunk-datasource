import { createDataFrame, DataFrame, FieldType, QueryResultMetaNotice } from '@grafana/data';
import type { SearchResult, SplunkField, SplunkRow } from './splunkClient';

// Always text, even if every value looks like a number.
const TEXT_FIELDS = new Set(['_raw', 'message', 'host', 'source', 'sourcetype', 'index', 'splunk_server']);
// Added by Splunk to every raw event, without any use in a log view.
const NOISE_FIELDS = /^(?:date_\w+|punct|linecount|timestartpos|timeendpos|splunk_server_group)$/;
// No leading zeros: "007" is an identifier, not a number.
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

interface Column {
  source: string;
  name: string;
  type?: string;
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

function toText(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return Array.isArray(value) ? value.join(', ') : String(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value !== 'string' || !NUMBER.test(value)) {
    return null;
  }
  const n = Number(value);
  // Long integers such as IDs would silently change their last digits.
  return Number.isInteger(n) && !Number.isSafeInteger(n) ? null : n;
}

function toTime(value: unknown): number | null {
  const epochSeconds = toNumber(value);
  if (epochSeconds !== null) {
    return Math.round(epochSeconds * 1000);
  }
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : ms;
}

/** Converts a column only if that works for all of its values, otherwise returns null. */
function convertAll<T>(values: unknown[], convert: (value: unknown) => T | null): Array<T | null> | null {
  let found = false;
  const converted: Array<T | null> = [];
  for (const value of values) {
    const result = isEmpty(value) ? null : convert(value);
    if (result === null && !isEmpty(value)) {
      return null;
    }
    found = found || result !== null;
    converted.push(result);
  }
  return found ? converted : null;
}

/**
 * Picks the visible columns in Splunk's order. `_time` becomes `time` and `_raw` becomes `message`, unless the search
 * already returns a field of that name. Other fields with a leading underscore are internal, as in Splunk Web.
 */
export function visibleColumns(fields: SplunkField[], rows: SplunkRow[]): Column[] {
  const known = fields.length ? fields : [...new Set(rows.flatMap(Object.keys))].map((name) => ({ name }));
  const names = new Set(known.map((f) => f.name));
  const columns: Column[] = [];
  for (const field of known as SplunkField[]) {
    let name = field.name;
    if (name === '_time') {
      name = names.has('time') ? '_time' : 'time';
    } else if (name === '_raw') {
      name = names.has('message') ? '_raw' : 'message';
    } else if (name.startsWith('_')) {
      continue;
    }
    columns.push({ source: field.name, name, type: field.type });
  }
  return columns;
}

/**
 * Grafana takes the first time field and the first text field of a frame as time and content of a log line, so these
 * come first. The other columns are shown as the fields of the line.
 */
function logColumns(columns: Column[], rows: SplunkRow[]): Column[] {
  const first = ['_time', '_raw'].flatMap((source) => columns.filter((c) => c.source === source));
  const others = columns.filter(
    (c) => !first.includes(c) && !NOISE_FIELDS.test(c.source) && rows.some((row) => !isEmpty(row[c.source]))
  );
  return [...first, ...others];
}

export function toDataFrame(refId: string, result: SearchResult): DataFrame {
  const { rows, hasMore, messages, isReport } = result;

  const columns = visibleColumns(result.fields, rows);
  const isLogs = !isReport && ['_time', '_raw'].every((source) => columns.some((c) => c.source === source));

  const fields = (isLogs ? logColumns(columns, rows) : columns).map(({ source, name, type }) => {
    const values = rows.map((row) => row[source]);
    if (source === '_time') {
      const times = convertAll(values, toTime);
      if (times) {
        return { name, type: FieldType.time, values: times };
      }
    } else if (type !== 'str' && !TEXT_FIELDS.has(source)) {
      const numbers = convertAll(values, toNumber);
      if (numbers) {
        return { name, type: FieldType.number, values: numbers };
      }
    }
    return { name, type: FieldType.string, values: values.map(toText) };
  });

  const notices: QueryResultMetaNotice[] = messages
    .filter((m) => ['WARN', 'ERROR', 'FATAL'].includes(m.type))
    .map((m) => ({ severity: m.type === 'WARN' ? 'warning' : 'error', text: m.text }));
  if (hasMore) {
    notices.push({
      severity: 'warning',
      text: `Showing only the first ${rows.length} rows. The limit is "Max rows" in the data source settings.`,
    });
  }

  return createDataFrame({
    refId,
    fields,
    meta: {
      ...(isLogs && { preferredVisualisationType: 'logs' }),
      ...(notices.length > 0 && { notices }),
    },
  });
}
