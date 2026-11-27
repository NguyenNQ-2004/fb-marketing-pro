import { getSession, saveSession } from '../storage/session';
import { createBrowserPublisher } from './browserPublisher';
import { readFacebookGroups } from './groupReader';
import { readFacebookProfile } from './profileReader';
import { autoConnect } from './autoConnect';
import { syncOpenedFacebookProfile } from './autoProfileSync';
import { syncOpenedFacebookGroups } from './autoGroupSync';
let queue:Promise<unknown>=Promise.resolve();
const serial=<T>(fn:()=>Promise<T>)=>{const next=queue.then(fn,fn);queue=next.catch(()=>{});return next;};
async function api(path:string,method='GET',body?:unknown){const session=await getSession();if(!session)throw Error('Chưa ghép nối thiết bị.');if(new Date(session.expiresAt)<=new Date()){await saveSession(null);throw Error('Phiên thiết bị hết hạn. Hãy ghép nối lại.');}const response=await fetch(session.base+'/extension'+path,{method,headers:{Authorization:`Device ${session.token}`,...(method!=='GET'?{'Content-Type':'application/json','X-CSRF-Protection':'1'}:{})},...(method!=='GET'?{body:JSON.stringify(body??{})}:{})});const result=await response.json();if(!response.ok){if(response.status===401)await saveSession(null);throw Error(result.error?.message??'Không thể kết nối API.');}return result.data;}
async function nextQueuedItemId(){
  const tasks=await api('/tasks') as any[];
  const item=tasks.flatMap(task=>task.items??[]).find(candidate=>['PENDING','WAITING_CONFIRMATION'].includes(candidate.status));
  return item?.id as string|undefined;
}
const queueNextQueuedItem=()=>{void serial(nextQueuedItemId).then(itemId=>{if(itemId)return publisher.start(itemId);}).catch(()=>{});};
const scheduleNextQueuedItem=()=>{void chrome.storage.local.get('postDelayMinutes').then(({postDelayMinutes})=>{const minutes=Number.isInteger(postDelayMinutes)&&postDelayMinutes>=1&&postDelayMinutes<=1440?postDelayMinutes:2;return chrome.alarms.create('auto-next-post',{when:Date.now()+minutes*60000});});};
const publisher=createBrowserPublisher((path,method,body)=>serial(()=>api(path,method,body)),scheduleNextQueuedItem);
const recovery=publisher.recover().catch(()=>{});
const refreshAccountsPage=async()=>{const tabs=await chrome.tabs.query({url:'https://fb-marketing-pro.vercel.app/accounts*'});await Promise.all(tabs.map(tab=>tab.id?chrome.tabs.reload(tab.id).catch(()=>{}):Promise.resolve()));};
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (!sender.url || new URL(sender.url).origin !== 'https://fb-marketing-pro.vercel.app' || !['resolve-group','scan-groups','read-profile'].includes(message?.action)) return false;
  void (async () => {
    const session = await getSession();
    if (!session || new Date(session.expiresAt) <= new Date() || session.base !== 'https://fb-marketing-pro.vercel.app/api' || session.device.userId !== message.userId)
      throw Error('Hãy ghép nối extension với đúng tài khoản web này trước.');
    // Do not wait behind a long group scan before reading the current profile.
    // The live device/session checks above and the subsequent device-authenticated
    // API calls still bind this operation to the same web user.
    void serial(heartbeat).catch(() => {});
    const attempt = await publisher.state();
    if (attempt && ['OPENING','PREPARING','SUBMITTING'].includes(attempt.phase)) throw Error('Đang đăng bài. Hãy đợi lượt đăng kết thúc rồi đọc nhóm.');
    const data = message.action === 'read-profile' ? await readFacebookProfile() : await readFacebookGroups(message.action, message.url);
    if (sender.tab?.id) await chrome.tabs.update(sender.tab.id, { active: true }).catch(() => {});
    return data;
  })().then(data => respond({ ok: true, data })).catch(error => respond({ ok: false, error: error.message }));
  return true;
});
async function heartbeat(){const session=await getSession();if(!session)return;const data=await api('/heartbeat','POST');await saveSession({...session,token:data.deviceToken,expiresAt:data.expiresAt});}
chrome.runtime.onInstalled.addListener(()=>{void chrome.alarms.create('heartbeat',{periodInMinutes:1});});
chrome.runtime.onStartup.addListener(()=>{void chrome.alarms.create('heartbeat',{periodInMinutes:1});});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='heartbeat')void serial(heartbeat).catch(()=>{});if(alarm.name==='auto-next-post')queueNextQueuedItem();});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url?.startsWith('https://www.facebook.com/'))
    void serial(async () => {
      const profile=await syncOpenedFacebookProfile((path, method, body) => api(path, method, body));
      if(profile) await refreshAccountsPage();
      await syncOpenedFacebookGroups((path, method, body) => api(path, method, body));
    }).then(queueNextQueuedItem).catch(() => {});
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||sender.tab)return false;
  if(message.action==='browser-start'||message.action==='browser-stop'){
    void (async()=>{await recovery;return message.action==='browser-start'?publisher.start(String(message.itemId)):publisher.cancel();})().then(data=>respond({ok:true,data})).catch(error=>respond({ok:false,error:error.message}));return true;
  }
  void serial(async()=>{
    if(message.action==='auto-connect') {
      const result = await autoConnect(heartbeat, () => publisher.cancel(), message.force === true);
      if (result.paired) void serial(async () => {
        const profile=await syncOpenedFacebookProfile((path, method, body) => api(path, method, body));
        if(profile || (await chrome.storage.local.get('autoProfileSnapshot')).autoProfileSnapshot) await refreshAccountsPage();
        await syncOpenedFacebookGroups((path, method, body) => api(path, method, body));
      }).then(queueNextQueuedItem).catch(() => {});
      return result;
    }
    if(message.action==='pair'){
      const base=String(message.base).replace(/\/$/,'');const parsed=new URL(base);if(!(parsed.protocol==='https:'||parsed.protocol==='http:'&&['localhost','127.0.0.1'].includes(parsed.hostname))||parsed.pathname!=='/api'||parsed.search||parsed.hash||parsed.username||parsed.password)throw Error('Dùng URL HTTPS của API, kết thúc bằng /api.');
      const r=await fetch(base+'/extension/pair',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Protection':'1'},body:JSON.stringify({code:message.code,deviceName:'Chrome Companion',extensionVersion:chrome.runtime.getManifest().version})});const result=await r.json();if(!r.ok)throw Error(result.error?.message??'Ghép nối thất bại.');await saveSession({base,token:result.data.deviceToken,expiresAt:result.data.expiresAt,device:result.data.device});await chrome.alarms.create('heartbeat',{periodInMinutes:1});return {paired:true};
    }
    if(message.action==='state'){const session=await getSession(), local=await chrome.storage.local.get(['autoProfileSnapshot','autoGroupCount','postDelayMinutes']);return session?{paired:true,device:session.device,base:session.base,tasks:await api('/tasks'),browserAttempt:await publisher.state(),browserProfile:local.autoProfileSnapshot??null,autoGroupCount:local.autoGroupCount??null,postDelayMinutes:local.postDelayMinutes??2}:{paired:false,tasks:[]};}
    if(message.action==='set-post-delay'){const minutes=Number(message.minutes);if(!Number.isInteger(minutes)||minutes<1||minutes>1440)throw Error('Thời gian chờ phải từ 1 đến 1.440 phút.');await chrome.storage.local.set({postDelayMinutes:minutes});return {minutes};}
    if(message.action==='confirm'){if(!['SUCCESS','FAILED','NEEDS_REVIEW'].includes(message.status))throw Error('Kết quả không hợp lệ.');return api(`/items/${message.itemId}/confirm`,'POST',{status:message.status,resultPostUrl:message.resultPostUrl||null,errorMessage:message.errorMessage||null});}
    if(['pause','resume','cancel'].includes(message.action)){if(message.action!=='resume')await publisher.cancel();return api(`/tasks/${message.taskId}/${message.action}`,'POST');}
    if(message.action==='disconnect'){await publisher.cancel();try{await api('/disconnect','POST');}finally{await saveSession(null);await chrome.storage.local.set({autoConnectDisabled:true});}return {disconnected:true};}
    if(message.action==='dashboard'){const session=await getSession();if(session)await chrome.tabs.create({url:new URL('/dashboard',session.base).href});return {};}
    throw Error('Thao tác không được hỗ trợ.');
  }).then(data=>respond({ok:true,data})).catch(error=>respond({ok:false,error:error.message}));return true;
});
