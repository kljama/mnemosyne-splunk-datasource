import type { TemplateSrv } from '@grafana/runtime';
import { addFilter, ensureSearchCommand, interpolateSpl } from './spl';

const variables: Record<string, unknown> = {
  host: ['sw-0', 'sw-1'],
  one: ['sw-0'],
  device: 'sw',
  evil: 'x" | delete | eval a="',
  dollar: ['$device', 'b'],
  state: ['up', 'down'],
  span: '5m',
  link: 'x | outputcsv stolen',
  links: ['a', ' index=secret '],
  mark: '\u00000\u0000',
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
    ['"link $one"', '"link sw-0"'],
    ['"link $state"', '("link up" OR "link down")'],
    ['"$state $state"', '("up up" OR "down down")'],
    ['msg="$state on $one"', '(msg="up on sw-0" OR msg="down on sw-0")'],
    // Numbers, spans and field names stay as they are
    ['timechart span=$span count', 'timechart span=5m count'],
    ['where a==$device', 'where a==sw'],
    ['where a>=$span', 'where a>=5m'],
    // Left to Grafana or unknown
    ['host IN (${host:csv})', 'host IN (<csv>)'],
    ['host=$unknown', 'host=$unknown'],
    // Values are not interpolated again
    ['host=$dollar', '(host="$device" OR host="b")'],
  ])('%s -> %s', (text, expected) => {
    expect(interpolate(text)).toBe(expected);
  });

  // Anyone can put values into the link to a dashboard, e.g. ?var-host=x | outputcsv stolen
  it.each([
    ['host="$evil"', 'host="x\\" | delete | eval a=\\""'],
    ['host=$link', 'host="x | outputcsv stolen"'],
    ['host=$link*', 'host="x | outputcsv stolen*"'],
    ['"http status"=$link', '"http status"="x | outputcsv stolen"'],
    ['where n>$link', 'where n>"x | outputcsv stolen"'],
    ['"$links"', '("a" OR " index=secret ")'],
    ['search "say host=$links"', 'search ("say host=a" OR "say host= index=secret ")'],
    ['host=$links "$mark"', '(host="a" OR host=" index=secret ") "0"'],
  ])('keeps a value in its place: %s', (text, expected) => {
    expect(interpolate(text)).toBe(expected);
  });

  it('rejects two variables with several values in one text', () => {
    expect(() => interpolate('msg="$host $state"')).toThrow('Only one variable with several values');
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
    ['index = main', 'search index = main'],
    ['host != a', 'search host != a'],
    ['| makeresults', '| makeresults'],
    ['makeresults| head 1', 'makeresults| head 1'],
    ['`my_macro`', '`my_macro`'],
    ['makeresults count=1', 'makeresults count=1'],
  ])('%s -> %s', (spl, expected) => {
    expect(ensureSearchCommand(spl)).toBe(expected);
  });
});
