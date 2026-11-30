import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { rateLimit, type Store } from 'express-rate-limit';
import { z } from 'zod';
import type { PrismaClient } from '@fb-marketing-pro/database';
import { normalizeFacebookGroupUrl, hasSpintax, resolveSpintax, shuffleArray } from '@fb-marketing-pro/shared';
import type { Config } from '../../config/env.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { validate } from '../auth/validation.ts';
import { opaqueToken, tokenHash } from '../../lib/tokens.ts';
import { CoreService, activePlan, fail, record, taskInclude, taskDTO, json } from '../core/service.ts';
import { S3MediaStorage } from '../core/adapters.ts';
import { browserRoutes } from './browser.ts';
export function extensionRoutes(db:PrismaClient,config:Config,storeFactory?:(namespace:string)=>Store){const router=Router(),core=new CoreService(db),web=requireAuth(db,config);const send=(res:any,data:any)=>res.json({data:json(data)});const publicDevice=(d:any)=>({id:d.id,userId:d.userId,deviceName:d.deviceName,extensionVersion:d.extensionVersion,lastSeenAt:d.lastSeenAt,revokedAt:d.revokedAt,tokenExpiresAt:d.tokenExpiresAt,createdAt:d.createdAt});
  router.post('/pairing-code',web,async(req,res)=>{const token=opaqueToken();await db.authChallenge.create({data:{userId:req.auth!.userId,purpose:'DEVICE_PAIRING',tokenHash:tokenHash(token),expiresAt:new Date(Date.now()+300000)}});send(res,{code:token,expiresIn:300});});
  router.post('/pair',rateLimit({windowMs:900000,limit:15,...(storeFactory?{store:storeFactory('extension-pair')} : {}),standardHeaders:'draft-8',legacyHeaders:false}),async(req,res)=>{const input=validate(z.object({code:z.string().regex(/^[A-Za-z0-9_-]{43}$/),deviceName:z.string().min(1).max(100),extensionVersion:z.string().min(1).max(30),previousDeviceId:z.uuid().nullable().optional()}).strict(),req.body);const challenge=await db.authChallenge.findUnique({where:{tokenHash:tokenHash(input.code)}});if(!challenge||challenge.purpose!=='DEVICE_PAIRING')throw fail('INVALID_PAIRING','Pairing code is invalid.',400);const token=opaqueToken();const device=await core.transaction(challenge.userId,async tx=>{await activePlan(tx,challenge.userId);const claimed=await tx.authChallenge.updateMany({where:{id:challenge.id,usedAt:null,expiresAt:{gt:new Date()}},data:{usedAt:new Date()}});if(!claimed.count)throw fail('INVALID_PAIRING','Code expired or already used.',400);if(input.previousDeviceId){const replaced=await tx.extensionDevice.updateMany({where:{id:input.previousDeviceId,userId:challenge.userId,revokedAt:null},data:{revokedAt:new Date()}});if(replaced.count)await record(tx,challenge.userId,'DEVICE_REPLACED','extension_devices',input.previousDeviceId);}const d=await tx.extensionDevice.create({data:{userId:challenge.userId,deviceName:input.deviceName,extensionVersion:input.extensionVersion,deviceTokenHash:tokenHash(token),lastSeenAt:new Date()}});await record(tx,challenge.userId,'DEVICE_PAIRED','extension_devices',d.id);return d;});send(res,{device:publicDevice(device),deviceToken:token,expiresAt:device.tokenExpiresAt});});
  router.get('/remote-config',(_req,res)=>{
    res.setHeader('Cache-Control','public, max-age=300');
    send(res,{
      version:1,
      latestExtensionVersion:process.env.LATEST_EXTENSION_VERSION??'1.9.3',
      minExtensionVersion:'1.8.0',
      commandTimeouts:{attachMs:100000,submitMs:105000,tabLoadMs:30000},
      patterns:{
        photoButtonLabels:['Ảnh/video','Photo/video','Ảnh / video','Thêm ảnh','Add photos','Photos'],
        submitLabels:['Đăng','Post','Gửi','Submit'],
        restrictionExtra:[],
        authExtra:[],
        uploadErrorExtra:[],
        nonPostableExtra:[],
      },
    });
  });
  router.get('/devices',web,async(req,res)=>send(res,(await db.extensionDevice.findMany({where:{userId:req.auth!.userId}})).map(publicDevice)));router.delete('/devices/:id',web,async(req,res)=>{const id=validate(z.uuid(),req.params.id);await core.transaction(req.auth!.userId,async tx=>{const d=await tx.extensionDevice.findFirst({where:{id,userId:req.auth!.userId}});if(!d)throw fail('NOT_FOUND','Device not found.',404);if(!d.revokedAt)await tx.extensionDevice.update({where:{id},data:{revokedAt:new Date()}});await record(tx,req.auth!.userId,'DEVICE_REVOKED','extension_devices',id);});send(res,{revoked:true});});
  router.use(async(req,_res,next)=>{const token=req.headers.authorization?.match(/^Device ([A-Za-z0-9_-]{43})$/)?.[1];if(!token)throw fail('DEVICE_UNAUTHENTICATED','Device authentication is required.',401);const d=await db.extensionDevice.findUnique({where:{deviceTokenHash:tokenHash(token)},include:{user:true}});if(!d||d.revokedAt||d.tokenExpiresAt<=new Date()||d.user.status!=='ACTIVE')throw fail('DEVICE_REVOKED','Device is expired or revoked.',401);(req as any).device=d;next();});
  router.use(browserRoutes(db));
  router.post('/heartbeat',async(req,res)=>{const device=(req as any).device;const ver=typeof req.body?.extensionVersion==='string'&&/^\d+\.\d+\.\d+(?:[-+.\w]{0,20})?$/.test(req.body.extensionVersion.trim())?req.body.extensionVersion.trim().slice(0,30):undefined;const token=opaqueToken();const updated=await db.extensionDevice.updateMany({where:{id:device.id,revokedAt:null,deviceTokenHash:device.deviceTokenHash,tokenExpiresAt:{gt:new Date()}},data:{lastSeenAt:new Date(),deviceTokenHash:tokenHash(token),...(ver?{extensionVersion:ver}:{})}});if(updated.count!==1)throw fail('DEVICE_SESSION_CHANGED','Device session changed; pair again.',401);send(res,{deviceToken:token,expiresAt:device.tokenExpiresAt});});
  const imageUrl=z.string().url().max(2048).refine(v=>/^https?:/.test(v));
  const isPlaceholderProfileName=(name:string)=>/^Facebook #\d+$/.test(name.trim())||/^(Tất cả|All|Trang cá nhân|Your profile|Profile|Notifications|Thông báo|Trang chủ|Home|Menu|Nhóm|Groups|Bạn bè|Friends|Ảnh|Photos|Video|Videos|Bài viết|Posts|Giới thiệu|About|Bảng feed|Feeds)$/i.test(name.trim());
  router.post('/profile-sync',async(req,res)=>{const d=(req as any).device;const input=validate(z.object({displayName:z.string().trim().min(1).max(500),facebookUid:z.string().regex(/^\d+$/).nullable(),avatarUrl:imageUrl.nullable().optional()}).strict(),req.body);const account=await core.transaction(d.userId,async tx=>{const sub=await activePlan(tx,d.userId);const existing=input.facebookUid?await tx.facebookAccount.findFirst({where:{userId:d.userId,facebookUid:input.facebookUid,status:{not:'DISCONNECTED'}}}):await tx.facebookAccount.findFirst({where:{userId:d.userId,facebookUid:null,displayName:input.displayName,connectionType:'MANUAL_PROFILE',status:{not:'DISCONNECTED'}},orderBy:{createdAt:'asc'}});if(existing){const nextName=isPlaceholderProfileName(input.displayName)&&!isPlaceholderProfileName(existing.displayName)?existing.displayName:input.displayName;const updated=await tx.facebookAccount.update({where:{id:existing.id},data:{displayName:nextName,...(input.avatarUrl?{avatarUrl:input.avatarUrl}:{}),lastConnectedAt:new Date()}});await record(tx,d.userId,'BROWSER_PROFILE_SYNCED','facebook_accounts',updated.id);return updated;}if(await tx.facebookAccount.count({where:{userId:d.userId,status:{not:'DISCONNECTED'}}})>=sub.plan.maxFacebookAccounts)throw fail('QUOTA_EXCEEDED','Account quota reached.');const created=await tx.facebookAccount.create({data:{userId:d.userId,displayName:input.displayName,facebookUid:input.facebookUid,avatarUrl:input.avatarUrl??null,connectionType:'MANUAL_PROFILE',status:'UNVERIFIED',lastConnectedAt:new Date()}});await record(tx,d.userId,'BROWSER_PROFILE_SYNCED','facebook_accounts',created.id);return created;});send(res,{id:account.id,displayName:account.displayName,facebookUid:account.facebookUid,avatarUrl:account.avatarUrl,status:account.status,lastConnectedAt:account.lastConnectedAt});});
  router.post('/groups-sync',async(req,res)=>{
    const d=(req as any).device;
    const input=validate(z.object({
      facebookAccountId:z.uuid().nullable().optional(),
      profile:z.object({displayName:z.string().trim().min(1).max(500),facebookUid:z.string().regex(/^\d+$/).nullable(),avatarUrl:imageUrl.nullable().optional()}).strict().nullable().optional(),
      rows:z.array(z.object({groupName:z.string().trim().min(1).max(500),groupUrl:z.string().url().max(2048),groupUid:z.string().regex(/^\d+$/).nullable(),avatarUrl:imageUrl.nullable().optional()}).strict()).min(1).max(2000),
    }).strict(),req.body);
    const deduped=new Map<string,{groupName:string;groupUrl:string;groupUid:string|null;avatarUrl:string|null}>();
    let invalidOrDupCount=0;
    for(const row of input.rows){
      const groupUrl=normalizeFacebookGroupUrl(row.groupUrl);
      if(!groupUrl){invalidOrDupCount++;continue;}
      const groupUid=row.groupUid?.trim()||(groupUrl.match(/\/groups\/(\d+)$/)?.[1]??null);
      const key=groupUrl.toLowerCase();
      if(!deduped.has(key))deduped.set(key,{groupName:row.groupName.trim(),groupUrl,groupUid,avatarUrl:row.avatarUrl??null});
      else{
        const prev=deduped.get(key)!;
        if(!prev.avatarUrl&&row.avatarUrl)prev.avatarUrl=row.avatarUrl;
        invalidOrDupCount++;
      }
    }
    const summary=await core.transaction(d.userId,async tx=>{
      const sub=await activePlan(tx,d.userId);
      let targetAccountId:string|null=null;
      if(input.facebookAccountId){
        const acc=await tx.facebookAccount.findFirst({where:{id:input.facebookAccountId,userId:d.userId,status:{not:'DISCONNECTED'}}});
        if(acc)targetAccountId=acc.id;
        else if(!input.profile)throw fail('ACCOUNT_UNAVAILABLE','Selected Facebook profile is unavailable.',403);
      }
      if(!targetAccountId&&input.profile){
        const existingAcc=input.profile.facebookUid
          ?await tx.facebookAccount.findFirst({where:{userId:d.userId,facebookUid:input.profile.facebookUid,status:{not:'DISCONNECTED'}}})
          :await tx.facebookAccount.findFirst({where:{userId:d.userId,facebookUid:null,displayName:input.profile.displayName,connectionType:'MANUAL_PROFILE',status:{not:'DISCONNECTED'}},orderBy:{createdAt:'asc'}});
        if(existingAcc){
          targetAccountId=existingAcc.id;
          const nextName=isPlaceholderProfileName(input.profile.displayName)&&!isPlaceholderProfileName(existingAcc.displayName)?existingAcc.displayName:input.profile.displayName;
          const nextAvatar=input.profile.avatarUrl??existingAcc.avatarUrl;
          if(nextName!==existingAcc.displayName||nextAvatar!==existingAcc.avatarUrl){
            await tx.facebookAccount.update({where:{id:existingAcc.id},data:{displayName:nextName,avatarUrl:nextAvatar}});
          }
        }
        else if(await tx.facebookAccount.count({where:{userId:d.userId,status:{not:'DISCONNECTED'}}})<sub.plan.maxFacebookAccounts){
          const createdAcc=await tx.facebookAccount.create({data:{userId:d.userId,displayName:input.profile.displayName,facebookUid:input.profile.facebookUid,avatarUrl:input.profile.avatarUrl??null,connectionType:'MANUAL_PROFILE',status:'UNVERIFIED',lastConnectedAt:new Date()}});
          targetAccountId=createdAcc.id;
        }
      }
      let remaining=Math.max(0,sub.plan.maxSavedGroups-await tx.facebookGroup.count({where:{userId:d.userId,archivedAt:null}}));
      const existing=await tx.facebookGroup.findMany({where:{userId:d.userId,facebookAccountId:targetAccountId}});
      const byUrl=new Map(existing.map(g=>[g.groupUrl.toLowerCase(),g]));
      const byUid=new Map(existing.filter(g=>g.groupUid).map(g=>[g.groupUid!,g]));
      let insertedCount=0,updatedCount=0,skippedCount=invalidOrDupCount;
      const toCreate:{userId:string;facebookAccountId:string|null;groupName:string;groupUrl:string;groupUid:string|null;avatarUrl:string|null}[]=[];
      for(const row of deduped.values()){
        const hit=byUrl.get(row.groupUrl.toLowerCase())??(row.groupUid?byUid.get(row.groupUid):undefined);
        if(hit){
          if(hit.archivedAt){
            if(remaining>0){
              await tx.facebookGroup.update({where:{id:hit.id},data:{archivedAt:null,groupName:row.groupName,groupUrl:row.groupUrl,groupUid:row.groupUid??hit.groupUid,avatarUrl:row.avatarUrl??hit.avatarUrl}});
              remaining--;insertedCount++;
            }else skippedCount++;
          }else if(hit.groupName!==row.groupName||(row.groupUid&&!hit.groupUid)||(row.avatarUrl&&row.avatarUrl!==hit.avatarUrl)){
            await tx.facebookGroup.update({where:{id:hit.id},data:{groupName:row.groupName,groupUid:row.groupUid??hit.groupUid,...(row.avatarUrl?{avatarUrl:row.avatarUrl}:{})}});
            updatedCount++;
          }else skippedCount++;
          continue;
        }
        if(remaining>0){
          remaining--;
          toCreate.push({userId:d.userId,facebookAccountId:targetAccountId,groupName:row.groupName,groupUrl:row.groupUrl,groupUid:row.groupUid,avatarUrl:row.avatarUrl});
        }else skippedCount++;
      }
      if(toCreate.length){
        const created=await tx.facebookGroup.createMany({data:toCreate,skipDuplicates:true});
        insertedCount+=created.count;
        skippedCount+=toCreate.length-created.count;
      }
      const totalSavedForProfile=await tx.facebookGroup.count({where:{userId:d.userId,facebookAccountId:targetAccountId,archivedAt:null}});
      return {insertedCount,updatedCount,skippedCount,facebookAccountId:targetAccountId,totalSavedForProfile};
    });
    send(res,summary);
  });
  router.get('/tasks',async(req,res)=>{const d=(req as any).device;await db.$transaction(tx=>activePlan(tx,d.userId));const tasks=await db.publishingTask.findMany({where:{userId:d.userId,executionMode:'MANUAL_GROUP',status:{in:['WAITING_CONFIRMATION','QUEUED','RUNNING','NEEDS_REVIEW','PARTIAL_FAILED','PAUSED']},OR:[{scheduledAt:null},{scheduledAt:{lte:new Date()}}]},include:taskInclude,orderBy:{createdAt:'desc'},take:30});const result=tasks.map(taskDTO).filter(t=>t.items.some(i=>['WAITING_CONFIRMATION','NEEDS_REVIEW','PENDING','PROCESSING'].includes(i.status)));send(res,result);});
  router.get('/tasks/:id',async(req,res)=>{const d=(req as any).device;const taskId=validate(z.uuid(),req.params.id);await db.$transaction(tx=>activePlan(tx,d.userId));const task=await db.publishingTask.findFirst({where:{id:taskId,userId:d.userId,executionMode:'MANUAL_GROUP'},include:taskInclude});if(!task)throw fail('NOT_FOUND','Manual task not found.',404);const dto=taskDTO(task);send(res,dto);});
  router.post('/tasks/:id/clone-round',async(req,res)=>{
    const d=(req as any).device;
    const taskId=validate(z.uuid(),req.params.id);
    const input=validate(z.object({idempotencyKey:z.string().trim().min(1).max(200)}).strict(),req.body);
    const created=await core.transaction(d.userId,async tx=>{
      await activePlan(tx,d.userId);
      const existing=await tx.publishingTask.findUnique({where:{userId_idempotencyKey:{userId:d.userId,idempotencyKey:input.idempotencyKey}},include:taskInclude});
      if(existing)return taskDTO(existing);
      const source=await tx.publishingTask.findFirst({where:{id:taskId,userId:d.userId,executionMode:'MANUAL_GROUP'},include:taskInclude});
      if(!source)throw fail('NOT_FOUND','Manual task not found.',404);
      if(['PAUSED','CANCELLED'].includes(source.status))throw fail('LOOP_STOPPED','Task was paused or cancelled.',409);
      if(source.facebookAccountId){
        const acc=await tx.facebookAccount.findFirst({where:{id:source.facebookAccountId,userId:d.userId,status:{not:'DISCONNECTED'}}});
        if(!acc)throw fail('ACCOUNT_UNAVAILABLE','Selected Facebook profile is unavailable.',403);
      }
      const groupIds=[...new Set(source.items.map(i=>i.groupId).filter((g):g is string=>Boolean(g)))];
      const liveGroups=groupIds.length?new Set((await tx.facebookGroup.findMany({where:{id:{in:groupIds},userId:d.userId,archivedAt:null},select:{id:true}})).map(g=>g.id)):new Set<string>();
      const sourceItems=source.items.filter(i=>!i.groupId||liveGroups.has(i.groupId));
      if(!sourceItems.length)throw fail('DESTINATION_UNAVAILABLE','No active groups remain for repeat round.',409);
      const mediaIds=[...new Set(sourceItems.flatMap(i=>i.media.map(m=>m.mediaId)))];
      if(mediaIds.length&&await tx.mediaFile.count({where:{id:{in:mediaIds},userId:d.userId,status:'READY'}})!==mediaIds.length){
        throw fail('INVALID_MEDIA','Attached media is no longer ready.',422);
      }
      const randomizedItems=shuffleArray(sourceItems);
      const sourcePostIds=[...new Set(randomizedItems.map(i=>i.sourcePostId).filter((pid):pid is string=>Boolean(pid)))];
      const livePosts=sourcePostIds.length?await tx.post.findMany({where:{id:{in:sourcePostIds},userId:d.userId},select:{id:true,content:true}}):[];
      const livePostMap=new Map(livePosts.map(p=>[p.id,p.content]));
      const nextTask=await tx.publishingTask.create({data:{userId:d.userId,targetType:source.targetType,executionMode:'MANUAL_GROUP',facebookAccountId:source.facebookAccountId,scheduledAt:null,idempotencyKey:input.idempotencyKey,status:'WAITING_CONFIRMATION'}});
      const nextItems=randomizedItems.map(item=>{
        const liveContent=item.sourcePostId?livePostMap.get(item.sourcePostId):undefined;
        const nextContent=liveContent&&hasSpintax(liveContent)?resolveSpintax(liveContent):item.contentSnapshot;
        return {
          id:randomUUID(),
          taskId:nextTask.id,
          userId:d.userId,
          sourcePostId:item.sourcePostId,
          groupId:item.groupId,
          pageId:item.pageId,
          contentSnapshot:nextContent,
          linkSnapshot:item.linkSnapshot,
          destinationNameSnapshot:item.destinationNameSnapshot,
          destinationUrlSnapshot:item.destinationUrlSnapshot,
          status:'WAITING_CONFIRMATION' as const,
        };
      });
      await tx.publishingTaskItem.createMany({data:nextItems});
      const nextMedia=randomizedItems.flatMap((srcItem,idx)=>{
        const ordered=srcItem.media.length>1?shuffleArray(srcItem.media):srcItem.media;
        return ordered.map((m,mediaIdx)=>({taskItemId:nextItems[idx].id,userId:d.userId,mediaId:m.mediaId,sortOrder:mediaIdx}));
      });
      if(nextMedia.length)await tx.taskItemMedia.createMany({data:nextMedia});
      await record(tx,d.userId,'TASK_LOOP_CLONED','publishing_tasks',nextTask.id);
      return taskDTO(await tx.publishingTask.findUniqueOrThrow({where:{id:nextTask.id},include:taskInclude}));
    });
    send(res,created);
  });
  router.post('/items/:id/confirm',async(req,res)=>{const d=(req as any).device;const input=validate(z.object({status:z.enum(['SUCCESS','FAILED','NEEDS_REVIEW']),resultPostUrl:z.url().refine(v=>/^https?:/.test(v)).nullable().optional(),errorMessage:z.string().max(2000).nullable().optional()}).strict(),req.body);send(res,await core.itemAction(d.userId,validate(z.uuid(),req.params.id),'confirm',input));});
  router.post('/tasks/:id/:action',async(req,res)=>{const d=(req as any).device;const action=validate(z.enum(['pause','resume','cancel']),req.params.action);const task=await db.publishingTask.findFirst({where:{id:validate(z.uuid(),req.params.id),userId:d.userId,executionMode:'MANUAL_GROUP'}});if(!task)throw fail('NOT_FOUND','Manual task not found.',404);send(res,await core.taskAction(d.userId,task.id,action));});
  router.post('/disconnect',async(req,res)=>{const d=(req as any).device;await db.extensionDevice.updateMany({where:{id:d.id,revokedAt:null},data:{revokedAt:new Date()}});send(res,{revoked:true});});return router;
}
