import { DataQueryRequest, DataQueryResponse, DataSourceInstanceSettings, dateTime, LoadingState } from '@grafana/data';
import type { BackendSrvRequest } from '@grafana/runtime';
import { firstValueFrom, NEVER, Observable, of, throwError } from 'rxjs';
import { DataSource } from './datasource';
import type { SplunkDataSourceOptions, SplunkQuery } from './types';

const mockFetch = jest.fn<Observable<unknown>, [BackendSrvRequest]>();
jest.mock('@grafana/runtime', () => ({
  getBackendSrv: () => ({ fetch: mockFetch }),
  getTemplateSrv: () => ({ replace: (text: string) => text }),
}));

type Row = Record<string, unknown>;
interface FakeJob {
  /** Job states in the order of the polls; the last one repeats */
  states?: Array<Record<string, unknown>>;
  rows?: Row[];
}

/** A minimal Splunk that keeps track of its jobs. */
function fakeSplunk({ states = [{ isDone: true, dispatchState: 'DONE' }], rows = [] }: FakeJob = {}) {
  const jobs = new Set<string>();
  const searches: URLSearchParams[] = [];
  const pages: string[] = [];
  let polls = 0;

  mockFetch.mockImplementation(({ url, method, data }) => {
    const { pathname, searchParams } = new URL(url, 'http://grafana');
    const [sid, results] = pathname.replace(/^.*\/services\/search\/(?:v2\/)?jobs\/?/, '').split('/');
    if (method === 'POST') {
      const id = `job-${searches.length}`;
      searches.push(new URLSearchParams(data));
      jobs.add(id);
      return of({ data: { sid: id } });
    }
    if (method === 'DELETE') {
      jobs.delete(sid);
      return of({ data: {} });
    }
    if (results) {
      const offset = Number(searchParams.get('offset'));
      const count = Number(searchParams.get('count'));
      pages.push(`${offset}+${count}`);
      const page = rows.slice(offset, offset + count);
      return of({ data: { results: page, fields: Object.keys(page[0] ?? {}).map((name) => ({ name })) } });
    }
    const content = states[Math.min(polls++, states.length - 1)];
    return of({ data: { entry: [{ content: { resultCount: rows.length, ...content } }] } });
  });
  return { jobs, searches, pages, polls: () => polls };
}

function createDataSource(jsonData: SplunkDataSourceOptions = {}) {
  return new DataSource({
    url: '/api/datasources/proxy/uid/x/',
    jsonData: { pollIntervalMs: 100, ...jsonData },
  } as DataSourceInstanceSettings<SplunkDataSourceOptions>);
}

function request(targets: Array<string | Partial<SplunkQuery>>, hours = 1): DataQueryRequest<SplunkQuery> {
  const to = dateTime('2026-12-28T12:00:00Z');
  const from = dateTime(to.valueOf() - hours * 3600 * 1000);
  return {
    targets: targets.map((t, i) => ({
      refId: String.fromCharCode(65 + i),
      ...(typeof t === 'string' ? { queryText: t } : t),
    })),
    range: { from, to, raw: { from, to } },
    scopedVars: {},
  } as unknown as DataQueryRequest<SplunkQuery>;
}

const run = (ds: DataSource, req: DataQueryRequest<SplunkQuery>): Promise<DataQueryResponse> =>
  firstValueFrom(ds.query(req));

beforeEach(() => mockFetch.mockReset());

describe('query', () => {
  it('runs a search and removes the job', async () => {
    const splunk = fakeSplunk({ rows: [{ host: 'a', count: '2' }] });
    const response = await run(createDataSource(), request(['index=main | stats count by host']));

    expect(response.state).toBe(LoadingState.Done);
    expect(response.data[0].fields.map((f: { name: string }) => f.name)).toEqual(['host', 'count']);
    expect(Object.fromEntries(splunk.searches[0])).toMatchObject({
      search: 'search index=main | stats count by host\n| head 2001',
      adhoc_search_level: 'smart',
      earliest_time: '2026-12-28T11:00:00Z',
      latest_time: '2026-12-28T12:00:00Z',
    });
    expect(mockFetch.mock.calls[0][0].url).toBe('/api/datasources/proxy/uid/x/services/search/jobs');
    expect(splunk.jobs.size).toBe(0);
  });

  it('never asks for more than "Max rows" and says so', async () => {
    const splunk = fakeSplunk({ rows: Array.from({ length: 10 }, (_, i) => ({ n: String(i) })) });
    const response = await run(createDataSource({ pageSize: 3, maxRows: 5 }), request(['search a']));

    expect(splunk.searches[0].get('search')).toBe('search a\n| head 6');
    expect(splunk.pages).toEqual(['0+3', '3+2']);
    expect(response.data[0].length).toBe(5);
    expect(response.data[0].meta.notices[0].text).toContain('only the first 5 rows');
  });

  it('accepts a search that ends with a pipe, like Splunk does', async () => {
    const splunk = fakeSplunk();
    await run(createDataSource({ maxRows: 5 }), request(['search a | ']));
    expect(splunk.searches[0].get('search')).toBe('search a\n| head 6');
  });

  it('does not limit the search if "Max rows" is 0', async () => {
    const splunk = fakeSplunk({ rows: Array.from({ length: 4 }, (_, i) => ({ n: String(i) })) });
    const response = await run(createDataSource({ pageSize: 2, maxRows: 0 }), request(['search a']));
    expect(splunk.searches[0].get('search')).toBe('search a');
    // The number of rows is known, so there is no request for an empty third page.
    expect(splunk.pages).toEqual(['0+2', '2+2']);
    expect(response.data[0].length).toBe(4);
    expect(response.data[0].meta.notices).toBeUndefined();
  });

  it('does not wait a whole poll interval for a short search', async () => {
    fakeSplunk({ states: [{ dispatchState: 'RUNNING' }, { dispatchState: 'DONE', isDone: true }] });
    const start = Date.now();
    await run(createDataSource({ pollIntervalMs: 1000 }), request(['search a']));
    expect(Date.now() - start).toBeLessThan(500);
  });

  it('waits for a job that is paused or finalizing', async () => {
    const splunk = fakeSplunk({
      states: [{ dispatchState: 'PAUSED' }, { dispatchState: 'FINALIZING' }, { dispatchState: 'DONE', isDone: true }],
      rows: [{ n: '1' }],
    });
    const response = await run(createDataSource(), request(['search a']));
    expect(splunk.polls()).toBe(3);
    expect(response.data[0].length).toBe(1);
  });

  it.each([
    [
      { isDone: true, isFailed: true, dispatchState: 'FAILED', messages: [{ type: 'FATAL', text: 'bad eval' }] },
      'bad eval',
    ],
    [{ isDone: true, dispatchState: 'BAD_INPUT_CANCEL' }, 'BAD_INPUT_CANCEL'],
  ])('reports a failed job as an error: %j', async (state, message) => {
    const splunk = fakeSplunk({ states: [state] });
    const response = await run(createDataSource(), request(['search a']));
    expect(response.state).toBe(LoadingState.Error);
    expect(response.data).toEqual([]);
    expect(response.errors).toEqual([{ refId: 'A', message: expect.stringContaining(message) }]);
    expect(splunk.jobs.size).toBe(0);
  });

  it('gives up after "Max polls" x "Poll interval" and removes the job', async () => {
    const splunk = fakeSplunk({ states: [{ dispatchState: 'RUNNING' }] });
    const response = await run(createDataSource({ maxPolls: 2 }), request(['search a']));
    expect(response.errors?.[0].message).toContain('still RUNNING after 0.2 s');
    expect(splunk.jobs.size).toBe(0);
  });

  it('shows the reason given by Splunk for a rejected search', async () => {
    mockFetch.mockReturnValue(
      throwError(() => ({
        status: 400,
        statusText: 'Bad Request',
        data: { messages: [{ type: 'FATAL', text: "Unknown search command 'nosuchcmd'." }] },
      }))
    );
    const response = await run(createDataSource(), request(['search a | nosuchcmd']));
    expect(response.errors?.[0].message).toBe("Unknown search command 'nosuchcmd'.");
  });

  it('applies the request timeout', async () => {
    mockFetch.mockReturnValue(NEVER);
    const response = await run(createDataSource({ requestTimeoutMs: 20 }), request(['search a']));
    expect(response.errors?.[0].message).toBe('Splunk did not answer within 20 ms');
  });

  it('removes the job when the query is cancelled', async () => {
    const splunk = fakeSplunk({ states: [{ dispatchState: 'RUNNING' }] });
    const next = jest.fn();
    const subscription = createDataSource()
      .query(request(['search a']))
      .subscribe(next);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(splunk.jobs.size).toBe(1);

    subscription.unsubscribe();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(splunk.jobs.size).toBe(0);
    expect(splunk.polls()).toBeLessThanOrEqual(2);
    expect(next).not.toHaveBeenCalled();
  });

  it('blocks banned commands and long ranges on a data source with default settings', async () => {
    const splunk = fakeSplunk();
    const ds = createDataSource();
    const banned = await run(ds, request(['search a | delete']));
    expect(banned.errors?.[0].message).toContain('"delete" is blocked');
    const tooLong = await run(ds, request(['search a'], 25));
    expect(tooLong.errors?.[0].message).toContain('exceeds the limit');
    expect(splunk.searches).toHaveLength(0);

    await run(createDataSource({ safeMode: false }), request(['search a'], 25));
    await run(createDataSource({ maxRangeSeconds: 0 }), request(['search a'], 25));
    expect(splunk.searches).toHaveLength(2);
  });

  it('returns the good queries next to a failed one and skips empty and hidden ones', async () => {
    const splunk = fakeSplunk({ rows: [{ n: '1' }] });
    const response = await run(
      createDataSource(),
      request(['search a', 'search b | delete', '  ', { queryText: 'search c', hide: true }, 'search d'])
    );
    expect(response.data.map((f) => f.refId)).toEqual(['A', 'E']);
    expect(response.errors?.map((e) => e.refId)).toEqual(['B']);
    expect(splunk.searches).toHaveLength(2);
  });
});

describe('modifyQuery', () => {
  const query = { refId: 'A', queryText: 'index=main' };
  const options = { key: 'port', value: '1/0/1' };

  it('adds the filter buttons of a log line to the search', () => {
    const ds = createDataSource();
    expect(ds.modifyQuery(query, { type: 'ADD_FILTER', options }).queryText).toContain('| search "port"="1/0/1"');
    expect(ds.modifyQuery(query, { type: 'ADD_FILTER_OUT', options }).queryText).toContain('NOT "port"="1/0/1"');
    expect(ds.modifyQuery(query, { type: 'SOMETHING_ELSE', options })).toBe(query);
  });
});

describe('metricFindQuery', () => {
  it('returns the first visible column', async () => {
    fakeSplunk({
      rows: [
        { _bkt: 'x', host: 'a' },
        { _bkt: 'y', host: ['b', 'c'] },
        { _bkt: 'z', host: '' },
      ],
    });
    const values = await createDataSource().metricFindQuery({ refId: 'v', queryText: 'index=main' });
    expect(values.map((v) => v.value)).toEqual(['a', 'b', 'c']);
  });

  it('reports errors instead of returning an empty list', async () => {
    fakeSplunk();
    await expect(createDataSource().metricFindQuery('search a | delete')).rejects.toThrow('blocked');
    await expect(createDataSource().metricFindQuery('')).resolves.toEqual([]);
  });
});

describe('testDatasource', () => {
  it('reports success and the reason of a failure', async () => {
    mockFetch.mockReturnValueOnce(of({ data: {} }));
    expect((await createDataSource().testDatasource()).status).toBe('success');
    mockFetch.mockReturnValueOnce(throwError(() => ({ status: 401, statusText: 'Unauthorized', data: {} })));
    expect(await createDataSource().testDatasource()).toEqual({ status: 'error', message: 'HTTP 401 Unauthorized' });
    // Grafana's own answer if it cannot reach Splunk
    mockFetch.mockReturnValueOnce(
      throwError(() => ({ status: 502, statusText: 'Bad Gateway', data: { message: 'Bad Gateway' } }))
    );
    expect((await createDataSource().testDatasource()).message).toBe('HTTP 502 Bad Gateway');
  });
});
