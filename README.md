# Splunk Data Source Plugin for Grafana

A small and fast data source that shows Splunk logs in Grafana. You write SPL, raw events appear as logs and everything else as a table or graph. The plugin has no backend part, all requests go through Grafana's data source proxy.

![Splunk logs in Explore](https://raw.githubusercontent.com/kljama/mnemosyne-splunk-datasource/main/src/img/screenshot1.png)

|         | Tested with                               |
| ------- | ----------------------------------------- |
| Grafana | 12.1.0 and 13.4.1 (12.1.0 is the minimum) |
| Splunk  | Enterprise 10.9                           |

**Not supported:** Grafana alerting, recorded queries and public dashboards. They run on the Grafana server and need a backend plugin.

> Upgrading from 1.x? Version 2 has breaking changes, see the [changelog](https://github.com/kljama/mnemosyne-splunk-datasource/blob/main/CHANGELOG.md).

## Installation

Download the zip file of the [latest release](https://github.com/kljama/mnemosyne-splunk-datasource/releases/latest) and unpack it into the plugin directory:

```bash
unzip mnemosyne-splunk-datasource-2.2.0.zip -d /var/lib/grafana/plugins/
```

To check that the file was built by this repository, use the GitHub CLI:

```bash
gh attestation verify mnemosyne-splunk-datasource-2.2.0.zip --repo kljama/mnemosyne-splunk-datasource
```

The plugin is not signed, so Grafana has to allow it in `grafana.ini`:

```ini
[plugins]
allow_loading_unsigned_plugins = mnemosyne-splunk-datasource
```

The environment variable for this is `GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS`. Restart Grafana afterwards.

## Configuration

Add the data source **Splunk Search** under **Connections → Data sources**.

- **URL:** the Splunk management port, e.g. `https://splunk.example.com:8089`. This is not the port of Splunk Web.
- **Authentication:** either basic auth, or a Splunk token with the header name `Authorization` and the value `Bearer <token>`.
- **TLS:** for a private CA, turn on "With CA Cert" and paste the certificate. "Skip TLS Verify" turns off the check of the server's identity.

### Limits

| Setting              | Default | Meaning                                             |
| -------------------- | ------- | --------------------------------------------------- |
| Safe mode            | on      | Enforces "Max time range"                           |
| Max time range (s)   | 86400   | Longest range of a panel, 0 = no limit              |
| Max rows             | 2000    | Rows per query, 0 = no limit                        |
| Page size            | 2000    | Rows per request, at most 5000                      |
| Poll interval (ms)   | 1000    | Longest time between two status checks of a job     |
| Max polls            | 30      | Max polls × poll interval = longest wait, here 30 s |
| Request timeout (ms) | 30000   | Limit for each HTTP request, 0 = none               |

"Max rows" is sent to Splunk as `| head`, so a search for raw events ends as soon as it has enough of them. A panel shows a warning if its result was cut off.

### Banned commands

By default these commands are blocked: `outputlookup`, `outputcsv`, `dump`, `createrss`, `sendemail`, `sendalert`, `rest`, `delete`, `collect` (also as `stash`, `summaryindex` and `sumindex`), `mcollect`, `meventcollect`, `tscollect`, `runshellscript`, `script` (also as `run`), `loadjob`, and `map` with a subsearch in brackets.

With "Use own list" you can replace the list. A plain word matches the command of that name, also in subsearches, but not the same word in a search text. Any other line is a regular expression for the whole search.

### Security

**The limits and the banned commands prevent mistakes. They are not a security boundary.** They run in the browser, and everyone who may query the data source can also send any search directly through Grafana's proxy, with the rights of the configured Splunk user. The rest of the Splunk API, for example its users and inputs, is only open to Grafana admins.

Use a dedicated Splunk user for Grafana, never an admin. Its role should only have the capabilities and indexes that the dashboards need, plus limits for search time range and concurrent searches.

## Usage

```spl
index=syslog host="$device*"
| timechart count by host
```

The time range of the panel is used, unless the search sets `earliest` and `latest` itself. A leading `search` is added if a query starts with a term like `index=`. Ctrl+Enter (Cmd+Enter) runs the query.

### Logs

A search for raw events, such as `index=syslog host="sw-1"`, is shown as logs in Explore and in the logs panel. Open a line to see its fields. In Explore, the buttons next to a field add a filter to the search.

Grafana colours the lines by the field `level`. If your events call it something else, copy it:

```spl
index=syslog | eval level=severity
```

Searches that end with a command like `table`, `stats` or `timechart` are shown as a table or graph.

### Columns

Raw events start with `time` and the event text, without empty fields and without technical ones such as `punct` or `date_hour`. All other searches return every column in the order that Splunk gives them. In both cases:

- `_time` becomes `time`, and `_raw` becomes `message` if the search has no field of that name.
- Other fields that start with `_` are left out.
- A column is a number if all of its values are. Values such as `007` and very long IDs stay text, and so do `host`, `source`, `sourcetype` and `index`.
- Multi-value fields are joined with a comma.

Use `| table` or `| fields` to choose the columns.

### Variables

A query variable uses the first column of its search. It covers the last 15 minutes, unless the search sets `earliest` itself:

```spl
index=syslog earliest=-24h | stats count by host
```

Variables with several values work in comparisons:

| Query             | Sent to Splunk              |
| ----------------- | --------------------------- |
| `host=$host`      | `(host="a" OR host="b")`    |
| `host="$host*"`   | `(host="a*" OR host="b*")`  |
| `host!=$host`     | `(host!="a" AND host!="b")` |
| `host IN ($host)` | `host IN ("a", "b")`        |

The same works for a text such as `"link $state"`. In comparisons and texts, a value from a dashboard link cannot add anything to the search. In other places, such as `index=main $terms`, it can: use such variables only if every viewer may write their own searches.

To insert a value unchanged, for example a part of an expression in `eval x=${part:raw}`, or in another format, use a [format option](https://grafana.com/docs/grafana/latest/dashboards/variables/variable-syntax/) of Grafana such as `${host:regex}`.

To match an interface name exactly, so that `1/0/9` does not find `21/0/90`:

```spl
index=syslog host="$device*"
| regex _raw="(^|[^0-9/])$interface([^0-9/]|$)"
```

## Troubleshooting

| Message                                           | Cause                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `HTTP 502 Bad Gateway`                            | Grafana cannot reach the URL, or does not trust the certificate. See the Grafana log. |
| `Unauthorized`, `call not properly authenticated` | Wrong user, password or token                                                         |
| `Splunk did not return a search job`              | The URL points to Splunk Web instead of the management port                           |
| `Splunk search was still RUNNING after …`         | Narrow the search or raise "Max polls"                                                |
| `The time range … exceeds the limit`              | Choose a shorter range or raise "Max time range"                                      |

The query inspector of a panel shows the requests, including the final SPL. If a browser tab is closed during a search, Splunk removes the job by itself after about ten minutes at most.

## Development

Built with [Grafana's plugin template](https://grafana.com/developers/plugin-tools), the version is in `.config/.cprc.json`. Do not edit `.config`, update it with `npx @grafana/create-plugin@latest update`. Needs Node.js 24 and Docker.

```bash
npm ci
npm run dev         # build and watch
npm run server      # Grafana on http://localhost:3000 (admin/admin) with a mock of Splunk

npm run typecheck && npm run lint && npm run test:ci
npm run e2e         # browser tests, need the running server
```

`GRAFANA_VERSION=12.1.0 npm run server` selects the Grafana version. To use a real Splunk, set `SPLUNK_URL`, `SPLUNK_USERNAME` and `SPLUNK_PASSWORD`. The browser tests work with both.

GitHub takes care of the routine:

- Minor and patch updates of npm packages are merged once all tests have passed. Major versions and updates of GitHub Actions need a person.
- The tests run every week, also with new versions of Grafana and its nightly build.
- An issue is opened if there is a new version of the plugin template.

A release is built by GitHub Actions when a tag `v<version>` is pushed. The version comes from `package.json`.

## License

MIT License © 2025 Marko Kljajic
