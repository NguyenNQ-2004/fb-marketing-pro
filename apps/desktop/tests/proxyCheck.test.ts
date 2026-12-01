import assert from 'node:assert/strict';
import test from 'node:test';
import { checkProxyIp, explainProxyError } from '../src/proxyCheck.ts';

test('returns a validated IP and stops after the first successful probe', async () => {
  let calls = 0;
  assert.equal(await checkProxyIp(async () => {
    calls++;
    return { status: 200, body: 'fl=abc\nip=203.0.113.10\ntls=TLSv1.3\n' };
  }), '203.0.113.10');
  assert.equal(calls, 1);
});

test('tries the second HTTPS endpoint when the first tunnel fails', async () => {
  const urls: string[] = [];
  const ip = await checkProxyIp(async (url) => {
    urls.push(url);
    if (urls.length === 1) throw new Error('page.goto: net::ERR_TUNNEL_CONNECTION_FAILED');
    return { status: 200, body: '{"origin":"2001:db8::1"}' };
  });
  assert.equal(ip, '2001:db8::1');
  assert.equal(urls.length, 2);
  assert.ok(urls.every(url => url.startsWith('https://')));
  assert.notEqual(urls[0], urls[1]);
});

test('accepts IPv6 from Cloudflare without trying IPv4-only IP services', async () => {
  const urls: string[] = [];
  assert.equal(await checkProxyIp(async (url) => {
    urls.push(url);
    return { status: 200, body: 'fl=abc\r\nip=2001:ee0:50c9:6d40:6a43:47e8:dd87:6412\r\n' };
  }), '2001:ee0:50c9:6d40:6a43:47e8:dd87:6412');
  assert.deepEqual(urls, ['https://www.cloudflare.com/cdn-cgi/trace']);
});

test('uses dual-stack ipify if Cloudflare and httpbin are unavailable', async () => {
  const urls: string[] = [];
  assert.equal(await checkProxyIp(async (url) => {
    urls.push(url);
    if (urls.length < 3) throw new Error('Timeout');
    return { status: 200, body: '{"ip":"2001:db8::10"}' };
  }), '2001:db8::10');
  assert.equal(urls[2], 'https://api64.ipify.org/?format=json');
});

test('does not accept proxy error pages, malformed JSON, or fake IP values as success', async () => {
  for (const response of [
    { status: 502, body: '{"ip":"203.0.113.1"}' },
    { status: 200, body: '<html>Login required</html>' },
    { status: 200, body: '{"ip":"not-an-ip"}' },
    { status: 200, body: 'ip=not-an-ip\n' },
    { status: 200, body: '{"origin":"203.0.113.1, 203.0.113.2"}' },
  ]) {
    await assert.rejects(checkProxyIp(async () => response));
  }
});

test('reports tunnel and authentication failures without raw credentials or ANSI logs', async () => {
  await assert.rejects(checkProxyIp(async () => {
    throw new Error('net::ERR_TUNNEL_CONNECTION_FAILED http://secret:password@host \u001b[2m Call log');
  }), error => {
    const message = (error as Error).message;
    assert.match(message, /CONNECT/);
    assert.doesNotMatch(message, /secret|password|\u001b|Call log/);
    return true;
  });
  assert.match(explainProxyError(new Error('407')), /xác thực/);
  assert.match(explainProxyError(new Error('Browser does not support socks5 proxy authentication')), /cổng HTTP/);
  assert.match(explainProxyError(new Error('Timeout 15000ms exceeded')), /quá chậm/);
});
