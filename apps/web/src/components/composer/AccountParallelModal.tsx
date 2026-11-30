import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Post } from '../../types/domain';
import { useApp } from '../../state/AppContext';
import { getDesktopBridge } from '../../services/desktopBridge';
import { buildParallelAccountPlan, parallelGroupKey, parallelPreview } from '../../utils/accountParallel';
import { generateId } from '../../utils/formatters';
import { MediaPreview } from '../MediaPreview';
import type { ExtensionSyncStatus } from '../../services/extensionBridge';

export function AccountParallelModal({ posts, initialDelay, antiSpam, onClose, onStarted }: {
  posts: Post[]; initialDelay: number; antiSpam: boolean; onClose: () => void; onStarted: (taskId: string) => void;
}) {
  const { accounts, groups, createTask, addToast } = useApp();
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [accountPostIds, setAccountPostIds] = useState<Record<string, string[]>>({});
  const [delay, setDelay] = useState(initialDelay);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sealed, setSealed] = useState(false);
  const [runnerState, setRunnerState] = useState<ExtensionSyncStatus | null>(null);
  const [stopping, setStopping] = useState(false);
  const submitting = useRef(false);
  const batchKey = useRef(generateId());
  const created = useRef(new Map<string, string>());
  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      void getDesktopBridge()?.getRunnerStatus().then(status => {
        if (mounted) setRunnerState({ ...status });
      }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);
  const queueBusy = Boolean(runnerState?.queue?.active || runnerState?.activeAccountIds?.length);
  const stopExistingQueue = async () => {
    if (stopping || busy) return;
    setStopping(true); setError('');
    try {
      const desktop = getDesktopBridge();
      if (!desktop) throw Error('Không kết nối được ứng dụng desktop.');
      await desktop.stopQueue();
      setRunnerState({ ...await desktop.getRunnerStatus() });
    } catch (cause) { setError((cause as Error).message); }
    finally { setStopping(false); }
  };
  const profiles = accounts.filter(account => account.connectionType === 'MANUAL_PROFILE' && account.status !== 'DISCONNECTED');
  const selectedKeys = useMemo(() => new Set(Object.values(selections).flat().map(id => groups.find(group => group.id === id)).filter(Boolean).map(group => parallelGroupKey(group!))), [selections, groups]);
  let plan: ReturnType<typeof buildParallelAccountPlan> = [];
  let validationError = '';
  try { plan = buildParallelAccountPlan(selections, accounts, groups, posts, accountPostIds); }
  catch (cause) { validationError = (cause as Error).message; }
  const preview = parallelPreview(plan);

  const start = async () => {
    if (submitting.current || validationError) return;
    submitting.current = true;
    setBusy(true); setError('');
    try {
      const desktop = getDesktopBridge();
      if (!desktop) throw Error('Đăng song song cần dùng ứng dụng desktop.');
      const status = await desktop.getRunnerStatus();
      setRunnerState({ ...status });
      if (status.queue?.active) throw Error('Hãy dừng hàng đợi đang chạy trước khi tạo lượt đăng song song mới.');
      if (status.activeAccountIds?.length) throw Error('Lượt đăng cũ đang dừng. Hãy chờ xử lý xong rồi bắt đầu lượt mới.');
      if (status.safetyLock?.locked) throw Error(status.safetyLock.message);
      setSealed(true);
      for (const entry of plan) {
        if (created.current.has(entry.account.id)) continue;
        const result = await createTask({
          facebookAccountId: entry.account.id, targetType: 'GROUP', executionMode: 'MANUAL_GROUP',
          scheduledAt: null, idempotencyKey: `parallel-${batchKey.current}-${entry.account.id}`, antiSpam,
          pairs: entry.pairs.map(pair => ({ postId: pair.post.id, groupId: pair.group.id, pageId: null })),
        });
        if (!result.ok || !result.data) throw Error(result.error ?? 'Không tạo được tác vụ.');
        created.current.set(entry.account.id, result.data.id);
      }
      const taskIds = plan.map(entry => created.current.get(entry.account.id)!);
      await desktop.startQueue(taskIds[0], { parallelTaskIds: taskIds, minutes: delay, antiSpamEnabled: antiSpam, loopEnabled: false });
      addToast('success', `Đã bắt đầu đăng song song cho ${plan.length} tài khoản`, 'Tối đa 2 tài khoản cùng lúc. Kết thúc khi hết các nhóm đã chọn.');
      onStarted(taskIds[0]);
    } catch (cause) {
      setError(`${(cause as Error).message}${created.current.size ? ` Đã lưu ${created.current.size} tác vụ, chưa bắt đầu lượt mới. Bấm lại để tiếp tục bằng các tác vụ đã lưu.` : ''}`);
    } finally { submitting.current = false; setBusy(false); }
  };

  return <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4" role="presentation">
    <section role="dialog" aria-modal="true" aria-labelledby="parallel-title" className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
      <div className="p-5 border-b border-slate-200 flex justify-between gap-3">
        <div><h2 id="parallel-title" className="font-bold text-lg">Đăng nhóm song song 2 tài khoản</h2>
          <p className="text-xs text-slate-500 mt-1">Tối đa 2 tài khoản đăng đồng thời, mỗi tài khoản một nhóm tại một thời điểm. Có thể chọn tối đa 10 hồ sơ vào hàng đợi.</p></div>
        <button type="button" disabled={busy} onClick={onClose} aria-label="Đóng" className="px-2 text-xl disabled:opacity-40">×</button>
      </div>
      <div className="p-5 overflow-y-auto space-y-4">
        {queueBusy && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
          <p className="text-sm text-amber-900">{runnerState?.queue?.active ? 'Hàng đợi cũ đang chạy hoặc chờ giãn cách. Bạn có thể chọn bài và nhóm, rồi dừng hàng đợi cũ trước khi chạy song song.' : 'Đang dừng lượt đăng cũ. Chờ xử lý xong để tránh hai lượt cùng điều khiển một tài khoản.'}</p>
          <button type="button" disabled={stopping || busy || !runnerState?.queue?.active} onClick={() => void stopExistingQueue()} className="rounded-lg px-3 py-2 bg-white border border-amber-300 text-sm font-semibold text-amber-900 disabled:opacity-50">{stopping || !runnerState?.queue?.active ? 'Đang dừng…' : 'Dừng hàng đợi cũ'}</button>
        </div>}
        <p className="text-sm">Chọn nội dung và nhóm riêng dưới mỗi tài khoản. Ảnh/video đi kèm đúng bài đã chọn. Mỗi nhóm chỉ xuất hiện một lần trong lượt này.</p>
        {!posts.length && <p className="text-sm text-amber-800">Chưa có bài viết. Đóng hộp thoại, soạn nội dung và tải ảnh trong Bài 1, Bài 2… rồi quay lại chọn bài cho từng hồ sơ.</p>}
        {profiles.length < 2 && <p className="text-amber-800 bg-amber-50 p-3 rounded-lg text-sm">Cần ít nhất 2 hồ sơ cá nhân. Thêm và đăng nhập hồ sơ trong Tài khoản &amp; Proxy.</p>}
        <fieldset disabled={busy || sealed} className="space-y-3 disabled:opacity-70">
          {profiles.map(account => {
            const chosen = selections[account.id];
            const accountGroups = groups.filter(group => group.facebookAccountId === account.id);
            const available = accountGroups.filter(group => !selectedKeys.has(parallelGroupKey(group)) || chosen?.includes(group.id));
            return <div key={account.id} className="border border-slate-200 rounded-xl p-3">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={Boolean(chosen)} disabled={!chosen && Object.keys(selections).length >= 10}
                  onChange={() => setSelections(previous => { const next = { ...previous }; if (next[account.id]) delete next[account.id]; else next[account.id] = []; return next; })} />
                {account.displayName}<span className="font-normal text-slate-500">({chosen?.length ?? 0}/{accountGroups.length} nhóm)</span>
              </label>
              {chosen && <div className="mt-3 space-y-2">
                <p className="font-semibold text-xs">Nội dung &amp; ảnh cho {account.displayName}</p>
                <div className="max-h-48 overflow-y-auto grid sm:grid-cols-2 gap-2 mb-3">
                  {posts.map(post => <label key={post.id} className="border border-slate-200 rounded-lg p-2 flex gap-2 items-start text-xs">
                    <input type="checkbox" checked={(accountPostIds[account.id] ?? []).includes(post.id)} onChange={() => setAccountPostIds(previous => ({ ...previous, [account.id]: (previous[account.id] ?? []).includes(post.id) ? previous[account.id].filter(id => id !== post.id) : [...(previous[account.id] ?? []), post.id] }))} />
                    <span className="min-w-0"><span className="font-semibold block">{post.slotNumber ? `Bài ${post.slotNumber}` : post.savedName || 'Bài đã lưu'} · {post.media.length} ảnh/video</span><span className="block text-slate-600 line-clamp-2 mt-1">{post.content || post.linkUrl || 'Bài có ảnh/video'}</span>
                      {post.media[0] && <MediaPreview media={post.media[0]} className="w-16 h-12 object-cover rounded mt-1" />}
                    </span>
                  </label>)}
                </div>
                <p className="font-semibold text-xs">Nhóm của {account.displayName}</p>
                {!accountGroups.length && <p className="text-xs text-amber-700">Chưa có nhóm gắn với hồ sơ này. Đóng hộp thoại, chọn hồ sơ và lấy nhóm Facebook trước.</p>}
                {accountGroups.length > 0 && <button type="button" className="text-xs text-blue-700 font-semibold" onClick={() => setSelections(previous => ({ ...previous, [account.id]: chosen.length ? [] : available.map(group => group.id) }))}>{chosen.length ? 'Bỏ chọn nhóm' : 'Chọn tất cả nhóm khả dụng'}</button>}
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {accountGroups.map(group => <label key={group.id} className="flex gap-2 items-start text-xs py-1">
                    <input type="checkbox" checked={chosen.includes(group.id)} disabled={!chosen.includes(group.id) && selectedKeys.has(parallelGroupKey(group))}
                      onChange={() => setSelections(previous => ({ ...previous, [account.id]: previous[account.id].includes(group.id) ? previous[account.id].filter(id => id !== group.id) : [...previous[account.id], group.id] }))} />
                    <span>{group.groupName}{!chosen.includes(group.id) && selectedKeys.has(parallelGroupKey(group)) ? ' · Đã chọn ở hồ sơ khác' : ''}</span>
                  </label>)}
                </div>
              </div>}
            </div>;
          })}
        </fieldset>
        <label className="flex gap-3 items-center text-sm">Mỗi tài khoản nghỉ giữa hai nhóm (phút)
          <input aria-label="Giãn cách mỗi tài khoản" type="number" min={1} max={1440} disabled={busy} value={delay} onChange={event => setDelay(Math.max(1, Math.min(1440, Math.round(Number(event.target.value)) || 1)))} className="w-20 border border-slate-200 rounded-lg p-2" />
        </label>
        {preview.length > 0 && <div className="bg-blue-50 rounded-lg p-3 text-xs space-y-1">
          <p className="font-semibold">Danh sách đích · {plan.length} tài khoản · {preview.length} nhóm · Tối đa 2 tài khoản chạy đồng thời</p>
          {preview.slice(0, 10).map(({ entry, pair }, index) => <p key={`${entry.account.id}-${pair.group.id}`}>{index + 1}. {entry.account.displayName} → {pair.group.groupName} · {pair.post.slotNumber ? `Bài ${pair.post.slotNumber}` : pair.post.savedName} · {pair.post.media.length} ảnh/video</p>)}
          {preview.length > 10 && <p>… còn {preview.length - 10} lượt.</p>}
          <p className="pt-2">Hết nhóm thì dừng. Bài đã gửi cần kiểm tra kết quả hoặc chờ quản trị viên duyệt trên Facebook.</p>
        </div>}
        {(error || validationError) && <p role="alert" className="text-sm text-amber-800 bg-amber-50 rounded-lg p-3">{error || validationError}</p>}
      </div>
      <div className="border-t border-slate-200 p-4 flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm">Đóng</button>
        <button type="button" disabled={busy || stopping || queueBusy || Boolean(validationError)} onClick={() => void start()} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-40">{busy ? 'Đang chuẩn bị…' : created.current.size ? 'Tiếp tục bằng tác vụ đã lưu' : 'Tạo & chạy song song'}</button>
      </div>
    </section>
  </div>;
}
