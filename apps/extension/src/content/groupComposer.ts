// Bundled as a standalone script for Chrome's ISOLATED world. No page tokens,
// private endpoints, cookies, keyboard simulation or protection bypasses.
(() => {
  const global=globalThis as typeof globalThis & {fbPostProComposer?:boolean};
  if(global.fbPostProComposer)return;global.fbPostProComposer=true;
  type Run={token:string;path:string;text:string;dialog:HTMLElement|null;submitted:boolean;cancelled:boolean;files:File[];chunks:Uint8Array[];chunkBytes:number;expectedChunks:number};
  let run:Run|null=null;
  const visible=(e:Element)=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const normalize=(text:string)=>text.replace(/\u00a0/g,' ').replace(/\r\n/g,'\n').trim();
  const guard=()=>{
    if(!run||run.cancelled)throw Error('CANCELLED');
    if(/checkpoint|challenge|captcha|login/i.test(location.pathname)||[...document.querySelectorAll('input[type=password],iframe[src*="captcha"]')].some(visible))throw Error('AUTH_REQUIRED');
    if(location.origin!=='https://www.facebook.com'||location.pathname.replace(/\/$/,'')!==run.path)throw Error('DOM_CHANGED');
    const alerts=[...document.querySelectorAll('[role=alert]')].filter(visible).map(e=>e.textContent??'').join(' ');
    if(/temporarily blocked|account restricted|try again later|tạm thời bị chặn|tài khoản bị hạn chế|thử lại sau/i.test(alerts))throw Error('RESTRICTION');
  };
  const wait=<T>(find:()=>T|null,ms=20000):Promise<T>=>new Promise((resolve,reject)=>{
    let done=false;const end=(error?:unknown,value?:T)=>{if(done)return;done=true;observer.disconnect();clearTimeout(timer);clearInterval(cancelCheck);error?reject(error):resolve(value!);};
    const check=()=>{try{guard();const found=find();if(found)end(undefined,found);}catch(error){end(error);}};
    const observer=new MutationObserver(check),timer=setTimeout(()=>end(Error('DOM_CHANGED')),ms),cancelCheck=setInterval(check,500);
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});check();
  });
  const buttons=(root:Element,pattern:RegExp)=>[...root.querySelectorAll<HTMLElement>('[role=button],button')].filter(e=>visible(e)&&pattern.test((e.getAttribute('aria-label')||e.innerText||'').trim()));
  const editor=()=>{const editors=[...run!.dialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].filter(visible);if(editors.length!==1)throw Error('COMPOSER_UNAVAILABLE');return editors[0];};
  const postButton=()=>{const found=buttons(run!.dialog!,/^(Post|Đăng)$/i).filter(e=>e.getAttribute('aria-disabled')!=='true'&&!(e instanceof HTMLButtonElement&&e.disabled));if(found.length!==1)return null;return found[0];};
  const execute=async(message:any)=>{
    if(message.command==='begin'){
      if(run&&!run.cancelled)throw Error('COMPOSER_UNAVAILABLE');
      const expected=new URL(message.url);if(expected.origin!=='https://www.facebook.com'||!/^\/groups\/[^/]+\/?$/.test(expected.pathname))throw Error('DOM_CHANGED');
      run={token:message.token,path:expected.pathname.replace(/\/$/,''),text:String(message.text),dialog:null,submitted:false,cancelled:false,files:[],chunks:[],chunkBytes:0,expectedChunks:0};guard();
      // Never replace an editor the user already opened or populated.
      if([...document.querySelectorAll('[role=dialog]')].some(visible))throw Error('COMPOSER_UNAVAILABLE');
      const candidates=buttons(document.querySelector('[role=main]')??document.body,/^(Write something|Create post|Write post|Viết gì đó|Bạn viết gì đi|Viết bài|Tạo bài viết|What's on your mind|Bạn đang nghĩ gì)([.\s…?].*)?$/i);
      if(candidates.length!==1)throw Error('COMPOSER_UNAVAILABLE');candidates[0].click();
      run.dialog=await wait(()=>{const found=[...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter(e=>visible(e)&&e.querySelector('[contenteditable=true][role=textbox]'));return found.length===1?found[0]:null;});
      const input=editor();if(normalize(input.innerText))throw Error('CONTENT_MISMATCH');input.focus();
      if(run.text&&!document.execCommand('insertText',false,run.text))throw Error('CONTENT_MISMATCH');
      if(normalize(input.innerText)!==normalize(run.text))throw Error('CONTENT_MISMATCH');return {ready:true};
    }
    if(!run||message.token!==run.token)throw Error('CANCELLED');
    if(message.command==='cancel'){run.cancelled=true;return {cancelled:true};}
    guard();if(run.submitted)throw Error('CANCELLED');
    if(message.command==='file-begin'){
      if(run.chunks.length)throw Error('MEDIA_FAILED');
      run.expectedChunks=Number(message.chunks);run.chunkBytes=0;return {ready:true};
    }
    if(message.command==='file-chunk'){
      if(message.index!==run.chunks.length||typeof message.data!=='string'||message.data.length>1400000)throw Error('MEDIA_FAILED');
      const data=Uint8Array.from(atob(message.data),c=>c.charCodeAt(0));run.chunkBytes+=data.byteLength;
      if(run.chunkBytes>104857600)throw Error('MEDIA_FAILED');run.chunks.push(data);return {received:true};
    }
    if(message.command==='file-end'){
      if(run.chunks.length!==run.expectedChunks||run.chunkBytes!==message.size)throw Error('MEDIA_FAILED');
      run.files.push(new File(run.chunks.map(chunk=>chunk.buffer as ArrayBuffer),String(message.name),{type:message.mime}));run.chunks=[];run.chunkBytes=0;return {received:true};
    }
    if(message.command==='attach'){
      const findInput=()=>[...run!.dialog!.querySelectorAll<HTMLInputElement>('input[type=file]')].filter(e=>run!.files.every(file=>!e.accept||e.accept.split(',').some(part=>{const accept=part.trim();return accept==='*/*'||accept===file.type||accept===file.type.split('/')[0]+'/*'||file.name.toLowerCase().endsWith(accept.toLowerCase())&&accept.startsWith('.');}))).find(e=>run!.files.length===1||e.multiple)??null;
      if(!findInput()){const photo=buttons(run.dialog!,/^(Photo\/video|Ảnh\/video|Photo\/Video|Ảnh hoặc video)$/i);if(photo.length!==1)throw Error('MEDIA_FAILED');photo[0].click();}
      const input=await wait(findInput),files=new DataTransfer();for(const file of run.files)files.items.add(file);input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>{
        const busy=[...run!.dialog!.querySelectorAll('[role=progressbar],[aria-busy=true]')].some(visible);
        const attached=buttons(run!.dialog!,/^(Remove photo|Remove video|Remove attachment|Xóa ảnh|Xóa video|Gỡ ảnh|Gỡ video)/i).length;
        return !busy&&attached>=run!.files.length&&postButton()?true:null;
      },60000);run.files=[];return {attached:true};
    }
    if(message.command==='submit'){
      if(normalize(editor().innerText)!==normalize(run.text))throw Error('CONTENT_MISMATCH');
      const button=postButton();if(!button)throw Error('DOM_CHANGED');
      // Mark before the click: navigation/timeout after this point is uncertain,
      // and this run can never click Post a second time.
      run.submitted=true;button.click();return {submitted:true};
    }
    throw Error('DOM_CHANGED');
  };
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(sender.id!==chrome.runtime.id||message?.kind!=='FB_POST_PRO_BROWSER')return false;
    void execute(message).then(data=>respond({ok:true,data})).catch(error=>respond({ok:false,error:error instanceof Error?error.message:'DOM_CHANGED'}));return true;
  });
})();
