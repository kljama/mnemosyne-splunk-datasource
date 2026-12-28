import { createDataFrame, DataFrame, FieldType, QueryResultMetaNotice } from '@grafana/data';
import type { SearchResult, SplunkField, SplunkRow } from './splunkClient';

// Always text, even if every value looks like a number.
const TEXT_FIELDS = new Set(['_raw', 'message', 'host', 'source', 'sourcetype', 'index', 'splunk_server']);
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

export function toDataFrame(refId: string, result: SearchResult): DataFrame {
  const { rows, totalRows, messages } = result;

  const fields = visibleColumns(result.fields, rows).map(({ source, name, type }) => {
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
  if (totalRows > rows.length) {
    notices.push({
      severity: 'warning',
      text: `Showing the first ${rows.length} of ${totalRows} rows. The limit is "Max rows" in the data source settings.`,
    });
  }

  return createDataFrame({ refId, fields, meta: notices.length ? { notices } : undefined });
}
