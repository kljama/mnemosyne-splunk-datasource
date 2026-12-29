import type { TemplateSrv } from '@grafana/runtime';
import { addFilter, ensureSearchCommand, interpolateSpl } from './spl';

const variables: Record<string, unknown> = {
  host: ['sw-0', 'sw-1'],
  one: ['sw-0'],
  device: 'sw',
  evil: 'x" | delete | eval a="',
  dollar: ['$device', 'b'],
};

/** Calls the formatter like Grafana does: with the raw value, unless the variable has its own format. */
const templateSrv = {
  replace: (text: string, _scopedVars: unknown, format: (value: unknown) => string) =>
    text.replace(/\$(\w+)|\$\{(\w+)(?::(\w+))?\}/g, (match, plain, braced, fmt) => {
      const value = variables[plain ?? braced];
      if (value === undefined) {
        return match;
      }
      return fmt ? `<${fmt}>` : format(value);
    }),
} as unknown as TemplateSrv;

const interpolate = (text: string) => interpolateSpl(text, {}, templateSrv);

describe('interpolateSpl', () => {
  it.each([
    // Single values
    ['host="$device*"', 'host="sw*"'],
    ['host=$device', 'host=sw'],
    ['regex _raw="(^|[^0-9/])$device([^0-9/]|$)"', 'regex _raw="(^|[^0-9/])sw([^0-9/]|$)"'],
    // Several values
    ['index=main host=$host', 'index=main (host="sw-0" OR host="sw-1")'],
    ['host="$host"', '(host="sw-0" OR host="sw-1")'],
    ['host="${host}*"', '(host="sw-0*" OR host="sw-1*")'],
    ['host=$host*', '(host="sw-0*" OR host="sw-1*")'],
    ['host!=$host', '(host!="sw-0" AND host!="sw-1")'],
    ['host IN ($host)', 'host IN ("sw-0", "sw-1")'],
    ['host in (${host}) x=1', 'host IN ("sw-0", "sw-1") x=1'],
    ['index=main $host', 'index=main ("sw-0" OR "sw-1")'],
    // A multi-value variable with one selected value
    ['host="$one"', 'host="sw-0"'],
    ['host=$one', 'host="sw-0"'],
    // Left to Grafana or unknown
    ['host IN (${host:csv})', 'host IN (<csv>)'],
    ['host=$unknown', 'host=$unknown'],
    // Values are not interpolated again
    ['host=$dollar', '(host="$device" OR host="b")'],
  ])('%s -> %s', (text, expected) => {
    expect(interpolate(text)).toBe(expected);
  });

  it('does not let a value leave its string', () => {
    expect(interpolate('host="$evil"')).toBe('host="x\\" | delete | eval a=\\""');
  });
});

describe('addFilter', () => {
  it('adds a filter, but not twice', () => {
    const once = addFilter('index=main ', 'http status', 'say "hi"');
    expect(once).toBe('index=main\n| search "http status"="say \\"hi\\""');
    expect(addFilter(once, 'http status', 'say "hi"')).toBe(once);
  });

  it('keeps events without the field when it excludes a value', () => {
    expect(addFilter('index=main', 'port', '1', true)).toBe('index=main\n| search NOT "port"="1"');
  });
});

describe('ensureSearchCommand', () => {
  it.each([
    ['index=main | head 1', 'search index=main | head 1'],
    ['(index=main)', 'search (index=main)'],
    ['"some text"', 'search "some text"'],
    ['NOT host=a', 'search NOT host=a'],
    ['  search index=main', 'search index=main'],
    ['| makeresults', '| makeresults'],
    ['`my_macro`', '`my_macro`'],
    ['makeresults count=1', 'makeresults count=1'],
  ])('%s -> %s', (spl, expected) => {
    expect(ensureSearchCommand(spl)).toBe(expected);
  });
});
