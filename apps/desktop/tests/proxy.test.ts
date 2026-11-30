import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { parseProxyInput } from '../src/proxy.ts';

describe('parseProxyInput', () => {
  test('parses empty, host:port, host:port:user:pass, and URL proxy formats', () => {
    assert.equal(parseProxyInput(''), null);
    assert.equal(parseProxyInput('   '), null);

    assert.deepEqual(parseProxyInput('1.2.3.4:8080'), {
      server: 'http://1.2.3.4:8080',
      normalized: 'http://1.2.3.4:8080',
    });

    assert.deepEqual(parseProxyInput('1.2.3.4:8080:myuser:mypass'), {
      server: 'http://1.2.3.4:8080',
      username: 'myuser',
      password: 'mypass',
      normalized: 'http://myuser:mypass@1.2.3.4:8080',
    });

    assert.deepEqual(parseProxyInput('socks5://u1:p1@5.6.7.8:1080'), {
      server: 'socks5://5.6.7.8:1080',
      username: 'u1',
      password: 'p1',
      normalized: 'socks5://u1:p1@5.6.7.8:1080',
    });
  });

  test('rejects invalid ports and schemes', () => {
    assert.throws(() => parseProxyInput('1.2.3.4:99999'));
    assert.throws(() => parseProxyInput('ftp://1.2.3.4:21'));
  });
});
