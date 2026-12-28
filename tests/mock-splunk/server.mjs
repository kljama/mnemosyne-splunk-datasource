// A tiny stand-in for the Splunk REST API, for tests without a Splunk licence.
// It only knows the searches below. The answers were recorded from Splunk 10.9.
import { createServer } from 'node:http';

const HOSTS = '| makeresults count=3 | streamstats count as n | eval host="sw-".n';
const row = (n) => ({ host: `sw-${n}`, n: String(n) });
const SEARCHES = {
  [`${HOSTS} | table host`]: [1, 2, 3].map((n) => ({ host: `sw-${n}` })),
  [`${HOSTS} | table host n`]: [1, 2, 3].map(row),
  [`${HOSTS} | search host="sw-1" | table host n`]: [row(1)],
  [`${HOSTS} | search (host="sw-1" OR host="sw-2") | table host n`]: [row(1), row(2)],
};
const AUTHORIZATION = `Basic ${Buffer.from('admin:mock').toString('base64')}`;

const jobs = new Map();
let nextSid = 1;

createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const fail = (status, type, text) => send(status, { messages: [{ type, text }] });

  const url = new URL(req.url, 'http://mock');
  let body = '';
  for await (const chunk of req) {
    body += chunk;
  }
  if (req.headers.authorization !== AUTHORIZATION) {
    return fail(401, 'ERROR', 'Unauthorized');
  }
  if (url.pathname === '/services/server/info') {
    return send(200, { entry: [{ content: { version: 'mock' } }] });
  }

  const [, sid, results] = url.pathname.match(/^\/services\/search\/jobs(?:\/([^/]+))?(\/results)?$/) ?? [];
  if (req.method === 'POST' && !sid) {
    const rows = SEARCHES[new URLSearchParams(body).get('search')];
    if (!rows) {
      return fail(400, 'FATAL', "Unknown search command 'nosuchcmd'.");
    }
    jobs.set(String(nextSid), { rows, polls: 0 });
    return send(201, { sid: String(nextSid++) });
  }
  const job = jobs.get(sid);
  if (!job) {
    return fail(404, 'FATAL', 'Unknown sid.');
  }
  if (req.method === 'DELETE') {
    jobs.delete(sid);
    return send(200, { messages: [] });
  }
  if (results) {
    const offset = Number(url.searchParams.get('offset'));
    const page = job.rows.slice(offset, offset + Number(url.searchParams.get('count')));
    return send(200, { fields: Object.keys(job.rows[0]).map((name) => ({ name })), results: page });
  }
  const isDone = job.polls++ > 0;
  const content = { isDone, isFailed: false, dispatchState: isDone ? 'DONE' : 'PARSING', messages: [] };
  return send(200, { entry: [{ content: isDone ? { ...content, resultCount: job.rows.length } : content }] });
}).listen(8089);
