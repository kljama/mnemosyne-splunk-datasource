# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.2.0] - 2026-12-29

### Security

- A link to a dashboard could add its own commands to a search, if the search used a variable with a single value without quotes, such as `host=$host`, or a variable with several values inside of a text. Values now stay inside their comparison or text.
- Grafana users without the admin role can only use the search API of Splunk through the data source. Before, they could call every part of the Splunk API that the configured Splunk user may use.
- More commands that write data or run scripts are blocked by default: `outputcsv`, `dump`, `createrss`, `meventcollect`, `tscollect`, and `stash`, `summaryindex`, `sumindex` and `run`, which are other names of blocked commands. A data source with its own list keeps that list.

### Changed

- A variable with a single value gets quotes in comparisons if it contains more than letters, digits and `_ . : / * @ % + -`. If it is meant to be a part of the search, use `${name:raw}`.

### Added

- Variables with several values inside of a text: `"link $state"` becomes `("link up" OR "link down")`.
- Releases have a build attestation, see "Installation" in the README.

### Fixed

- Searches with spaces around the first `=`, such as `index = main`.

---

## [2.1.0] - 2026-12-29

### Added

- Raw events are shown as logs in Explore and in the logs panel, with their level, all extracted fields and buttons to filter by a field.

### Changed

- Much faster: "Max rows" is sent to Splunk, so a search for raw events stops as soon as it has enough of them. Short searches no longer wait for a full poll interval, and results are fetched with one request instead of ten. With 2 million events in the test, `index=main` took 0.2 s instead of 3.6 s.
- Raw events contain the fields that Splunk extracts, such as `port` or `user`. Empty and technical fields such as `linecount` are left out. Tables of raw events therefore have other columns than before; use `| table` to choose them.
- "Max polls" is now a time limit: max polls × poll interval, 30 seconds by default.
- The default page size is 2000. A value that was saved before is kept.
- Results are read from version 2 of Splunk's search API, because version 1 is deprecated.

---

## [2.0.0] - 2026-12-28

### Breaking changes

- **The guardrails now apply to every data source.** Before, the settings page showed them as active, but they were only enforced after a value had been changed. Panels with a range of more than 24 hours are blocked until "Max time range" is raised or safe mode is turned off.
- **Queries return all columns** instead of only `time`, `host` and `message`. Panels with raw events get more columns; use `| table _time host _raw` to choose them. Rows without `_time` no longer get the current time.
- Grafana 12.1.0 is the minimum version.
- Failed queries are shown as errors of the panel, not as table rows.

### Added

- Numbers and times have the right type, so `timechart` and `stats` work in graphs without transformations.
- Variables with several values in comparisons: `host=$host`, `host!=$host`, `host="$host*"` and `host IN ($host)`.
- Warnings of Splunk and results cut off by "Max rows" are shown in the panel.
- `search` is added to queries that start with a term such as `index=main`.
- Ctrl+Enter (Cmd+Enter) runs a query.
- Unit tests, browser tests on Grafana 12 and 13, and CI.

### Changed

- Banned commands only match commands. Searching for a word such as "rest" is no longer blocked.
- Values of variables are escaped, so they cannot change the structure of a search.
- The search job is stopped and deleted when a panel is closed or refreshed. Splunk also ends running jobs that nobody asks for any more.

### Fixed

- A failed search was polled until the limit and then reported without a reason. The message of Splunk is shown at once.
- Paused and finalizing jobs counted as finished, so incomplete results looked complete.
- "Request timeout" and "Override banned list" had no effect.
- Errors in variable queries were shown as an empty list.
- The token was not sent if the suggested header name was left unchanged.
- The logo was invisible in the dark theme.

### Removed

- The unused Go backend, which only returned template data.

---

## [1.0.0] - 2025-08-25

### Added

- Variable interpolation wired for Grafana 12+ (template replacement happens before SPL is sent).
- Examples for **exact interface matching** using a safe regex boundary:  
  `regex _raw="(^|[^0-9/])$sysloginterface([^0-9/]|$)"`

### Changed

- `datasource.ts` now always uses the **Grafana-proxied base URL** from `instanceSettings.url` (e.g. `/api/datasources/proxy/uid/<UID>`) and never rebuilds it manually.
- Query mapping prefers `message` and falls back to `_raw`.

### Fixed

- Empty results when using dashboard variables due to quoting & interpolation timing.
- “Unable to find datasource” when stale UID was referenced — docs updated with steps to reselect/reload.

---

## [0.7.1] - 2025-08-24

### Fixed

- Query editor input was read-only in Grafana 12. Switched from `QueryField` to `TextArea` in `QueryEditor.tsx` so SPL can be entered normally.

---

## [0.7.0] - 2025-08-24

### Added

- Frontend-only Splunk integration via Grafana proxy: create job, poll status, page results.
- Results mapped to a Grafana **Table** with fields: `time`, `host`, `message`.
- `metricFindQuery` for variable population (first results column → `{text,value}`).
- `testDatasource()` reaching `/services/server/info?output_mode=json` (config-dependent).

### Changed

- Centralized types in `src/types.ts` (`SplunkDataSourceOptions`, `SplunkSecureJsonData`, `SplunkQuery`).

### Fixed

- Build issues from legacy imports; exported `DEFAULT_QUERY` and `defaultQuery` aliases.

---

## [0.4.0] - 2025-08-24

### Added

- Dev flow with `npm run server` verified; plugin listed in **Add data source**.

### Fixed

- Initial guardrail checks surfaced as a warning frame for unsafe queries.

---

## [0.3.0] - 2025-08-24

### Added

- Wired `ConfigEditor`, `QueryEditor`, and `VariableQueryEditor` into the scaffold.

### Fixed

- Type alignment and path corrections for clean webpack build.

---

## [0.2.0] - 2025-08-24

### Added

- Types for queries and datasource options.

### Fixed

- Import path issues from moved files.

---

## [0.1.0] - 2025-08-24

### Added

- Initial scaffold via `@grafana/create-plugin`, with build and dev server scripts.
