const REMOTE_CONFIG_KEY = 'remoteExtensionConfigCache';
const REMOTE_CONFIG_TTL_MS = 30 * 60 * 1000;
const WEB_API_BASE = 'https://fb-marketing-pro.vercel.app/api';

export type RemoteExtensionConfig = {
  version: number;
  latestExtensionVersion: string;
  minExtensionVersion: string;
  commandTimeouts: {
    attachMs: number;
    submitMs: number;
    tabLoadMs: number;
  };
  patterns: {
    photoButtonLabels: string[];
    submitLabels: string[];
    restrictionExtra: string[];
    authExtra: string[];
    uploadErrorExtra: string[];
    nonPostableExtra: string[];
  };
};

export const DEFAULT_REMOTE_CONFIG: RemoteExtensionConfig = {
  version: 1,
  latestExtensionVersion: '1.9.2',
  minExtensionVersion: '1.8.0',
  commandTimeouts: {
    attachMs: 100000,
    submitMs: 105000,
    tabLoadMs: 30000,
  },
  patterns: {
    photoButtonLabels: ['Ảnh/video', 'Photo/video', 'Ảnh / video', 'Thêm ảnh', 'Add photos', 'Photos'],
    submitLabels: ['Đăng', 'Post', 'Gửi', 'Submit'],
    restrictionExtra: [],
    authExtra: [],
    uploadErrorExtra: [],
    nonPostableExtra: [],
  },
};

function sanitizeStringList(raw: unknown, maxLen = 20): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 120)
    .map((v) => v.trim())
    .slice(0, maxLen);
}

export async function getRemoteExtensionConfig(force = false): Promise<RemoteExtensionConfig> {
  try {
    const saved = await chrome.storage.local.get(REMOTE_CONFIG_KEY);
    const cached = saved[REMOTE_CONFIG_KEY] as
      | { fetchedAt?: number; data?: RemoteExtensionConfig }
      | undefined;
    if (!force && cached?.data && cached.fetchedAt && Date.now() - cached.fetchedAt < REMOTE_CONFIG_TTL_MS) {
      return cached.data;
    }

    const res = await fetch(`${WEB_API_BASE}/extension/remote-config`, {
      method: 'GET',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return cached?.data ?? DEFAULT_REMOTE_CONFIG;
    }
    const payload = (await res.json()) as { data?: Partial<RemoteExtensionConfig> };
    const raw = payload?.data;
    if (!raw || typeof raw !== 'object') {
      return cached?.data ?? DEFAULT_REMOTE_CONFIG;
    }

    const merged: RemoteExtensionConfig = {
      version: typeof raw.version === 'number' ? raw.version : 1,
      latestExtensionVersion:
        typeof raw.latestExtensionVersion === 'string' && /^\d+\.\d+\.\d+/.test(raw.latestExtensionVersion)
          ? raw.latestExtensionVersion.trim()
          : DEFAULT_REMOTE_CONFIG.latestExtensionVersion,
      minExtensionVersion:
        typeof raw.minExtensionVersion === 'string' && /^\d+\.\d+\.\d+/.test(raw.minExtensionVersion)
          ? raw.minExtensionVersion.trim()
          : DEFAULT_REMOTE_CONFIG.minExtensionVersion,
      commandTimeouts: {
        attachMs:
          typeof raw.commandTimeouts?.attachMs === 'number' && raw.commandTimeouts.attachMs >= 30000
            ? Math.min(180000, raw.commandTimeouts.attachMs)
            : DEFAULT_REMOTE_CONFIG.commandTimeouts.attachMs,
        submitMs:
          typeof raw.commandTimeouts?.submitMs === 'number' && raw.commandTimeouts.submitMs >= 30000
            ? Math.min(180000, raw.commandTimeouts.submitMs)
            : DEFAULT_REMOTE_CONFIG.commandTimeouts.submitMs,
        tabLoadMs:
          typeof raw.commandTimeouts?.tabLoadMs === 'number' && raw.commandTimeouts.tabLoadMs >= 10000
            ? Math.min(60000, raw.commandTimeouts.tabLoadMs)
            : DEFAULT_REMOTE_CONFIG.commandTimeouts.tabLoadMs,
      },
      patterns: {
        photoButtonLabels:
          sanitizeStringList(raw.patterns?.photoButtonLabels).length > 0
            ? sanitizeStringList(raw.patterns?.photoButtonLabels)
            : DEFAULT_REMOTE_CONFIG.patterns.photoButtonLabels,
        submitLabels:
          sanitizeStringList(raw.patterns?.submitLabels).length > 0
            ? sanitizeStringList(raw.patterns?.submitLabels)
            : DEFAULT_REMOTE_CONFIG.patterns.submitLabels,
        restrictionExtra: sanitizeStringList(raw.patterns?.restrictionExtra),
        authExtra: sanitizeStringList(raw.patterns?.authExtra),
        uploadErrorExtra: sanitizeStringList(raw.patterns?.uploadErrorExtra),
        nonPostableExtra: sanitizeStringList(raw.patterns?.nonPostableExtra),
      },
    };
    await chrome.storage.local.set({
      [REMOTE_CONFIG_KEY]: { fetchedAt: Date.now(), data: merged },
    });
    return merged;
  } catch {
    return DEFAULT_REMOTE_CONFIG;
  }
}
