export interface ParsedProxyConfig {
  server: string;
  username?: string;
  password?: string;
  normalized: string;
}

/**
 * Accepts common proxy formats:
 * - http://user:pass@host:port
 * - https://host:port
 * - socks5://user:pass@host:port
 * - user:pass@host:port
 * - host:port:user:pass
 * - host:port
 */
export function parseProxyInput(rawInput: string | null | undefined): ParsedProxyConfig | null {
  const raw = (rawInput ?? '').trim();
  if (!raw) return null;

  // Format: host:port:user:pass
  if (!raw.includes('://') && !raw.includes('@')) {
    const colonParts = raw.split(':');
    if (colonParts.length === 4) {
      const [host, portStr, user, pass] = colonParts;
      const port = Number.parseInt(portStr, 10);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Proxy không hợp lệ (cổng phải từ 1 đến 65535).');
      }
      const server = `http://${host}:${port}`;
      return {
        server,
        ...(user ? { username: user } : {}),
        ...(pass ? { password: pass } : {}),
        normalized: user ? `http://${user}:${pass ?? ''}@${host}:${port}` : server,
      };
    }
    if (colonParts.length === 2) {
      const [host, portStr] = colonParts;
      const port = Number.parseInt(portStr, 10);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Proxy không hợp lệ (cổng phải từ 1 đến 65535).');
      }
      const server = `http://${host}:${port}`;
      return { server, normalized: server };
    }
  }

  const withScheme = /^[a-z0-9]+:\/\//i.test(raw) ? raw : `http://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('Định dạng Proxy không hợp lệ. Ví dụ: http://user:pass@ip:port hoặc ip:port:user:pass');
  }

  if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(url.protocol)) {
    throw new Error('Chỉ hỗ trợ Proxy HTTP, HTTPS hoặc SOCKS4/SOCKS5.');
  }
  const port = Number.parseInt(url.port, 10);
  if (!url.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Thiếu IP/Domain hoặc cổng Proxy hợp lệ.');
  }

  const scheme = url.protocol.replace(/:$/, '').toLowerCase();
  const server = `${scheme}://${url.hostname}:${port}`;
  const username = url.username ? decodeURIComponent(url.username) : undefined;
  const password = url.password ? decodeURIComponent(url.password) : undefined;
  return {
    server,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    normalized: withScheme,
  };
}
