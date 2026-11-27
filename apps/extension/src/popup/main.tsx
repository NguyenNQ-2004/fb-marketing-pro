import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getTaskProgress, normalizeFacebookGroupUrl, type PublishingTask } from '@fb-marketing-pro/shared';
import './style.css';
const send=async(body:any)=>{const result=await chrome.runtime.sendMessage(body);if(!result?.ok)throw Error(result?.error??'Extension service worker unavailable.');return result.data;};
function Popup(){
  const [state,setState]=useState<any>({paired:false,tasks:[]});
  const [connecting,setConnecting]=useState(true);
  const [error,setError]=useState(''),[pending,setPending]=useState(false),[confirm,setConfirm]=useState(false);
  const [postDelay,setPostDelay]=useState('2');
  const [status,setStatus]=useState('SUCCESS'),[resultUrl,setResultUrl]=useState(''),[note,setNote]=useState('');
  const reload=async()=>{try{const next=await send({action:'state'});setState(next);setPostDelay(String(next.postDelayMinutes??2));setError('');}catch(e){setError((e as Error).message);}};
  useEffect(()=>{let disposed=false;let timer:ReturnType<typeof setInterval>|undefined;
    void (async()=>{try{await send({action:'auto-connect'});if(!disposed)await reload();}catch(e){if(!disposed)setError((e as Error).message);}finally{if(!disposed){setConnecting(false);timer=setInterval(()=>void reload(),5000);}}})();
    return()=>{disposed=true;if(timer)clearInterval(timer);};},[]);
  const action=async(body:any)=>{setPending(true);try{await send(body);await reload();return true;}catch(e){setError((e as Error).message);return false;}finally{setPending(false);}};
  const task:PublishingTask|undefined=state.tasks.find((t:PublishingTask)=>t.status!=='PAUSED'&&t.items.some(i=>['WAITING_CONFIRMATION','NEEDS_REVIEW','PENDING','PROCESSING'].includes(i.status)))??state.tasks.find((t:PublishingTask)=>t.status==='PAUSED');
  const item=task?.items.find(i=>['WAITING_CONFIRMATION','NEEDS_REVIEW','PENDING','PROCESSING'].includes(i.status));
  const progress=task?getTaskProgress(task.items):null;
  const browser=state.browserAttempt,running=browser&&['OPENING','PREPARING','SUBMITTING'].includes(browser.phase);
  const start=async()=>{
    if(!item)return;
    if(!window.confirm('Cho phép extension mở nhóm, điền nội dung/media và bấm Đăng cho đúng lượt này bằng tài khoản Facebook đang đăng nhập trong Chrome? Chỉ dùng với nhóm cho phép bạn đăng.'))return;
    setPending(true);
    try{
      const origins=['https://www.facebook.com/*',...item.mediaSnapshots.flatMap(media=>media.previewUrl?[new URL(media.previewUrl).origin+'/*']:[])];
      const allowed=await chrome.permissions.request({permissions:['scripting'],origins:[...new Set(origins)]});
      if(!allowed)throw Error('Chưa cấp quyền thao tác Facebook hoặc tải media.');
      await send({action:'browser-start',itemId:item.id});await reload();
    }catch(e){setError((e as Error).message);}finally{setPending(false);}
  };
  return <>
    <header><span className="logo">▷</span><strong>FB POST PRO</strong><small>Companion</small></header>
    <main aria-busy={pending}>
      {error&&<p role="alert" className="error">{error}</p>}
      {connecting ? <section role="status"><h2>Đang tự kết nối…</h2><p>Đang sử dụng tài khoản FB POST PRO bạn đã đăng nhập trong Chrome này.</p></section> : !state.paired?<section>
        <h2>Kết nối tự động</h2><p>Đăng nhập web FB POST PRO trong Chrome này, sau đó mở lại extension. Không cần nhập mã ghép nối.</p>
        <button disabled={pending} onClick={() => void action({action:'auto-connect',force:true})}>Kết nối lại</button>
        <button className="secondary" onClick={() => void chrome.tabs.create({url:'https://fb-marketing-pro.vercel.app/login'})}>Mở web FB POST PRO</button>
      </section>:<>
        <div className="connection"><span className="dot"/>Thiết bị đã ghép nối<button className="link" onClick={()=>void action({action:'dashboard'})}>Dashboard ↗</button></div>
        {state.device?.webDisplayName && <p>Tài khoản web: {state.device.webDisplayName}</p>}
        {state.browserProfile && <p>Facebook tự nhận diện: {state.browserProfile.displayName}</p>}
        {typeof state.autoGroupCount === 'number' && <p>Nhóm đã tự đồng bộ: {state.autoGroupCount}</p>}
        <label>Chờ giữa mỗi nhóm (phút)<input type="number" min="1" max="1440" value={postDelay} disabled={pending||running} onChange={e=>setPostDelay(e.target.value)} onBlur={()=>void action({action:'set-post-delay',minutes:Number(postDelay)})}/></label>
        {browser&&<section role="status"><strong>{browser.phase}</strong><p>{browser.message}</p>{running&&<button className="danger" disabled={pending} onClick={()=>void action({action:'browser-stop'})}>Dừng đăng tự động</button>}</section>}
        {task&&item?<section>
          <div className="row"><h2>Tác vụ cần xử lý</h2><span className="badge">{task.status}</span></div>
          <p>{item.destinationNameSnapshot}</p>
          <div className="progress"><i style={{width:progress!.progressPercent+'%'}}/></div><small>{progress!.completed}/{progress!.total} thành công</small>
          <article>{item.contentSnapshot}{item.linkSnapshot&&<p>{item.linkSnapshot}</p>}{item.mediaSnapshots.map(media=>media.previewUrl?<a key={media.id} href={media.previewUrl} target="_blank" rel="noreferrer">{media.originalName}</a>:<p key={media.id}>{media.originalName} — tải từ Dashboard</p>)}</article>
          <button disabled={pending||running||task.status==='PAUSED'||!['PENDING','WAITING_CONFIRMATION'].includes(item.status)} onClick={()=>void start()}>Đăng tự động lượt này</button>
          <p className="notice">Dùng phiên Facebook đang đăng nhập trong Chrome. Extension tự điền và bấm Đăng; kết quả vẫn cần kiểm tra vì bài có thể chờ quản trị viên duyệt.</p>
          <div className="row">
            <button disabled={pending||task.status==='PAUSED'||running} onClick={()=>void navigator.clipboard.writeText([item.contentSnapshot,item.linkSnapshot].filter(Boolean).join('\n\n')).catch(()=>setError('Hãy sao chép nội dung thủ công.'))}>Sao chép</button>
            <button disabled={pending||task.status==='PAUSED'||running} onClick={()=>{const url=normalizeFacebookGroupUrl(item.destinationUrlSnapshot);if(url)void chrome.tabs.create({url});}}>Mở nhóm ↗</button>
          </div>
          <button disabled={pending||task.status==='PAUSED'||item.status==='PROCESSING'} onClick={()=>setConfirm(true)}>Xác nhận kết quả đã kiểm tra</button>
          <div className="row">
            <button className="secondary" disabled={pending} onClick={()=>void action({action:task.status==='PAUSED'?'resume':'pause',taskId:task.id})}>{task.status==='PAUSED'?'Tiếp tục':'Tạm dừng'}</button>
            <button className="danger" disabled={pending} onClick={()=>{if(window.confirm('Hủy các lượt chưa thực hiện?'))void action({action:'cancel',taskId:task.id});}}>Hủy tác vụ</button>
          </div>
          {confirm&&<form onSubmit={async e=>{e.preventDefault();if(await action({action:'confirm',itemId:item.id,status,resultPostUrl:resultUrl,errorMessage:note}))setConfirm(false);}}>
            <label>Kết quả<select value={status} onChange={e=>setStatus(e.target.value)}><option value="SUCCESS">Đã thấy bài đăng thành công</option><option value="FAILED">Chưa đăng / thất bại đã xác định</option><option value="NEEDS_REVIEW">Chưa xác định — cần kiểm tra</option></select></label>
            <label>URL bài đăng<input type="url" value={resultUrl} onChange={e=>setResultUrl(e.target.value)}/></label>
            <label>Ghi chú<textarea value={note} onChange={e=>setNote(e.target.value)}/></label><button disabled={pending}>Lưu xác nhận</button>
          </form>}
        </section>:<section><h2>Không có tác vụ cần xử lý</h2><p>Chỉ nhận tác vụ nhóm đủ điều kiện từ tài khoản của bạn.</p></section>}
        <button className="secondary" disabled={pending} onClick={()=>void action({action:'disconnect'})}>Ngắt kết nối thiết bị</button>
      </>}
    </main><footer>Group publishing • Không thu thập cookie Facebook</footer>
  </>;
}
createRoot(document.getElementById('root')!).render(<Popup/>);
