import React, { useState } from 'react';
import { useApp } from '../../state/AppContext';
import { AvatarImage } from '../AvatarImage';
import { openFacebookGroupsJoins, scanGroupsWithMeta, type BrowserFacebookProfile, type FacebookGroupRead } from '../../services/extensionBridge';
import { findDuplicateGroup, normalizeFacebookGroupUrl } from '../../utils/validation';

export function FacebookGroupsImportModal({
  selectedAccountId,
  onClose,
}: {
  selectedAccountId?: string | null;
  onClose: () => void;
}) {
  const { currentUser, accounts, groups, importGroups, createManualProfile, addToast } = useApp();
  const [rows, setRows] = useState<FacebookGroupRead[]>([]);
  const [scannedProfile, setScannedProfile] = useState<BrowserFacebookProfile | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [scanned, setScanned] = useState(false);

  const matchedAccount = scannedProfile
    ? accounts.find(
        (a) =>
          a.status !== 'DISCONNECTED' &&
          ((scannedProfile.facebookUid && a.facebookUid === scannedProfile.facebookUid) ||
            (!scannedProfile.facebookUid && a.displayName === scannedProfile.displayName))
      )
    : selectedAccountId
    ? accounts.find((a) => a.id === selectedAccountId && a.status !== 'DISCONNECTED')
    : undefined;

  const targetAccountId = matchedAccount?.id ?? (selectedAccountId || null);
  const candidates = rows.filter(
    (g) => !findDuplicateGroup(groups, g.groupUrl, g.groupUid, undefined, targetAccountId)
  );

  const scan = async () => {
    if (!currentUser) return;
    setBusy(true); setError('');
    try {
      const data = await scanGroupsWithMeta(currentUser.id);
      const unique = [...new Map(data.groups.map((g) => [g.groupUrl.toLowerCase(), g])).values()];
      setScannedProfile(data.profile);
      setRows(unique);
      const resolvedAcc = data.profile
        ? accounts.find(
            (a) =>
              a.status !== 'DISCONNECTED' &&
              ((data.profile!.facebookUid && a.facebookUid === data.profile!.facebookUid) ||
                (!data.profile!.facebookUid && a.displayName === data.profile!.displayName))
          )
        : matchedAccount;
      const scopeId = resolvedAcc?.id ?? (selectedAccountId || null);
      setSelected(
        new Set(
          unique
            .filter((g) => !findDuplicateGroup(groups, g.groupUrl, g.groupUid, undefined, scopeId))
            .map((g) => g.groupUrl)
        )
      );
      setScanned(true);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setError(''); let saved = 0, skipped = 0;
    try {
      let effectiveAccountId = targetAccountId;
      if (!effectiveAccountId && scannedProfile) {
        const createdAcc = await createManualProfile({
          displayName: scannedProfile.displayName,
          facebookUid: scannedProfile.facebookUid,
          avatarUrl: scannedProfile.avatarUrl ?? null,
        });
        if (createdAcc.ok && createdAcc.data) {
          effectiveAccountId = createdAcc.data.id;
        }
      }
      const chosen = candidates.filter((g) => selected.has(g.groupUrl));
      for (let start = 0; start < chosen.length; start += 25) {
        const result = await importGroups(
          chosen.slice(start, start + 25).map((g) => ({
            ...g,
            avatarUrl: g.avatarUrl ?? null,
            facebookAccountId: effectiveAccountId,
            memberCount: null,
            requiresApproval: null,
            notes: null,
          }))
        );
        if (!result.ok || !result.data) throw Error(result.error ?? 'Không lưu được danh sách nhóm.');
        saved += result.data.inserted.length; skipped += result.data.skippedCount;
      }
      addToast('info', `Đã lưu ${saved} nhóm lên máy chủ`, skipped ? `${skipped} nhóm bị bỏ qua do trùng, dữ liệu không hợp lệ hoặc giới hạn.` : undefined);
      if (skipped) setError(`${skipped} nhóm chưa lưu được. Danh sách hiện tại đã cập nhật; kiểm tra rồi thử lại.`);
      else onClose();
    } catch (cause) { setError(`Đã lưu ${saved} nhóm. ${(cause as Error).message}`); }
    finally { setBusy(false); }
  };

  const handleOpenFacebookJoins = async () => {
    if (!currentUser) return;
    try {
      await openFacebookGroupsJoins(currentUser.id);
    } catch {
      window.open('https://www.facebook.com/groups/joins/', '_blank', 'noopener,noreferrer');
    }
  };

  return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/45 p-4" role="dialog" aria-modal="true" aria-label="Lấy nhóm từ Facebook">
    <div className="w-full max-w-xl rounded-xl bg-white p-5 space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold">Lấy &amp; quét tiếp nhóm từ Facebook</h3>
          {(matchedAccount || scannedProfile) && (
            <div className="flex items-center gap-2 mt-1">
              <AvatarImage
                src={scannedProfile?.avatarUrl ?? matchedAccount?.avatarUrl}
                alt={scannedProfile?.displayName ?? matchedAccount?.displayName ?? 'Facebook'}
                className="w-5 h-5 rounded-full object-cover border border-slate-200 shrink-0"
                fallback={null}
              />
              <p className="text-[11px] text-blue-700">
                Lưu vào hồ sơ: <strong>{matchedAccount?.displayName ?? scannedProfile?.displayName}</strong>
              </p>
            </div>
          )}
        </div>
        <button type="button" disabled={busy} onClick={onClose} className="text-slate-400 hover:text-slate-700 text-xs">Đóng</button>
      </div>
      <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
        <p className="font-semibold">Facebook có thể chỉ tải một phần danh sách nhóm trong lần đầu.</p>
        <p>Để quét đủ hơn: bấm <strong>Mở trang Nhóm FB</strong>, cuộn xuống để Facebook tải thêm nhóm trên màn hình, rồi bấm <strong>Quét tiếp từ Facebook</strong>.</p>
      </div>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} className="h-8 px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-50" onClick={() => void scan()}>{busy ? 'Đang quét Facebook…' : scanned ? 'Quét tiếp từ Facebook' : 'Quét danh sách nhóm'}</button>
        <button type="button" disabled={busy} className="h-8 px-3 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50" onClick={() => void handleOpenFacebookJoins()}>Mở trang Nhóm FB để cuộn tải thêm ↗</button>
      </div>
      {scanned && <>
        <p className="text-xs text-slate-600">Đọc được <strong>{rows.length}</strong> nhóm trong khung hình hiện tại ({rows.length - candidates.length} nhóm đã có trong tool, <strong>{candidates.length}</strong> nhóm mới). Kết quả này chưa chắc là toàn bộ nhóm của bạn nếu Facebook chưa tải hết.</p>
        <label className="flex gap-2 text-xs"><input type="checkbox" disabled={busy || !candidates.length} checked={candidates.length > 0 && candidates.every(g => selected.has(g.groupUrl))} onChange={event => setSelected(event.target.checked ? new Set(candidates.map(g => g.groupUrl)) : new Set())}/>Chọn tất cả nhóm mới ({candidates.length})</label>
        <div className="max-h-64 overflow-auto space-y-2 border border-slate-200 rounded-lg p-3">{candidates.length === 0 ? <p className="text-xs text-slate-500">Không có nhóm mới nào trong lượt quét này. Hãy cuộn thêm trên Facebook rồi bấm Quét tiếp.</p> : candidates.map(g => <label key={g.groupUrl} className="flex items-center gap-2.5 text-xs"><input type="checkbox" disabled={busy} checked={selected.has(g.groupUrl)} onChange={event => setSelected(prev => { const next = new Set(prev); if (event.target.checked) next.add(g.groupUrl); else next.delete(g.groupUrl); return next; })}/><AvatarImage src={g.avatarUrl} alt={g.groupName} className="w-7 h-7 rounded-md object-cover border border-slate-200 shrink-0" fallback={<span className="w-7 h-7 rounded-md bg-slate-100 text-slate-400 inline-flex items-center justify-center shrink-0"><span className="material-symbols-outlined text-[15px]">groups</span></span>} /><span className="min-w-0 flex-1"><strong className="block truncate">{g.groupName}</strong><span className="block truncate text-slate-500">{g.groupUrl}</span></span></label>)}</div>
      </>}
      <div className="flex justify-end gap-3 text-xs"><button type="button" disabled={busy} onClick={onClose}>Đóng</button><button type="button" disabled={busy || !candidates.some(g => selected.has(g.groupUrl))} onClick={() => void save()} className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50">Lưu nhóm đã chọn</button></div>
    </div>
  </div>;
}
