import React, { useState } from 'react';
import { useApp } from '../../state/AppContext';
import { readGroupsFromBrowser, type FacebookGroupRead } from '../../services/extensionBridge';
import { normalizeFacebookGroupUrl } from '../../utils/validation';

export function FacebookGroupsImportModal({ onClose }: { onClose: () => void }) {
  const { currentUser, groups, importGroups, addToast } = useApp();
  const [rows, setRows] = useState<FacebookGroupRead[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [scanned, setScanned] = useState(false);
  const existing = new Set(groups.map(g => normalizeFacebookGroupUrl(g.groupUrl)?.toLowerCase()));
  const candidates = rows.filter(g => !existing.has(g.groupUrl.toLowerCase()));
  const scan = async () => {
    if (!currentUser) return;
    setBusy(true); setError('');
    try {
      const data = await readGroupsFromBrowser(currentUser.id, 'scan-groups');
      const unique = [...new Map(data.map(g => [g.groupUrl.toLowerCase(), g])).values()];
      setRows(unique); setSelected(new Set(unique.filter(g => !existing.has(g.groupUrl.toLowerCase())).map(g => g.groupUrl))); setScanned(true);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(''); let saved = 0, skipped = 0;
    try {
      const chosen = candidates.filter(g => selected.has(g.groupUrl));
      for (let start = 0; start < chosen.length; start += 25) {
        const result = await importGroups(chosen.slice(start, start + 25).map(g => ({ ...g, memberCount: null, requiresApproval: null, notes: null })));
        if (!result.ok || !result.data) throw Error(result.error ?? 'Không lưu được danh sách nhóm.');
        saved += result.data.inserted.length; skipped += result.data.skippedCount;
      }
      addToast('info', `Đã nhập ${saved} nhóm`, skipped ? `${skipped} nhóm bị từ chối do trùng, dữ liệu không hợp lệ hoặc giới hạn.` : undefined);
      if (skipped) setError(`${skipped} nhóm chưa lưu được. Danh sách hiện tại đã cập nhật; kiểm tra rồi thử lại.`);
      else onClose();
    } catch (cause) { setError(`Đã lưu ${saved} nhóm. ${(cause as Error).message}`); }
    finally { setBusy(false); }
  };
  return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/45 p-4" role="dialog" aria-modal="true" aria-label="Lấy nhóm từ Facebook">
    <div className="w-full max-w-xl rounded-xl bg-white p-5 space-y-4">
      <h3 className="text-sm font-bold">Lấy nhóm từ Facebook đang đăng nhập</h3>
      <p className="text-xs text-slate-500">Dùng extension 1.2.0 đã ghép nối. Bấm “Cho phép đọc nhóm Facebook” trong extension trước. Tool mở mục Nhóm của bạn, đọc danh sách hiển thị rồi cho bạn chọn để lưu. Facebook có thể chưa tải đủ mọi nhóm.</p>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      <button disabled={busy} className="text-xs font-semibold text-blue-600 disabled:opacity-50" onClick={() => void scan()}>{busy ? 'Đang xử lý…' : 'Lấy danh sách nhóm'}</button>
      {scanned && <>
        <p className="text-xs text-slate-500">Đọc được {rows.length} nhóm; {rows.length - candidates.length} nhóm đã có trong tool. Bạn có thể cuộn trang Facebook rồi đọc lại nếu còn thiếu.</p>
        <label className="flex gap-2 text-xs"><input type="checkbox" disabled={busy || !candidates.length} checked={candidates.length > 0 && candidates.every(g => selected.has(g.groupUrl))} onChange={event => setSelected(event.target.checked ? new Set(candidates.map(g => g.groupUrl)) : new Set())}/>Chọn tất cả nhóm mới</label>
        <div className="max-h-64 overflow-auto space-y-2 border border-slate-200 rounded-lg p-3">{candidates.map(g => <label key={g.groupUrl} className="flex gap-2 text-xs"><input type="checkbox" disabled={busy} checked={selected.has(g.groupUrl)} onChange={event => setSelected(prev => { const next = new Set(prev); if (event.target.checked) next.add(g.groupUrl); else next.delete(g.groupUrl); return next; })}/><span><strong>{g.groupName}</strong><span className="block break-all text-slate-500">{g.groupUrl}</span></span></label>)}</div>
      </>}
      <div className="flex justify-end gap-3 text-xs"><button disabled={busy} onClick={onClose}>Đóng</button><button disabled={busy || !candidates.some(g => selected.has(g.groupUrl))} onClick={() => void save()} className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50">Nhập nhóm đã chọn</button></div>
    </div>
  </div>;
}
