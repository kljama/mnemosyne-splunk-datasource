import type { ScopedVars } from '@grafana/data';
import type { TemplateSrv } from '@grafana/runtime';

/** Escapes quotes and backslashes, so that a value cannot end the SPL string it is placed in. */
function escapeValue(value: unknown): string {
  return String(value ?? '').replace(/(["\\])/g, '\\$1');
}

function quote(value: unknown): string {
  return `"${escapeValue(value)}"`;
}

/** Used for variables outside of a comparison, e.g. `search index=main $terms`. */
function formatDefault(value: unknown): string {
  if (!Array.isArray(value)) {
    return escapeValue(value);
  }
  return value.length === 1 ? quote(value[0]) : `(${value.map(quote).join(' OR ')})`;
}

// field=$var, field!="prefix $var*"
const COMPARISON = /(?<![\w.:{}@$-])([\w.:{}@-]+)\s*(!?=)\s*("(?:[^"\\]|\\.)*"|[^\s"()|,[\]]+)/g;
// field IN ($var)
const IN_LIST = /\bIN\s*\(\s*(\$\w+|\$\{\w+\})\s*\)/gi;

/**
 * Replaces Grafana variables in SPL.
 *
 * Splunk rejects `host=("a" OR "b")`, so a multi-value variable in a comparison repeats the comparison for each value:
 *   host="$host*"     ->  (host="a*" OR host="b*")
 *   host!=$host       ->  (host!="a" AND host!="b")
 *   host IN ($host)   ->  host IN ("a", "b")
 *   $terms            ->  ("a" OR "b")
 * Single values are only escaped. Explicit formats such as `${host:regex}` are left to Grafana.
 */
export function interpolateSpl(text: string, scopedVars: ScopedVars, templateSrv: TemplateSrv): string {
  // Finished parts are parked, so that a value which contains a `$` is not interpolated a second time.
  const parked: string[] = [];
  const park = (value: string) => `\u0000${parked.push(value) - 1}\u0000`;

  const expanded = text
    .replace(IN_LIST, (_match, variable: string) => {
      const list = templateSrv.replace(variable, scopedVars, (value: unknown) =>
        (Array.isArray(value) ? value : [value]).map(quote).join(', ')
      );
      return park(`IN (${list})`);
    })
    .replace(COMPARISON, (match, field: string, operator: string, operand: string) => {
      if (!operand.includes('$')) {
        return match;
      }
      const lists: unknown[][] = [];
      templateSrv.replace(operand, scopedVars, (value: unknown) => {
        if (Array.isArray(value)) {
          lists.push(value);
        }
        return '';
      });
      if (lists.length !== 1) {
        return match;
      }

      const template = operand.startsWith('"') ? operand.slice(1, -1) : operand;
      const terms = lists[0].map((item) => {
        const value = templateSrv.replace(template, scopedVars, (v: unknown) =>
          escapeValue(Array.isArray(v) ? item : v)
        );
        return `${field}${operator}"${value}"`;
      });
      return park(terms.length === 1 ? terms[0] : `(${terms.join(operator === '=' ? ' OR ' : ' AND ')})`);
    });

  return templateSrv
    .replace(expanded, scopedVars, formatDefault)
    .replace(/\u0000(\d+)\u0000/g, (_match, index: string) => parked[Number(index)]);
}

/**
 * Splunk's REST API needs a command at the start, unlike the search bar in Splunk Web. Adds `search` to queries that
 * start with a term such as `index=main`. A leading plain word could be a command, so it stays untouched.
 */
export function ensureSearchCommand(spl: string): string {
  const text = spl.trim();
  return /^(?:\||`|[a-z]+(?:\s|\||$))/i.test(text) && !/^NOT\s/.test(text) ? text : `search ${text}`;
}

/** Narrows a search to the results with this value, or to all others. Field names need quotes if they have spaces. */
export function addFilter(spl: string, field: string, value: string, exclude = false): string {
  const filter = `| search ${exclude ? 'NOT ' : ''}${quote(field)}=${quote(value)}`;
  return spl.includes(filter) ? spl : `${spl.trim()}\n${filter}`;
}
