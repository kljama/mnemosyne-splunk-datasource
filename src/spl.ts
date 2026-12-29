import type { ScopedVars } from '@grafana/data';
import type { TemplateSrv } from '@grafana/runtime';

// Separates parts that are already finished, see interpolateSpl.
const MARK = '\u0000';

/** Escapes quotes and backslashes, so that a value cannot end the SPL string it is placed in. */
function escapeValue(value: unknown): string {
  return String(value ?? '')
    .replaceAll(MARK, '')
    .replace(/(["\\])/g, '\\$1');
}

function quote(value: unknown): string {
  return `"${escapeValue(value)}"`;
}

/** Used for variables outside of a text or a comparison, e.g. `search index=main $terms`. */
function formatDefault(value: unknown): string {
  if (!Array.isArray(value)) {
    return escapeValue(value);
  }
  return value.length === 1 ? quote(value[0]) : `(${value.map(quote).join(' OR ')})`;
}

// Everything in which a value must stay a value. One expression for all, so that nothing is replaced inside a text.
const VALUE_POSITION = new RegExp(
  [
    // field IN ($var)
    /\bIN\s*\(\s*(?<list>\$\w+|\$\{\w+\})\s*\)/,
    // field=$var, field!="prefix $var*", "field name">$var
    /(?<![\w.:{}@$-])(?<field>[\w.:{}@-]+|"(?:[^"\\$]|\\.)*")\s*(?<operator>==|!?=|[<>]=?)\s*(?<operand>"(?:[^"\\]|\\.)*"|[^\s"()|,[\]]+)/,
    // "text with $var"
    /(?<text>"(?:[^"\\]|\\.)*")/,
  ]
    .map((r) => r.source)
    .join('|'),
  'gi'
);
// Needs no quotes. Numbers, spans and field names keep their meaning in commands such as `eval` that way.
const PLAIN_VALUE = /^[\w.:/*@%+-]+$/;

/**
 * Replaces Grafana variables in SPL.
 *
 * Values can come from the URL of a dashboard, so they must not be able to add anything to the search. Splunk also
 * rejects `host=("a" OR "b")`, so a variable with several values repeats the comparison or text for each of them:
 *   host="$host*"     ->  (host="a*" OR host="b*")
 *   host!=$host       ->  (host!="a" AND host!="b")
 *   host IN ($host)   ->  host IN ("a", "b")
 *   "link $state"     ->  ("link up" OR "link down")
 *   $terms            ->  ("a" OR "b")
 * Explicit formats such as `${host:regex}` are left to Grafana.
 */
export function interpolateSpl(text: string, scopedVars: ScopedVars, templateSrv: TemplateSrv): string {
  // Finished parts are parked, so that a value which contains a `$` is not interpolated a second time.
  const parked: string[] = [];
  const park = (value: string) => `${MARK}${parked.push(value) - 1}${MARK}`;

  /** Fills in a text, once for each value of a multi-value variable. Null if it has no variable for us. */
  const fill = (template: string): { values: string[]; isList: boolean } | null => {
    let found = false;
    let isList = false;
    let items: unknown[] = [undefined];
    templateSrv.replace(template, scopedVars, (value: unknown) => {
      found = true;
      isList = isList || Array.isArray(value);
      if (Array.isArray(value) && value.length > 1) {
        if (items.length > 1 && String(items) !== String(value)) {
          throw new Error(`Only one variable with several values can be used in ${template}`);
        }
        items = value;
      }
      return '';
    });
    const values = items.map((item) =>
      templateSrv.replace(template, scopedVars, (value: unknown) =>
        escapeValue(Array.isArray(value) ? (value.length > 1 ? item : value[0]) : value)
      )
    );
    return found ? { values, isList } : null;
  };

  const expanded = text.replace(VALUE_POSITION, (match, ...args) => {
    const { list, field, operator, operand, text: literal } = args.at(-1) as Record<string, string | undefined>;
    if (list) {
      const items = templateSrv.replace(list, scopedVars, (value: unknown) =>
        (Array.isArray(value) ? value : [value]).map(quote).join(', ')
      );
      return park(`IN (${items})`);
    }
    const target = operand ?? literal ?? '';
    const isText = target.startsWith('"');
    const filled = target.includes('$') ? fill(isText ? target.slice(1, -1) : target) : null;
    if (!filled) {
      return match;
    }
    const { values, isList } = filled;
    const terms = values.map((value) => {
      const plain = !isText && !isList && PLAIN_VALUE.test(value);
      return `${field ?? ''}${operator ?? ''}${plain ? value : `"${value}"`}`;
    });
    return park(terms.length === 1 ? terms[0] : `(${terms.join(operator === '!=' ? ' AND ' : ' OR ')})`);
  });

  return templateSrv
    .replace(expanded, scopedVars, formatDefault)
    .replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'), (_match, index: string) => parked[Number(index)]);
}

/**
 * Splunk's REST API needs a command at the start, unlike the search bar in Splunk Web. Adds `search` to queries that
 * start with a term such as `index=main`. A leading plain word could be a command, so it stays untouched.
 */
export function ensureSearchCommand(spl: string): string {
  const text = spl.trim();
  return /^(?:\||`|[a-z]+(?:\s+(?![\s!=<>])|\||$))/i.test(text) && !/^NOT\s/.test(text) ? text : `search ${text}`;
}

/** Narrows a search to the results with this value, or to all others. Field names need quotes if they have spaces. */
export function addFilter(spl: string, field: string, value: string, exclude = false): string {
  const filter = `| search ${exclude ? 'NOT ' : ''}${quote(field)}=${quote(value)}`;
  return spl.includes(filter) ? spl : `${spl.trim()}\n${filter}`;
}
