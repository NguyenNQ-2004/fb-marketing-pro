import { isIP } from 'node:net';

type ProbeResponse = { status: number; body: string };

const IP_SOURCES = [
  {
    url: 'https://www.cloudflare.com/cdn-cgi/trace',
    readIp: (body: string): unknown => body.split(/\r?\n/).find(line => line.startsWith('ip='))?.slice(3).trim(),
  },
  {
    url: 'https://httpbin.org/ip',
    readIp: (body: string): unknown => (JSON.parse(body) as { origin?: unknown } | null)?.origin,
  },
  {
    url: 'https://api64.ipify.org/?format=json',
    readIp: (body: string): unknown => (JSON.parse(body) as { ip?: unknown } | null)?.ip,
  },
];

export function explainProxyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/SOCKS.*authentication|SOCKS.*auth/i.test(message)) return 'Trình duyệt không hỗ trợ kiểu xác thực SOCKS này. Hãy lấy cổng HTTP từ nhà cung cấp.';
  if (/407|ERR_INVALID_AUTH_CREDENTIALS|ERR_PROXY_AUTH|authentication/i.test(message)) {
    return 'Proxy từ chối xác thực. Kiểm tra tài khoản, mật khẩu và danh sách IP được phép tại nhà cung cấp.';
  }
  if (/ERR_TUNNEL_CONNECTION_FAILED/.test(message)) {
    return 'Proxy không tạo được kết nối HTTPS (CONNECT). Kiểm tra đúng loại HTTP/SOCKS, trạng thái gói và IP được phép; nếu vẫn lỗi, nhờ nhà cung cấp kiểm tra hoặc đổi proxy.';
  }
  if (/ERR_PROXY_CONNECTION_FAILED|ECONNREFUSED|ENOTFOUND/.test(message)) {
    return 'Không kết nối được máy chủ proxy. Kiểm tra IP, cổng, loại proxy và trạng thái hoạt động.';
  }
  if (/timeout|timed.out/i.test(message)) return 'Proxy phản hồi quá chậm hoặc không phản hồi. Thử lại hoặc kiểm tra với nhà cung cấp.';
  if (/HTTP 5\d\d/.test(message)) return 'Máy chủ kiểm tra IP hoặc proxy trả lỗi máy chủ (5xx). Thử lại; nếu vẫn lỗi, nhờ nhà cung cấp kiểm tra proxy.';
  // Do not expose raw browser errors: they may contain proxy credentials or terminal escape codes.
  return 'Không xác minh được IP qua proxy. Kiểm tra cấu hình proxy và kết nối mạng rồi thử lại.';
}

/** Every probe uses the caller's same proxied browser; never fall back to the machine's network. */
export async function checkProxyIp(probe: (url: string) => Promise<ProbeResponse>): Promise<string> {
  const failures: string[] = [];
  for (const source of IP_SOURCES) {
    try {
      const response = await probe(source.url);
      if (response.status === 407) throw new Error('407');
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      const candidate = source.readIp(response.body);
      if (typeof candidate !== 'string' || !isIP(candidate.trim())) throw new Error('INVALID_IP');
      return candidate.trim();
    } catch (error) {
      failures.push(explainProxyError(error));
    }
  }
  throw new Error([...new Set(failures)].join(' '));
}
