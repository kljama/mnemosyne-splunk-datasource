import { FieldType } from '@grafana/data';
import { toDataFrame } from './frames';
import type { SearchResult } from './splunkClient';

const result = (partial: Partial<SearchResult>): SearchResult => ({
  fields: [],
  rows: [],
  totalRows: partial.rows?.length ?? 0,
  messages: [],
  ...partial,
});
const columns = (r: Partial<SearchResult>) =>
  toDataFrame('A', result(r)).fields.map((f) => [f.name, f.type, [...f.values]]);
const names = (...list: string[]) => list.map((name) => ({ name }));

describe('toDataFrame', () => {
  it('keeps all columns of a stats search and does not invent a time', () => {
    expect(
      columns({ fields: names('host', 'count', 'a'), rows: [{ host: 'sw-0', count: '3', a: '1.5' }, { host: 'sw-1' }] })
    ).toEqual([
      ['host', FieldType.string, ['sw-0', 'sw-1']],
      ['count', FieldType.number, [3, null]],
      ['a', FieldType.number, [1.5, null]],
    ]);
  });

  it('returns a timechart as time series without internal fields', () => {
    expect(
      columns({
        fields: names('_time', 'sw-0', '_span'),
        rows: [{ _time: '2026-12-27T21:00:00.000+00:00', 'sw-0': '0', _span: '3600' }],
      })
    ).toEqual([
      ['time', FieldType.time, [Date.UTC(2026, 11, 27, 21)]],
      ['sw-0', FieldType.number, [0]],
    ]);
  });

  it('names _raw "message" unless the search returns a message itself', () => {
    expect(columns({ fields: names('_raw', '_cd'), rows: [{ _raw: '1', _cd: '0:1' }] })).toEqual([
      ['message', FieldType.string, ['1']],
    ]);
    expect(columns({ fields: names('_raw', 'message'), rows: [{ _raw: 'r', message: 'm' }] })).toEqual([
      ['_raw', FieldType.string, ['r']],
      ['message', FieldType.string, ['m']],
    ]);
  });

  it('keeps identifiers and mixed columns as text', () => {
    expect(
      columns({
        fields: [...names('id', 'big', 'mixed', 'host'), { name: 'typed', type: 'str' }],
        rows: [{ id: '007', big: '12345678901234567890', mixed: '1', host: '10', typed: '5' }, { mixed: 'x' }],
      })
    ).toEqual([
      ['id', FieldType.string, ['007', null]],
      ['big', FieldType.string, ['12345678901234567890', null]],
      ['mixed', FieldType.string, ['1', 'x']],
      ['host', FieldType.string, ['10', null]],
      ['typed', FieldType.string, ['5', null]],
    ]);
  });

  it('joins multi-value fields', () => {
    expect(columns({ fields: names('x'), rows: [{ x: ['a', 'b'] }] })).toEqual([['x', FieldType.string, ['a, b']]]);
  });

  it('shows warnings of Splunk and cut-off results as notices', () => {
    const frame = toDataFrame(
      'A',
      result({
        fields: names('x'),
        rows: [{ x: '1' }],
        totalRows: 5,
        messages: [
          { type: 'INFO', text: 'ignored' },
          { type: 'WARN', text: 'careful' },
        ],
      })
    );
    expect(frame.meta?.notices).toEqual([
      { severity: 'warning', text: 'careful' },
      { severity: 'warning', text: expect.stringContaining('first 1 of 5 rows') },
    ]);
  });

  it('returns an empty frame for a search without results', () => {
    expect(toDataFrame('A', result({}))).toMatchObject({ refId: 'A', length: 0, fields: [] });
  });
});
