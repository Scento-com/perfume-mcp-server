'use strict';

// Offline regression test: node --test test/stream.js
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');
const { test } = require('node:test');

test('relays a server ping before the HTTP response ends', { timeout: 5000 }, async (t) => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const result = { jsonrpc: '2.0', id: 1, result: { tools: [] } };
  let stream;
  let session;
  const server = http.createServer(async (req, res) => {
    if (req.method === 'DELETE') return res.writeHead(204).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const msg = JSON.parse(body);
    if (msg.method === 'tools/list') {
      stream = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'test-session' });
      res.write('\uFEFFdata: {"jsonrpc":"2.0",\r\n: keepalive\r\ndata: "id":1,"method":"ping"}\r\n\r\n');
      // Do not finish the original request until the client answers the ping.
    } else if (msg.method === 'tools/call') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: {"jsonrpc":"2.0","method":"notifications/message"}\n\n');
    } else {
      session = req.headers['mcp-session-id'];
      res.writeHead(202).end();
      stream.write(`data: ${JSON.stringify(result)}\n\n`);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
  const child = spawn(process.execPath, [path.join(__dirname, '../bin/scento-perfume-api.js'), '--endpoint', endpoint]);
  t.after(() => {
    child.kill();
    server.close();
  });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const write = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  write({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.deepEqual(JSON.parse((await lines.next()).value), ping);
  write({ jsonrpc: '2.0', id: ping.id, result: {} });
  assert.deepEqual(JSON.parse((await lines.next()).value), result);
  assert.equal(session, 'test-session');
  write({ jsonrpc: '2.0', id: 2, method: 'tools/call' });
  assert.equal(JSON.parse((await lines.next()).value).method, 'notifications/message');
  const error = JSON.parse((await lines.next()).value);
  assert.equal(error.id, 2);
  assert.equal(error.error.code, -32603);
  child.stdin.end();
  assert.equal((await lines.next()).done, true);
});
