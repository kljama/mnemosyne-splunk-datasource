/**
 * Checks SPL for banned commands before it is sent.
 *
 * This protects against mistakes, not against attackers: everyone who may query the data source can also call Splunk
 * through Grafana's data source proxy. The real limit is the role of the Splunk user (see README, "Security").
 */

export type CommandGuard = (spl: string) => string | null;

const PLAIN_COMMAND = /^\w+$/;
const COMMAND_POSITION = /(?:^|[|[])\s*(\w+)/g;
const QUOTED_OR_COMMENT = /```[\s\S]*?```|"(?:[^"\\]|\\[\s\S])*"/g;

/** Blanks out strings and comments, so that their content is not mistaken for a command. */
function maskLiterals(spl: string): string {
  const masked = spl.replace(QUOTED_OR_COMMENT, (literal) => ' '.repeat(literal.length));
  // An unpaired quote means that we cannot tell what is a string. Check everything in that case.
  return masked.includes('"') ? spl : masked;
}

/** Returns the lower-case names of all commands in a search, including subsearches and searches run by `map`. */
export function findCommands(spl: string): Set<string> {
  const commands = new Set<string>();
  for (const match of maskLiterals(spl).matchAll(COMMAND_POSITION)) {
    commands.add(match[1].toLowerCase());
  }
  if (commands.has('map')) {
    // `map search="..."` runs the quoted text as a search of its own.
    for (const [literal] of spl.matchAll(QUOTED_OR_COMMENT)) {
      if (literal.startsWith('"')) {
        const inner = literal.slice(1, -1).replace(/\\([\s\S])/g, '$1');
        findCommands(inner).forEach((command) => commands.add(command));
      }
    }
  }
  return commands;
}

/**
 * Builds the check from the newline-separated setting. A plain word such as `rest` only matches a command of that name.
 * Every other line is a regular expression that is matched against the whole search.
 */
export function createCommandGuard(bannedCommands: string): CommandGuard {
  const names = new Set<string>();
  const patterns: Array<{ rule: string; regex: RegExp }> = [];

  for (const line of bannedCommands.split('\n').map((s) => s.trim())) {
    if (!line) {
      continue;
    }
    if (PLAIN_COMMAND.test(line)) {
      names.add(line.toLowerCase());
      continue;
    }
    try {
      // The end also matches after a symbol, so that `map\s+\[` finds "map [ search".
      patterns.push({ rule: line, regex: new RegExp(`\\b(?:${line})(?:\\b|(?<=\\W))`, 'i') });
    } catch {
      // Block everything instead of silently dropping a rule.
      return () => `The banned commands of this data source contain an invalid regular expression: ${line}`;
    }
  }

  return (spl) => {
    for (const command of names.size ? findCommands(spl) : []) {
      if (names.has(command)) {
        return `The command "${command}" is blocked by the guardrails of this data source.`;
      }
    }
    const match = patterns.find(({ regex }) => regex.test(spl));
    return match ? `The query matches a banned pattern of this data source: ${match.rule}` : null;
  };
}
