import { getSession, saveSession } from '../storage/session';

const origin = 'https://fb-marketing-pro.vercel.app';
type LastPairedDevice = { id: string; userId: string };

export async function autoConnect(
  heartbeat: () => Promise<void>,
  cancel: () => Promise<unknown>,
  force: boolean,
  options: { silent?: boolean; preferredTabId?: number } = {}
) {
  const silent = options.silent === true && !force;
  if (!force && (await chrome.storage.local.get('autoConnectDisabled')).autoConnectDisabled) {
    return { paired: false };
  }
  if (force) await chrome.storage.local.remove('autoConnectDisabled');

  // Use the already-open FB POST PRO page when available. Pairing should not
  // visibly navigate the person away from the page they are using.
  const existingTabs = await chrome.tabs.query({ url: origin + '/*' });
  const preferredTab = options.preferredTabId
    ? existingTabs.find((candidate) => candidate.id === options.preferredTabId)
    : undefined;
  const existingTab =
    preferredTab ??
    existingTabs.find((candidate) => candidate.active) ??
    existingTabs[0];

  if (!existingTab && silent) {
    return { paired: false };
  }

  let createdConnectorTab = !existingTab;
  let tab =
    existingTab ??
    (await chrome.tabs.create({ url: origin + '/extension-connect', active: false }));
  if (!tab.id) throw Error('Không mở được web để tự kết nối.');

  const waitForComplete = async (tabId: number) => {
    const deadline = Date.now() + 30000;
    while ((await chrome.tabs.get(tabId)).status !== 'complete') {
      if (Date.now() > deadline) {
        throw Error('Web tải quá lâu. Hãy mở web FB POST PRO rồi thử lại.');
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  };
  await waitForComplete(tab.id);

  let result: any;
  const requestWebChallenge = async (tabId: number) => {
    const requestId = crypto.randomUUID();
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        return await chrome.tabs.sendMessage(tabId, {
          action: 'auto-connect-web',
          requestId,
        });
      } catch (error) {
        if (attempt === 9) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  };

  try {
    result = await requestWebChallenge(tab.id);
  } catch {
    if (silent) return { paired: false };
    // A content script is only injected after a page load. If the existing
    // app tab predates an extension reload, use a fresh hidden connector tab.
    if (!createdConnectorTab) {
      tab = await chrome.tabs.create({ url: origin + '/extension-connect', active: false });
      createdConnectorTab = true;
      if (!tab.id) throw Error('Không mở được web để tự kết nối.');
      try {
        await waitForComplete(tab.id);
        result = await requestWebChallenge(tab.id);
      } catch {
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
        throw Error('Hãy đăng nhập web FB POST PRO rồi mở lại extension.');
      }
    } else {
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      throw Error('Hãy đăng nhập web FB POST PRO rồi mở lại extension.');
    }
  }

  if (!result?.ok) {
    if (silent) {
      if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
      return { paired: false };
    }
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    throw Error(result?.error ?? 'Chưa đăng nhập web FB POST PRO.');
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(result.code) || typeof result.userId !== 'string') {
    if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
    throw Error('Phản hồi kết nối không hợp lệ.');
  }

  const current = await getSession();
  const { lastPairedDevice } = (await chrome.storage.local.get('lastPairedDevice')) as {
    lastPairedDevice?: LastPairedDevice;
  };
  let previousDeviceId =
    lastPairedDevice && lastPairedDevice.userId === result.userId ? lastPairedDevice.id : undefined;

  const existingSession = current;
  if (
    existingSession &&
    existingSession.device.userId === result.userId &&
    existingSession.base === origin + '/api' &&
    new Date(existingSession.expiresAt) > new Date()
  ) {
    try {
      await heartbeat();
      const updated = await getSession();
      if (updated) {
        await saveSession({
          ...updated,
          device: { ...updated.device, webDisplayName: result.displayName },
        });
        await chrome.storage.local.set({
          lastPairedDevice: { id: updated.device.id, userId: updated.device.userId },
        });
      }
      if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
      return { paired: true };
    } catch (err) {
      const stillValidSession = await getSession();
      if (stillValidSession) {
        // Transient network/server failure — preserve session rather than dropping device.
        if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
        throw err;
      }
      // Server returned 401/revoked: transparently replace superseded device using the fresh code.
      previousDeviceId = previousDeviceId ?? existingSession.device.id;
    }
  }

  await cancel();
  // A different logged-in web account must never inherit the previous device.
  if (current && current.device.userId !== result.userId) {
    const response = await fetch(current.base + '/extension/disconnect', {
      method: 'POST',
      headers: {
        Authorization: `Device ${current.token}`,
        'Content-Type': 'application/json',
        'X-CSRF-Protection': '1',
      },
      body: '{}',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok && response.status !== 401) {
      throw Error('Không đóng được phiên thiết bị cũ. Thử lại sau.');
    }
    await saveSession(null);
  }

  const response = await fetch(origin + '/api/extension/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' },
    body: JSON.stringify({
      code: result.code,
      deviceName: 'Chrome Companion',
      extensionVersion: chrome.runtime.getManifest().version,
      previousDeviceId,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) {
    if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
    throw Error(data.error?.message ?? 'Không tự kết nối được. Hãy thử lại.');
  }
  if (data.data?.device?.userId !== result.userId) {
    if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
    throw Error('Tài khoản kết nối không khớp.');
  }

  await saveSession({
    base: origin + '/api',
    token: data.data.deviceToken,
    expiresAt: data.data.expiresAt,
    device: { ...data.data.device, webDisplayName: result.displayName },
  });
  await chrome.storage.local.set({
    lastPairedDevice: { id: data.data.device.id, userId: result.userId },
  });
  await chrome.alarms.create('heartbeat', { periodInMinutes: 1 });
  if (createdConnectorTab) await chrome.tabs.remove(tab.id).catch(() => {});
  return { paired: true };
}
