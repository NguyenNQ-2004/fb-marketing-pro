import { getSession, saveSession } from '../storage/session';
const origin = 'https://fb-marketing-pro.vercel.app';
export async function autoConnect(heartbeat: () => Promise<void>, cancel: () => Promise<unknown>, force: boolean) {
  if (!force && (await chrome.storage.local.get('autoConnectDisabled')).autoConnectDisabled) return { paired: false };
  if (force) await chrome.storage.local.remove('autoConnectDisabled');
  // Use the already-open FB POST PRO page when available. Pairing should not
  // visibly navigate the person away from the page they are using.
  const existingTabs = await chrome.tabs.query({ url: origin + '/*' });
  const existingTab = existingTabs.find(candidate => candidate.active) ?? existingTabs[0];
  let createdConnectorTab = !existingTab;
  let tab = existingTab ?? await chrome.tabs.create({ url: origin + '/extension-connect', active: false });
  if (!tab.id) throw Error('Không mở được web để tự kết nối.');
  const waitForComplete = async (tabId: number) => {
    const deadline = Date.now() + 30000;
    while ((await chrome.tabs.get(tabId)).status !== 'complete') {
      if (Date.now() > deadline) throw Error('Web tải quá lâu. Hãy mở web FB POST PRO rồi thử lại.');
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  };
  await waitForComplete(tab.id);
  let result: any;
  const requestWebChallenge = async (tabId: number) => {
    const requestId = crypto.randomUUID();
    for (let attempt = 0; attempt < 10; attempt++) {
      try { return await chrome.tabs.sendMessage(tabId, { action: 'auto-connect-web', requestId }); }
      catch (error) { if (attempt === 9) throw error; await new Promise(resolve => setTimeout(resolve, 200)); }
    }
  };
  try {
    result = await requestWebChallenge(tab.id);
  } catch {
    // A content script is only injected after a page load. If the existing
    // app tab predates an extension reload, use a fresh hidden connector tab.
    if (!createdConnectorTab) {
      tab = await chrome.tabs.create({ url: origin + '/extension-connect', active: false });
      createdConnectorTab = true;
      if (!tab.id) throw Error('Không mở được web để tự kết nối.');
      try { await waitForComplete(tab.id); result = await requestWebChallenge(tab.id); }
      catch { await chrome.tabs.update(tab.id, { active: true }); throw Error('Hãy đăng nhập web FB POST PRO rồi mở lại extension.'); }
    } else {
      await chrome.tabs.update(tab.id, { active: true });
      throw Error('Hãy đăng nhập web FB POST PRO rồi mở lại extension.');
    }
  }
  if (!result?.ok) { await chrome.tabs.update(tab.id, { active: true }); throw Error(result?.error ?? 'Chưa đăng nhập web FB POST PRO.'); }
  if (!/^[A-Za-z0-9_-]{43}$/.test(result.code) || typeof result.userId !== 'string') throw Error('Phản hồi kết nối không hợp lệ.');
  const current = await getSession();
  if (current?.device.userId === result.userId && current.base === origin + '/api' && new Date(current.expiresAt) > new Date()) {
    try {
      await heartbeat();
      const updated = await getSession();
      if (updated) await saveSession({ ...updated, device: { ...updated.device, webDisplayName: result.displayName } });
      if (createdConnectorTab) await chrome.tabs.remove(tab.id);
      return { paired: true };
    }
    catch { await saveSession(null); await chrome.storage.local.set({ autoConnectDisabled: true }); throw Error('Phiên thiết bị đã hết hiệu lực. Bấm Kết nối lại để tạo phiên mới bằng tài khoản web hiện tại.'); }
  }
  await cancel();
  // A different logged-in web account must never inherit the previous device.
  if (current) {
    const response = await fetch(current.base + '/extension/disconnect', { method: 'POST', headers: { Authorization: `Device ${current.token}`, 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' }, body: '{}', signal: AbortSignal.timeout(15000) });
    if (!response.ok && response.status !== 401) throw Error('Không đóng được phiên thiết bị cũ. Thử lại sau.');
    await saveSession(null);
  }
  const response = await fetch(origin + '/api/extension/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' }, body: JSON.stringify({ code: result.code, deviceName: 'Chrome Companion', extensionVersion: chrome.runtime.getManifest().version }), signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error?.message ?? 'Không tự kết nối được. Hãy thử lại.');
  if (data.data?.device?.userId !== result.userId) throw Error('Tài khoản kết nối không khớp.');
  await saveSession({ base: origin + '/api', token: data.data.deviceToken, expiresAt: data.data.expiresAt, device: { ...data.data.device, webDisplayName: result.displayName } });
  await chrome.alarms.create('heartbeat', { periodInMinutes: 1 });
  if (createdConnectorTab) await chrome.tabs.remove(tab.id);
  return { paired: true };
}
