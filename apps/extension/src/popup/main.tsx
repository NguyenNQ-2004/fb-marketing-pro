import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getTaskProgress, normalizeFacebookGroupUrl, type PublishingTask } from '@fb-marketing-pro/shared';
import './style.css';

const PHASE_LABELS: Record<string, string> = {
  OPENING: 'Đang mở nhóm Facebook',
  PREPARING: 'Đang điền nội dung & chèn ảnh',
  SUBMITTING: 'Đang bấm Đăng & chờ xác nhận',
  NEEDS_REVIEW: 'Đã bấm Đăng — Cần kiểm tra',
  STOPPED: 'Đã dừng lượt vừa rồi',
  INTERRUPTED: 'Phiên chạy bị gián đoạn',
};

const send = async (body: any) => {
  const result = await chrome.runtime.sendMessage(body);
  if (!result?.ok) throw Error(result?.error ?? 'Extension service worker unavailable.');
  return result.data;
};

function isRemoteNewer(remote: string | null | undefined, current: string): boolean {
  if (!remote) return false;
  const parse = (v: string) => v.trim().split('.').map((p) => Number.parseInt(p.replace(/\D.*$/, ''), 10) || 0);
  const a = parse(remote);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length, 3); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

function formatCountdown(nextDueAt: number | null | undefined, nowMs: number): string | null {
  if (!nextDueAt || nextDueAt <= nowMs) return null;
  const totalSec = Math.ceil((nextDueAt - nowMs) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function Popup() {
  const [state, setState] = useState<any>({ paired: false, tasks: [] });
  const [connecting, setConnecting] = useState(true);
  const [autoConnecting, setAutoConnecting] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [confirmItemId, setConfirmItemId] = useState<string | null>(null);
  const [postDelay, setPostDelay] = useState('2');
  const editingDelayRef = useRef(false);
  const [status, setStatus] = useState('SUCCESS');
  const [resultUrl, setResultUrl] = useState('');
  const [note, setNote] = useState('');
  const [fbPermissionGranted, setFbPermissionGranted] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const reload = async () => {
    try {
      const [next, granted] = await Promise.all([
        send({ action: 'state' }),
        chrome.permissions.contains({ permissions: ['scripting'], origins: ['https://www.facebook.com/*'] }),
      ]);
      setState(next);
      setFbPermissionGranted(granted);
      if (!editingDelayRef.current) {
        setPostDelay(String(next.postDelayMinutes ?? 2));
      }
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    let disposed = false;
    const tickTimer = setInterval(() => setNowMs(Date.now()), 1000);
    const firstLoad = reload();
    void Promise.race([firstLoad, new Promise((resolve) => setTimeout(resolve, 3000))])
      .finally(() => { if (!disposed) setConnecting(false); });
    void send({ action: 'auto-connect' })
      .then(() => { if (!disposed) void reload(); })
      .catch((e) => { if (!disposed) setError((e as Error).message); })
      .finally(() => { if (!disposed) setAutoConnecting(false); });
    const pollTimer = setInterval(() => void reload(), 12000);
    return () => {
      disposed = true;
      clearInterval(tickTimer);
      clearInterval(pollTimer);
    };
  }, []);

  const action = async (body: any) => {
    setPending(true);
    try {
      await send(body);
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setPending(false);
    }
  };

  const grantFacebookAccess = async () => {
    setPending(true);
    try {
      const granted = await chrome.permissions.request({
        permissions: ['scripting'],
        origins: ['https://www.facebook.com/*'],
      });
      setFbPermissionGranted(granted);
      if (!granted) {
        setError('Cần cho phép đọc Facebook để tự nhận diện hồ sơ, quét nhóm và đăng bài.');
        return;
      }
      await send({ action: 'sync-profile-now' });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };

  const queuedTaskId = state.queue?.active ? state.queue.taskId ?? state.queue.sourceTaskId : null;
  const hasRunnableItem = (t: PublishingTask) =>
    t.items.some((i) => ['WAITING_CONFIRMATION', 'PENDING', 'PROCESSING'].includes(i.status));

  const task: PublishingTask | undefined =
    (queuedTaskId ? state.tasks.find((t: PublishingTask) => t.id === queuedTaskId) : undefined) ??
    state.tasks.find(
      (t: PublishingTask) =>
        !['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(t.status) &&
        hasRunnableItem(t)
    ) ??
    state.tasks.find(
      (t: PublishingTask) =>
        !['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(t.status) &&
        t.items.some((i) => i.status === 'NEEDS_REVIEW')
    ) ??
    state.tasks.find((t: PublishingTask) => t.status === 'PAUSED');

  const actionableItem = task?.items.find((i) =>
    ['PROCESSING', 'PENDING', 'WAITING_CONFIRMATION'].includes(i.status)
  );
  const reviewItem = task?.items.find((i) => i.status === 'NEEDS_REVIEW');
  const displayItem = actionableItem ?? reviewItem;
  const reviewCount = task ? task.items.filter((i) => i.status === 'NEEDS_REVIEW').length : 0;
  const progress = task ? getTaskProgress(task.items) : null;
  const browser = state.browserAttempt;
  const running = browser && ['OPENING', 'PREPARING', 'SUBMITTING'].includes(browser.phase);
  const countdown = state.queue?.active ? formatCountdown(state.queue?.nextDueAt, nowMs) : null;
  const safetyLocked = Boolean(state.safetyLock?.locked);
  const currentVersion = chrome.runtime.getManifest().version;
  const hasNewerVersion = isRemoteNewer(state.latestExtensionVersion, currentVersion);

  const saveDelay = async (rawVal: string) => {
    editingDelayRef.current = false;
    const minutes = Number(rawVal);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setError('Khoảng cách chờ phải từ 1 đến 1.440 phút.');
      return;
    }
    await action({ action: 'set-post-delay', minutes });
  };

  const start = async () => {
    if (!actionableItem || !task) return;
    if (
      !window.confirm(
        'Cho phép extension mở nhóm, điền nội dung/media và bấm Đăng tuần tự bằng tài khoản Facebook đang đăng nhập trong Chrome? Chỉ dùng với nhóm cho phép bạn đăng.'
      )
    ) {
      return;
    }
    setPending(true);
    try {
      const origins = [
        'https://www.facebook.com/*',
        ...actionableItem.mediaSnapshots.flatMap((media) =>
          media.previewUrl ? [new URL(media.previewUrl).origin + '/*'] : []
        ),
      ];
      const allowed = await chrome.permissions.request({
        permissions: ['scripting'],
        origins: [...new Set(origins)],
      });
      if (!allowed) throw Error('Chưa cấp quyền thao tác Facebook hoặc tải media.');
      await send({ action: 'browser-start', itemId: actionableItem.id, taskId: task.id });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };

  const confirmTargetItem =
    task?.items.find((i) => i.id === confirmItemId) ?? displayItem;

  return (
    <>
      <header>
        <span className="logo">▷</span>
        <strong>FB POST PRO</strong>
        <small>Companion {chrome.runtime.getManifest().version}</small>
      </header>
      <main aria-busy={pending}>
        {hasNewerVersion && (
          <section className="notice" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11 }}>
              Có bản mới <strong>v{state.latestExtensionVersion}</strong>
            </span>
            <button
              className="secondary"
              style={{ padding: '4px 8px', fontSize: 11 }}
              onClick={() => void chrome.tabs.create({ url: 'https://fb-marketing-pro.vercel.app/downloads/companion-latest.zip' })}
            >
              Tải bản mới
            </button>
          </section>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}

        {connecting ? (
          <section role="status">
            <h2>Đang tự kết nối…</h2>
            <p>Đang sử dụng tài khoản FB POST PRO bạn đã đăng nhập trong Chrome này.</p>
          </section>
        ) : !state.paired ? (
          <section>
            <h2>{autoConnecting ? 'Đang kết nối nền…' : 'Kết nối tự động'}</h2>
            <p>Đăng nhập web FB POST PRO trong Chrome này, sau đó mở lại extension. Không cần nhập mã ghép nối.</p>
            <button disabled={pending || autoConnecting} onClick={() => void action({ action: 'auto-connect', force: true })}>
              {autoConnecting ? 'Đang kiểm tra…' : 'Kết nối lại'}
            </button>
            <button
              className="secondary"
              style={{ marginTop: 8, width: '100%' }}
              onClick={() => void chrome.tabs.create({ url: 'https://fb-marketing-pro.vercel.app/' })}
            >
              Mở web FB POST PRO
            </button>
          </section>
        ) : (
          <>
            <div className="connection">
              <span className="dot" />
              Thiết bị đã ghép nối
              <button className="link" onClick={() => void action({ action: 'dashboard' })}>
                Dashboard ↗
              </button>
            </div>

            {state.device?.webDisplayName && <p style={{ margin: 0 }}>Tài khoản web: <strong>{state.device.webDisplayName}</strong></p>}
            {state.browserProfile && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {state.browserProfile.avatarUrl && (
                  <img
                    src={state.browserProfile.avatarUrl}
                    alt={state.browserProfile.displayName}
                    referrerPolicy="no-referrer"
                    style={{ width: 24, height: 24, borderRadius: '9999px', objectFit: 'cover' }}
                  />
                )}
                <p style={{ margin: 0 }}>Facebook tự nhận diện: <strong>{state.browserProfile.displayName}</strong></p>
              </div>
            )}

            {!fbPermissionGranted && (
              <section className="notice">
                <p style={{ margin: '0 0 8px' }}>Cần cấp quyền truy cập facebook.com để tự đọc hồ sơ, quét nhóm và đăng bài.</p>
                <button disabled={pending} onClick={() => void grantFacebookAccess()}>
                  Cho phép đọc Facebook
                </button>
              </section>
            )}

            <section>
              <div className="row" style={{ marginTop: 0 }}>
                <strong style={{ fontSize: 12 }}>Đồng bộ nhóm Facebook</strong>
                <span className="badge">
                  {state.syncStatus?.readCount ?? state.autoGroupCount ?? 0} nhóm
                </span>
              </div>
              <p style={{ margin: '4px 0 8px', fontSize: 11 }}>
                {state.syncStatus?.syncedAt
                  ? `Quét gần nhất: ${new Date(state.syncStatus.syncedAt).toLocaleString('vi-VN')} (mới thêm ${state.syncStatus.insertedCount}). Facebook có thể chỉ tải một phần danh sách.`
                  : 'Mở facebook.com để tự đồng bộ hoặc dùng nút bên dưới để quét thêm.'}
              </p>
              {state.syncStatus?.lastError && (
                <p style={{ margin: '0 0 8px', color: '#be123c', fontSize: 11 }}>
                  Lỗi: {state.syncStatus.lastError}
                </p>
              )}
              <div className="row" style={{ marginBottom: 0 }}>
                <button
                  className="secondary"
                  disabled={pending}
                  onClick={() => void action({ action: 'open-fb-groups' })}
                >
                  Mở Nhóm FB
                </button>
                <button
                  disabled={pending || running}
                  onClick={() => void (fbPermissionGranted ? action({ action: 'scan-groups-now' }) : grantFacebookAccess())}
                >
                  Quét tiếp nhóm
                </button>
              </div>
            </section>

            <label style={{ margin: 0 }}>
              Giãn cách giữa mỗi nhóm (phút)
              <input
                type="number"
                min="1"
                max="1440"
                value={postDelay}
                disabled={pending || running}
                onFocus={() => {
                  editingDelayRef.current = true;
                }}
                onChange={(e) => {
                  editingDelayRef.current = true;
                  setPostDelay(e.target.value);
                }}
                onBlur={() => void saveDelay(postDelay)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveDelay(postDelay);
                }}
              />
            </label>

            {state.safetyLock?.locked && (
              <section
                role="alert"
                className="error"
                style={{
                  border: '2px solid #dc2626',
                  background: '#fef2f2',
                  color: '#991b1b',
                  padding: 10,
                  borderRadius: 8,
                }}
              >
                <strong style={{ display: 'block', marginBottom: 4 }}>
                  ĐÃ DỪNG KHẨN CẤP (CHỐNG KHÓA NICK)
                </strong>
                <p style={{ margin: '0 0 8px' }}>{state.safetyLock.message}</p>
                <button
                  className="danger"
                  style={{ width: '100%' }}
                  disabled={pending}
                  onClick={() => void action({ action: 'clear-safety-lock' })}
                >
                  Tôi đã kiểm tra Facebook — Mở khóa chạy lại
                </button>
              </section>
            )}

            {countdown && (
              <section role="status" className="notice">
                <strong>
                  {state.queue?.waitingNextRound
                    ? `Nghỉ giữa 2 vòng (chuẩn bị Vòng #${state.queue.loopRound ?? 2}): ${countdown}`
                    : `Đang chờ giữa 2 lần đăng: ${countdown}`}
                </strong>
                <p style={{ margin: '4px 0 0' }}>
                  {state.queue?.waitingNextRound
                    ? 'Hết thời gian nghỉ extension sẽ tự tạo vòng mới và đăng lại từ đầu.'
                    : 'Extension sẽ tự chạy nhóm tiếp theo khi hết thời gian chờ.'}
                </p>
              </section>
            )}

            {!safetyLocked && state.queue?.lastLoopError && (
              <p role="alert" className="error">
                Đã dừng chế độ lặp: {state.queue.lastLoopError}
              </p>
            )}

            {browser && (
              <section role="status">
                <strong>{PHASE_LABELS[browser.phase] ?? browser.phase}</strong>
                <p>{browser.message}</p>
                {(running || state.queue?.active) && (
                  <button className="danger" disabled={pending} onClick={() => void action({ action: 'browser-stop' })}>
                    Dừng đăng tự động
                  </button>
                )}
              </section>
            )}

            {!browser && state.queue?.active && (
              <section role="status">
                <p>
                  {state.queue?.loopEnabled
                    ? `Chế độ lặp đang bật (Vòng #${state.queue.loopRound ?? 1}, nghỉ ${state.queue.loopDelayMinutes ?? 10} phút giữa vòng).`
                    : 'Chuỗi đăng tự động đang hoạt động hoặc đang chờ nhóm tiếp theo.'}
                </p>
                <button className="danger" disabled={pending} onClick={() => void action({ action: 'browser-stop' })}>
                  Dừng đăng &amp; tắt lặp
                </button>
              </section>
            )}

            {task && displayItem ? (
              <section>
                <div className="row">
                  <h2>Tác vụ cần xử lý</h2>
                  <span className="badge">{task.status}</span>
                </div>
                <p style={{ margin: '0 0 6px' }}>
                  Đích hiện tại: <strong>{displayItem.destinationNameSnapshot}</strong> ({displayItem.status})
                </p>
                {reviewCount > 0 && actionableItem && (
                  <p className="notice" style={{ margin: '6px 0' }}>
                    Có {reviewCount} mục đã bấm Đăng đang chờ bạn kiểm tra thực tế trên Facebook; vẫn có thể chạy tiếp các mục còn lại.
                    {reviewItem && (
                      <button
                        className="link"
                        style={{ display: 'block', marginTop: 4 }}
                        onClick={() => {
                          setConfirmItemId(reviewItem.id);
                          setStatus('SUCCESS');
                        }}
                      >
                        Xác nhận ngay mục &ldquo;{reviewItem.destinationNameSnapshot}&rdquo; ↗
                      </button>
                    )}
                  </p>
                )}
                <div className="progress">
                  <i style={{ width: progress!.progressPercent + '%' }} />
                </div>
                <small>
                  {progress!.completed}/{progress!.total} thành công
                </small>
                <article>
                  {displayItem.contentSnapshot}
                  {displayItem.linkSnapshot && <p>{displayItem.linkSnapshot}</p>}
                  {displayItem.mediaSnapshots.map((media) =>
                    media.previewUrl ? (
                      <a key={media.id} href={media.previewUrl} target="_blank" rel="noreferrer">
                        {media.originalName}
                      </a>
                    ) : (
                      <p key={media.id}>{media.originalName} — tải từ Dashboard</p>
                    )
                  )}
                </article>
                <button
                  style={{ width: '100%' }}
                  disabled={
                    pending ||
                    running ||
                    safetyLocked ||
                    task.status === 'PAUSED' ||
                    !actionableItem ||
                    !['PENDING', 'WAITING_CONFIRMATION'].includes(actionableItem.status)
                  }
                  onClick={() => void start()}
                >
                  {safetyLocked
                    ? 'Đang khóa chống spam — Mở khóa trước khi đăng'
                    : actionableItem
                    ? 'Đăng tự động tuần tự (từ lượt này)'
                    : 'Đang chờ bạn xác nhận kết quả'}
                </button>
                <p className="notice">
                  Dùng phiên Facebook đang đăng nhập trong Chrome. Extension chỉ đánh dấu NEEDS_REVIEW sau khi bấm Đăng để bạn kiểm tra bài thực tế.
                </p>
                <div className="row">
                  <button
                    className="secondary"
                    disabled={pending || task.status === 'PAUSED' || running}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText([displayItem.contentSnapshot, displayItem.linkSnapshot].filter(Boolean).join('\n\n'))
                        .catch(() => setError('Hãy sao chép nội dung thủ công.'))
                    }
                  >
                    Sao chép
                  </button>
                  <button
                    className="secondary"
                    disabled={pending || task.status === 'PAUSED' || running}
                    onClick={() => {
                      const url = normalizeFacebookGroupUrl(displayItem.destinationUrlSnapshot);
                      if (url) void chrome.tabs.create({ url });
                    }}
                  >
                    Mở nhóm ↗
                  </button>
                </div>
                <button
                  style={{ width: '100%' }}
                  disabled={pending || task.status === 'PAUSED' || displayItem.status === 'PROCESSING'}
                  onClick={() => {
                    setConfirmItemId(displayItem.id);
                    setStatus('SUCCESS');
                  }}
                >
                  Xác nhận kết quả đã kiểm tra
                </button>
                <div className="row">
                  <button
                    className="secondary"
                    disabled={pending || (task.status === 'PAUSED' && safetyLocked)}
                    onClick={() =>
                      void action({
                        action: task.status === 'PAUSED' ? 'resume' : 'pause',
                        taskId: task.id,
                      })
                    }
                  >
                    {task.status === 'PAUSED' ? 'Tiếp tục' : 'Tạm dừng'}
                  </button>
                  <button
                    className="danger"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm('Hủy các lượt chưa thực hiện?')) {
                        void action({ action: 'cancel', taskId: task.id });
                      }
                    }}
                  >
                    Hủy tác vụ
                  </button>
                </div>
                {confirmItemId && confirmTargetItem && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (
                        await action({
                          action: 'confirm',
                          itemId: confirmTargetItem.id,
                          status,
                          resultPostUrl: resultUrl,
                          errorMessage: note,
                        })
                      ) {
                        setConfirmItemId(null);
                        setResultUrl('');
                        setNote('');
                      }
                    }}
                  >
                    <p style={{ margin: '8px 0 0', fontWeight: 600 }}>
                      Xác nhận cho: {confirmTargetItem.destinationNameSnapshot}
                    </p>
                    <label>
                      Kết quả
                      <select value={status} onChange={(e) => setStatus(e.target.value)}>
                        <option value="SUCCESS">Đã thấy bài đăng thành công</option>
                        <option value="FAILED">Chưa đăng / thất bại đã xác định</option>
                        <option value="NEEDS_REVIEW">Chưa xác định — cần kiểm tra</option>
                      </select>
                    </label>
                    <label>
                      URL bài đăng
                      <input
                        type="url"
                        value={resultUrl}
                        onChange={(e) => setResultUrl(e.target.value)}
                        placeholder="https://www.facebook.com/groups/..."
                      />
                    </label>
                    <label>
                      Ghi chú
                      <textarea value={note} onChange={(e) => setNote(e.target.value)} />
                    </label>
                    <div className="row">
                      <button type="button" className="secondary" onClick={() => setConfirmItemId(null)}>
                        Hủy
                      </button>
                      <button disabled={pending}>Lưu xác nhận</button>
                    </div>
                  </form>
                )}
              </section>
            ) : (
              <section>
                <h2>Không có tác vụ cần xử lý</h2>
                <p>Chỉ nhận tác vụ nhóm đủ điều kiện từ tài khoản của bạn.</p>
              </section>
            )}

            <button className="secondary" disabled={pending} onClick={() => void action({ action: 'disconnect' })}>
              Ngắt kết nối thiết bị
            </button>
          </>
        )}
      </main>
      <footer>Group publishing • Không thu thập cookie Facebook</footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Popup />);
