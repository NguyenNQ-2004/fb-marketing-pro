import { createCipheriv, createDecipheriv, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ApiError } from '../../lib/errors.ts';
import { SupabaseMediaStorage } from './supabaseStorage.ts';
export const unavailable = (module: string) => new ApiError(503, 'CONFIGURATION_REQUIRED', `${module} is not configured or authorized.`);
function encryptionKey() { const key = Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY ?? '', 'base64'); if (key.length !== 32) throw unavailable('Credential encryption'); return key; }
export function encryptCredential(value: unknown) { const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);const body=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return ['v1',iv.toString('base64'),cipher.getAuthTag().toString('base64'),body.toString('base64')].join('.'); }
export function decryptCredential(value: string) { try {const [v,iv,tag,body]=value.split('.');if(v!=='v1')throw Error();const d=createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(iv,'base64'));d.setAuthTag(Buffer.from(tag,'base64'));return JSON.parse(Buffer.concat([d.update(Buffer.from(body,'base64')),d.final()]).toString('utf8')) as {token:string;expiresAt?:number};}catch{throw unavailable('Credential decryption');} }
export interface MediaStorage { put(key:string,body:Buffer,mime:string):Promise<void>; remove(key:string):Promise<void>; signed(key:string):Promise<string> }
const SIGNED_URL_TTL_MS = 120_000;
const SIGNED_URL_MAX_ENTRIES = 500;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function signedCacheKey(key: string) {
  return `${process.env.MEDIA_STORAGE_PROVIDER ?? 's3'}:${process.env.MEDIA_BUCKET ?? process.env.S3_BUCKET ?? ''}:${key}`;
}

export class S3MediaStorage implements MediaStorage {
  private client(signing=false) { if(!process.env.S3_BUCKET||!process.env.S3_ACCESS_KEY||!process.env.S3_SECRET_KEY)throw unavailable('Private object storage');const endpoint=(signing?process.env.S3_SIGNING_ENDPOINT:undefined)||process.env.S3_ENDPOINT||undefined;if(endpoint&&process.env.NODE_ENV==='production'&&new URL(endpoint).protocol!=='https:')throw unavailable('TLS object storage');return new S3Client({region:process.env.S3_REGION??'us-east-1',endpoint,forcePathStyle:process.env.S3_FORCE_PATH_STYLE==='true',credentials:{accessKeyId:process.env.S3_ACCESS_KEY,secretAccessKey:process.env.S3_SECRET_KEY}}); }
  async put(key:string,body:Buffer,mime:string){signedUrlCache.delete(signedCacheKey(key));if(process.env.MEDIA_STORAGE_PROVIDER==='supabase')return new SupabaseMediaStorage().put(key,body,mime);await this.client().send(new PutObjectCommand({Bucket:process.env.S3_BUCKET,Key:key,Body:body,ContentType:mime}));}
  async remove(key:string){signedUrlCache.delete(signedCacheKey(key));if(process.env.MEDIA_STORAGE_PROVIDER==='supabase')return new SupabaseMediaStorage().remove(key);await this.client().send(new DeleteObjectCommand({Bucket:process.env.S3_BUCKET,Key:key}));}
  async signed(key:string){
    const cKey=signedCacheKey(key), now=Date.now(), cached=signedUrlCache.get(cKey);
    if(cached && cached.expiresAt > now) return cached.url;
    const url=process.env.MEDIA_STORAGE_PROVIDER==='supabase'
      ? await new SupabaseMediaStorage().signed(key)
      : await getSignedUrl(this.client(true),new GetObjectCommand({Bucket:process.env.S3_BUCKET,Key:key}),{expiresIn:300});
    if(signedUrlCache.size>=SIGNED_URL_MAX_ENTRIES){
      const first=signedUrlCache.keys().next().value;
      if(first) signedUrlCache.delete(first);
    }
    signedUrlCache.set(cKey,{url,expiresAt:now+SIGNED_URL_TTL_MS});
    return url;
  }
}
export class MetaAdapter {
  constructor(private readonly deadline?: number) {}
  private signal(){const remaining=this.deadline===undefined?30000:this.deadline-Date.now();if(remaining<=0)throw unavailable('Publication execution deadline');return AbortSignal.timeout(Math.min(30000,remaining));}
  configured(){return Boolean(process.env.META_APP_ID&&process.env.META_APP_SECRET&&process.env.META_REDIRECT_URI&&/^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION??''));}
  private base(){if(!this.configured())throw unavailable('Official Meta OAuth');return `https://graph.facebook.com/${process.env.META_GRAPH_VERSION}`;}
  async graph(path:string,token:string,method='GET',body?:Record<string,unknown>){
    const response=await fetch(this.base()+path,{method,headers:{Authorization:`Bearer ${token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:this.signal()});
    const result=await response.json() as any;if(!response.ok||result.error)throw new ApiError(502,'META_REJECTED','Meta rejected the request; reconnect or review the granted permissions.');return result;
  }
  authorization(state:string){if(!this.configured())throw unavailable('Official Meta OAuth');const url=new URL(`https://www.facebook.com/${process.env.META_GRAPH_VERSION}/dialog/oauth`);url.search=new URLSearchParams({client_id:process.env.META_APP_ID!,redirect_uri:process.env.META_REDIRECT_URI!,state,scope:'pages_show_list,pages_read_engagement,pages_manage_posts'}).toString();return url.toString();}
  async exchange(code:string){const url=new URL(this.base()+'/oauth/access_token');url.search=new URLSearchParams({client_id:process.env.META_APP_ID!,client_secret:process.env.META_APP_SECRET!,redirect_uri:process.env.META_REDIRECT_URI!,code}).toString();const r=await fetch(url,{signal:AbortSignal.timeout(15000)});const data=await r.json() as any;if(!r.ok||!data.access_token)throw unavailable('Meta OAuth exchange');return {token:String(data.access_token),expiresAt:data.expires_in?Date.now()+data.expires_in*1000:undefined};}
  async pages(token:string){const pages:any[]=[];let after='';for(let n=0;n<100;n++){const result=await this.graph('/me/accounts?fields=id,name,picture,link,tasks,access_token'+(after?'&after='+encodeURIComponent(after):''),token);pages.push(...(result.data??[]));if(!result.paging?.next)return pages;const next=result.paging?.cursors?.after;if(!next||next===after)throw unavailable('Meta Page pagination');after=next;}throw unavailable('Meta Page pagination limit');}
  async publish(pageUid:string,credential:string,input:{content:string;link:string|null;media:{url:string;type:string}[]}){
    const grant=decryptCredential(credential);if(grant.expiresAt&&grant.expiresAt<=Date.now())throw unavailable('Expired Meta grant');
    if(input.media.some(m=>m.type==='VIDEO')){if(input.media.length!==1)throw new ApiError(422,'UNSUPPORTED_MEDIA_COMBINATION','Meta video publishing requires one video per post.');return this.graph(`/${pageUid}/videos`,grant.token,'POST',{file_url:input.media[0].url,description:input.content});}
    const attached=[];for(const media of input.media){const photo=await this.graph(`/${pageUid}/photos`,grant.token,'POST',{url:media.url,published:false});attached.push({media_fbid:photo.id});}
    return this.graph(`/${pageUid}/feed`,grant.token,'POST',{message:input.content,...(attached.length?{attached_media:attached}:input.link?{link:input.link}:{})});
  }
}
export interface PaymentProvider { checkout(order:{id:string;orderCode:string;amountVnd:number}):Promise<{checkoutUrl:string|null;qrUrl:string|null;configured:boolean}>; verify(body:Buffer,signature:string):{orderId:string;reference:string;amountVnd:number} }
export class DevelopmentPaymentProvider implements PaymentProvider {
  async checkout(_order:Parameters<PaymentProvider['checkout']>[0]){if(process.env.NODE_ENV==='production'||process.env.PAYMENT_PROVIDER!=='development')throw unavailable('Payment provider');return {checkoutUrl:null,qrUrl:null,configured:false};}
  verify(body:Buffer,signature:string){if(process.env.NODE_ENV==='production'||process.env.PAYMENT_PROVIDER!=='development'||!process.env.PAYMENT_WEBHOOK_SECRET)throw unavailable('Verified payment webhook');const digest=createHmac('sha256',process.env.PAYMENT_WEBHOOK_SECRET).update(body).digest('hex');if(!/^[a-f0-9]{64}$/.test(signature)||!timingSafeEqual(Buffer.from(signature),Buffer.from(digest)))throw new ApiError(401,'WEBHOOK_SIGNATURE_INVALID','Webhook signature is invalid.');return JSON.parse(body.toString('utf8'));}
}
