import type { PrismaClient, Prisma } from '@fb-marketing-pro/database';
import { deriveTaskStatus, normalizeFacebookGroupUrl, validatePostForPublish, canPauseTask, canResumeTask, canRescheduleTask, validateUserConfirmItem, resolveSpintax, shuffleArray, type PublishingTask as TaskDTO } from '@fb-marketing-pro/shared';
import { ApiError } from '../../lib/errors.ts';
import { publicUser } from '../users/projection.ts';
import { S3MediaStorage } from './adapters.ts';
import { FREE_ACCESS_LIMITS } from '@fb-marketing-pro/shared';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
export const isFreeAccess = () => process.env.FREE_ACCESS === 'true';
export const fail=(code:string,message:string,status=409)=>new ApiError(status,code,message);
export const json=<T>(value:T):any=>JSON.parse(JSON.stringify(value,(_key,v)=>typeof v==='bigint'?Number(v):v));
export const taskInclude={items:{include:{media:{include:{media:true},orderBy:{sortOrder:'asc' as const}}}}};
export async function attachSignedMediaPreviews(db:PrismaClient,userId:string,media:any[]){
  const readyIds=[...new Set(media.filter(m=>m.status==='READY').map(m=>m.id))];
  if(!readyIds.length)return;
  const files=await db.mediaFile.findMany({where:{id:{in:readyIds},userId,status:'READY'},select:{id:true,storageKey:true}});
  const storage=new S3MediaStorage();
  const previews=new Map<string,string|null>();
  for(let i=0;i<files.length;i+=8){
    const signed=await Promise.all(files.slice(i,i+8).map(async file=>{
      try{return [file.id,await storage.signed(file.storageKey)] as const;}
      catch{return [file.id,null] as const;}
    }));
    for(const [id,url] of signed)previews.set(id,url);
  }
  for(const m of media)if(m.status==='READY')m.previewUrl=previews.get(m.id)??null;
}
export function postDTO(post:any){return {...json(post),media:post.media.map((m:any)=>({...json(m.media),sortOrder:m.sortOrder,previewUrl:null,storageKey:undefined}))};}
export function taskDTO(task:any):TaskDTO{return {...json(task),items:task.items.map((i:any)=>({...json(i),leaseOwner:undefined,leaseExpiresAt:undefined,leaseHeartbeatAt:undefined,media:undefined,mediaSnapshots:i.media?.map((m:any)=>({...json(m.media),sortOrder:m.sortOrder,previewUrl:null,storageKey:undefined}))??[]}))};}
export async function record(tx:Prisma.TransactionClient,userId:string,action:string,entityType:string,entityId:string|null){await tx.auditLog.create({data:{actorUserId:userId,action,entityType,entityId,metadata:{}}});}
export async function lockUser(tx:Prisma.TransactionClient,userId:string){await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;const user=await tx.user.findUnique({where:{id:userId}});if(!user||user.status!=='ACTIVE')throw fail('UNAUTHENTICATED','Account is unavailable.',401);}
export async function assertAdmin(tx:Prisma.TransactionClient,userId:string){const rows=await tx.$queryRaw<{role:string;status:string}[]>`SELECT role, status FROM users WHERE id=${userId}::uuid FOR SHARE`;if(rows[0]?.role!=='ADMIN'||rows[0]?.status!=='ACTIVE')throw fail('FORBIDDEN','Active administrator access is required.',403);}
export async function activePlan(tx:Prisma.TransactionClient,userId:string){if(isFreeAccess()){const user=await tx.user.findUnique({where:{id:userId},select:{status:true}});if(user?.status!=='ACTIVE')throw fail('UNAUTHENTICATED','Account is unavailable.',401);return {plan:FREE_ACCESS_LIMITS};}const now=new Date();const sub=await tx.subscription.findFirst({where:{userId,status:'ACTIVE',startsAt:{lte:now},expiresAt:{gt:now}},include:{plan:true}});if(!sub)throw fail('SUBSCRIPTION_INACTIVE','Renew your subscription before creating or executing paid work.',403);return sub;}
function chunkList<T>(items:T[],size:number){const out:T[][]=[];for(let i=0;i<items.length;i+=size)out.push(items.slice(i,i+size));return out;}
async function cleanupTasksInTx(tx:Prisma.TransactionClient,userId:string,taskIds:string[]){
  for(const taskBatch of chunkList(taskIds,25)){
    const items=await tx.publishingTaskItem.findMany({where:{userId,taskId:{in:taskBatch}},select:{id:true}});
    for(const itemBatch of chunkList(items.map(i=>i.id),200)){
      await tx.taskItemMedia.deleteMany({where:{userId,taskItemId:{in:itemBatch}}});
    }
    if(items.length)await tx.publishingTaskItem.deleteMany({where:{userId,taskId:{in:taskBatch}}});
    await tx.publishingTask.deleteMany({where:{userId,id:{in:taskBatch}}});
  }
}
export class CoreService {
  constructor(readonly db:PrismaClient){}
  transaction<T>(userId:string,fn:(tx:Prisma.TransactionClient)=>Promise<T>,timeout=15000){return this.db.$transaction(async tx=>{await lockUser(tx,userId);return fn(tx);},{timeout});}
  async groups(userId:string,input:any){const groupUrl=normalizeFacebookGroupUrl(input.groupUrl);if(!groupUrl)throw fail('INVALID_GROUP_URL','Invalid Facebook group URL.',422);return this.transaction(userId,async tx=>{const sub=await activePlan(tx,userId);const cur=input.id?await tx.facebookGroup.findFirst({where:{id:input.id,userId,archivedAt:null}}):null;if(input.id&&!cur)throw fail('NOT_FOUND','Group not found.',404);const accountId:string|null=input.facebookAccountId!==undefined?(input.facebookAccountId??null):(cur?.facebookAccountId??null);if(accountId){const acc=await tx.facebookAccount.findFirst({where:{id:accountId,userId,status:{not:'DISCONNECTED'}}});if(!acc)throw fail('ACCOUNT_UNAVAILABLE','Selected Facebook profile is unavailable.',403);}const uid=input.groupUid?.trim()||(groupUrl.match(/\/groups\/(\d+)$/)?.[1]??null);const dup=await tx.facebookGroup.findFirst({where:{userId,facebookAccountId:accountId,...(input.id?{id:{not:input.id}}:{}),OR:[{groupUrl:{equals:groupUrl,mode:'insensitive'}},...(uid?[{groupUid:uid}]:[])]}});if(dup&&dup.archivedAt===null)throw fail('DUPLICATE','This group already exists for this profile.');const resolvedAvatar=input.avatarUrl!==undefined?(input.avatarUrl??null):(cur?.avatarUrl??dup?.avatarUrl??null);const data={facebookAccountId:accountId,groupName:input.groupName.trim(),groupUrl,groupUid:uid,avatarUrl:resolvedAvatar,memberCount:input.memberCount??null,requiresApproval:input.requiresApproval??null,notes:input.notes??null};if(input.id)return tx.facebookGroup.update({where:{id:input.id},data});if(await tx.facebookGroup.count({where:{userId,archivedAt:null}})>=sub.plan.maxSavedGroups)throw fail('QUOTA_EXCEEDED','Saved group quota reached.');if(dup)return tx.facebookGroup.update({where:{id:dup.id},data:{...data,archivedAt:null}});return tx.facebookGroup.create({data:{...data,userId}});});}
  async collection(userId:string,input:{id?:string;name?:string;groupIds?:string[]}){return this.transaction(userId,async tx=>{if(input.id&&!await tx.groupCollection.findFirst({where:{id:input.id,userId}}))throw fail('NOT_FOUND','Collection not found.',404);const result=input.id?await tx.groupCollection.update({where:{id:input.id},data:{...(input.name?{name:input.name}:{})}}):await tx.groupCollection.create({data:{userId,name:input.name!}});if(input.groupIds){const ids=[...new Set(input.groupIds)];if(await tx.facebookGroup.count({where:{id:{in:ids},userId,archivedAt:null}})!==ids.length)throw fail('NOT_FOUND','A group does not belong to this user.',404);await tx.groupCollectionItem.deleteMany({where:{collectionId:result.id,userId}});await tx.groupCollectionItem.createMany({data:ids.map(groupId=>({userId,collectionId:result.id,groupId}))});}return result;});}
  async savePost(userId:string,input:any,slot?:number){return this.transaction(userId,async tx=>{const media=input.media??[];const ids=media.map((m:any)=>m.id);if(new Set(ids).size!==ids.length||ids.length>10||await tx.mediaFile.count({where:{id:{in:ids},userId,status:'READY'}})!==ids.length)throw fail('INVALID_MEDIA','Only your READY media may be attached.',422);const data={content:input.content??'',linkUrl:input.linkUrl||null};let post;if(slot!==undefined){post=await tx.post.upsert({where:{userId_slotNumber:{userId,slotNumber:slot}},create:{...data,userId,slotNumber:slot,status:'DRAFT'},update:data});}else{if(!input.savedName?.trim()||!validatePostForPublish({...input,media:media.map((m:any)=>({...m,status:'READY'}))}).valid)throw fail('INVALID_POST','A named template requires publishable content.',422);post=await tx.post.create({data:{...data,userId,status:'SAVED',savedName:input.savedName}});}await tx.postMedia.deleteMany({where:{postId:post.id,userId}});await tx.postMedia.createMany({data:ids.map((mediaId:string,sortOrder:number)=>({postId:post.id,userId,mediaId,sortOrder}))});return postDTO(await tx.post.findUniqueOrThrow({where:{id:post.id},include:{media:{include:{media:true},orderBy:{sortOrder:'asc'}}}}));});}
  async createTask(userId:string,input:any,preview=false){return this.transaction(userId,async tx=>{
    const existing=await tx.publishingTask.findUnique({where:{userId_idempotencyKey:{userId,idempotencyKey:input.idempotencyKey}},include:taskInclude});if(existing)return taskDTO(existing);
    const sub=await activePlan(tx,userId);const scheduledAt=input.scheduledAt?new Date(input.scheduledAt):null;if(scheduledAt&&scheduledAt<=new Date())throw fail('INVALID_SCHEDULE','Schedule must be in the future.',422);if(scheduledAt&&await tx.publishingTask.count({where:{userId,status:'SCHEDULED'}})>=sub.plan.maxScheduledTasks)throw fail('QUOTA_EXCEEDED','Concurrent scheduled-task quota reached.');
    const isPage=input.targetType==='PAGE';if(input.executionMode!==(isPage?'META_PAGE_API':'MANUAL_GROUP'))throw fail('INVALID_MODE','Destination and execution mode do not match.',422);
    if(input.facebookAccountId){const account=await tx.facebookAccount.findFirst({where:{id:input.facebookAccountId,userId}});if(!account||account.status==='DISCONNECTED'||isPage&&(account.status!=='CONNECTED'||account.connectionType!=='META_OAUTH'||!account.credentialEncrypted))throw fail('ACCOUNT_UNAVAILABLE','An authorized account is required.',403);}else if(isPage)throw fail('ACCOUNT_REQUIRED','Choose an authorized Meta account.',422);
    const pairs=[...new Map(input.pairs.map((p:any)=>[`${p.postId}:${p.groupId??p.pageId}`,p])).values()] as any[];
    if(!pairs.length)throw fail('NO_DESTINATIONS','Select explicit post/destination pairs.',422);
    for(const pair of pairs)if(Boolean(pair.groupId)===Boolean(pair.pageId)||isPage!==Boolean(pair.pageId))throw fail('INVALID_DESTINATION','Each pair must have one matching destination.',422);
    const posts=await tx.post.findMany({where:{id:{in:[...new Set(pairs.map(p=>p.postId))]},userId},include:{media:{include:{media:true},orderBy:{sortOrder:'asc'}}}});
    const destinations=isPage
      ? await tx.facebookPage.findMany({where:{id:{in:[...new Set(pairs.map(p=>p.pageId))]},userId,archivedAt:null,facebookAccountId:input.facebookAccountId,canPublish:true}})
      : await tx.facebookGroup.findMany({where:{id:{in:[...new Set(pairs.map(p=>p.groupId))]},userId,archivedAt:null,...(input.facebookAccountId?{OR:[{facebookAccountId:input.facebookAccountId},{facebookAccountId:null}]}:{})}});
    const postsById=new Map(posts.map(post=>[post.id,post]));
    const destinationsById=new Map(destinations.map(destination=>[destination.id,destination]));
    const snapshots=pairs.map(pair=>{
      const post=postsById.get(pair.postId);
      if(!post||!validatePostForPublish(postDTO(post)).valid)throw fail('INVALID_POST','Source post is missing or not publishable.',422);
      const destination=destinationsById.get(pair.groupId??pair.pageId);
      if(!destination)throw fail('DESTINATION_UNAVAILABLE','Destination is unavailable or not authorized.',403);
      return {post,pair,destination};
    });
    if(preview)return {pairs:snapshots.map(s=>({postId:s.post.id,groupId:s.pair.groupId??null,pageId:s.pair.pageId??null})),total:snapshots.length};
    const task=await tx.publishingTask.create({data:{userId,targetType:input.targetType,executionMode:input.executionMode,facebookAccountId:input.facebookAccountId??null,scheduledAt,idempotencyKey:input.idempotencyKey,status:scheduledAt?'SCHEDULED':isPage?'QUEUED':'WAITING_CONFIRMATION'}});
    const itemStatus=scheduledAt||isPage?'PENDING' as const:'WAITING_CONFIRMATION' as const;
    const useAntiSpam=Boolean(input.antiSpam);
    const items=snapshots.map(({post,pair,destination})=>({
      id:randomUUID(),taskId:task.id,userId,sourcePostId:post.id,groupId:pair.groupId??null,pageId:pair.pageId??null,
      contentSnapshot:useAntiSpam?resolveSpintax(post.content):post.content,linkSnapshot:post.linkUrl,
      destinationNameSnapshot:'groupName' in destination?destination.groupName:destination.pageName,
      destinationUrlSnapshot:'groupUrl' in destination?destination.groupUrl:destination.pageUrl,status:itemStatus,
    }));
    await tx.publishingTaskItem.createMany({data:items});
    const media=snapshots.flatMap(({post},index)=>{
      const mediaOrderList=useAntiSpam&&post.media.length>1?shuffleArray(post.media):post.media;
      return mediaOrderList.map((m,mediaIdx)=>({taskItemId:items[index].id,userId,mediaId:m.mediaId,sortOrder:useAntiSpam?mediaIdx:m.sortOrder}));
    });
    if(media.length)await tx.taskItemMedia.createMany({data:media});
    await record(tx,userId,'TASK_CREATED','publishing_tasks',task.id);
    return taskDTO(await tx.publishingTask.findUniqueOrThrow({where:{id:task.id},include:taskInclude}));
  });}
  async taskAction(userId:string,id:string,action:string,input:any={}){return this.transaction(userId,async tx=>{
    await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${id}::uuid AND user_id=${userId}::uuid FOR UPDATE`;const task=await tx.publishingTask.findFirst({where:{id,userId},include:taskInclude});if(!task)throw fail('NOT_FOUND','Task not found.',404);const dto=taskDTO(task);let status=task.status;
    if(action==='pause'){if(!canPauseTask(dto))throw fail('INVALID_TRANSITION','This task cannot be paused.');status='PAUSED';}
    if(action==='resume'){if(!canResumeTask(dto))throw fail('INVALID_TRANSITION','Only a paused task can resume.');await activePlan(tx,userId);if(task.scheduledAt&&task.scheduledAt>new Date()){const sub=await activePlan(tx,userId);if(await tx.publishingTask.count({where:{userId,status:'SCHEDULED'}})>=sub.plan.maxScheduledTasks)throw fail('QUOTA_EXCEEDED','Scheduled quota reached.');}status=deriveTaskStatus(dto.items,{isScheduledFuture:Boolean(task.scheduledAt&&task.scheduledAt>new Date())});}
    if(action==='schedule'){if(!canRescheduleTask(dto))throw fail('INVALID_TRANSITION','Task cannot be rescheduled.');const sub=await activePlan(tx,userId);const date=new Date(input.scheduledAt);if(date<=new Date())throw fail('INVALID_SCHEDULE','Schedule must be in the future.',422);if(task.status!=='SCHEDULED'&&await tx.publishingTask.count({where:{userId,status:'SCHEDULED'}})>=sub.plan.maxScheduledTasks)throw fail('QUOTA_EXCEEDED','Scheduled quota reached.');await tx.publishingTask.update({where:{id},data:{scheduledAt:date}});status=task.status==='PAUSED'?'PAUSED':'SCHEDULED';}
    if(action==='cancel'){if(!canPauseTask(dto)&&task.status!=='PAUSED')throw fail('INVALID_TRANSITION','Terminal task cannot be cancelled.');await tx.publishingTaskItem.updateMany({where:{taskId:id,status:{in:['PENDING','WAITING_CONFIRMATION']}},data:{status:'CANCELLED',finishedAt:new Date()}});await tx.publishingTaskItem.updateMany({where:{taskId:id,status:'PROCESSING'},data:{status:'NEEDS_REVIEW',errorCode:'CANCELLED_IN_FLIGHT',leaseOwner:null,leaseExpiresAt:null,finishedAt:new Date()}});const items=await tx.publishingTaskItem.findMany({where:{taskId:id}});status=items.some(i=>i.status==='NEEDS_REVIEW')?'NEEDS_REVIEW':'CANCELLED';}
    await tx.publishingTask.update({where:{id},data:{status,...(action==='cancel'?{finishedAt:new Date()}:{} )}});await record(tx,userId,`TASK_${action.toUpperCase()}`,'publishing_tasks',id);return taskDTO(await tx.publishingTask.findUniqueOrThrow({where:{id},include:taskInclude}));
  });}
  async deleteTasks(userId:string,ids:string[]){const unique=[...new Set(ids)];if(!unique.length)return {deletedIds:[] as string[]};return this.transaction(userId,async tx=>{
    const tasks=await tx.publishingTask.findMany({where:{id:{in:unique},userId},select:{id:true,status:true}});
    if(!tasks.length)throw fail('NOT_FOUND','Không tìm thấy tác vụ cần xóa.',404);
    const deletableIds=tasks.map(t=>t.id);
    const processingItem=await tx.publishingTaskItem.findFirst({where:{userId,taskId:{in:deletableIds},status:'PROCESSING'},select:{id:true}});
    if(tasks.some(t=>t.status==='RUNNING')||processingItem)throw fail('TASK_RUNNING','Hãy tạm dừng hoặc hủy tác vụ đang chạy trước khi xóa.');
    await tx.$executeRaw`SELECT set_config('app.allow_task_cleanup', 'true', true)`;
    await cleanupTasksInTx(tx,userId,deletableIds);
    await tx.auditLog.createMany({data:deletableIds.map(entityId=>({actorUserId:userId,action:'TASK_DELETED',entityType:'publishing_tasks',entityId,metadata:{}}))});
    return {deletedIds:deletableIds};
  },30000);}
  async deleteAccount(userId:string,accountId:string){return this.transaction(userId,async tx=>{
    const acc=await tx.facebookAccount.findFirst({where:{id:accountId,userId}});
    if(!acc)throw fail('NOT_FOUND','Không tìm thấy hồ sơ Facebook cần xóa.',404);
    const activeTask=await tx.publishingTask.findFirst({where:{userId,OR:[
      {facebookAccountId:accountId,status:{in:['RUNNING','QUEUED','WAITING_CONFIRMATION','SCHEDULED']}},
      {facebookAccountId:accountId,targetType:'PAGE',status:'PAUSED'},
      {facebookAccountId:accountId,items:{some:{status:'PROCESSING'}}},
      {status:{in:['RUNNING','QUEUED','WAITING_CONFIRMATION','SCHEDULED']},items:{some:{OR:[{group:{facebookAccountId:accountId}},{page:{facebookAccountId:accountId}}]}}},
    ]},select:{id:true}});
    if(activeTask)throw fail('ACCOUNT_IN_USE','Hồ sơ đang có tác vụ chạy, tạm dừng hoặc chờ lịch. Hãy hủy hoặc xóa các tác vụ đó trước khi xóa hồ sơ.');
    const [accGroups,accPages]=await Promise.all([
      tx.facebookGroup.findMany({where:{userId,facebookAccountId:accountId},select:{id:true,groupUrl:true,groupUid:true}}),
      tx.facebookPage.findMany({where:{userId,facebookAccountId:accountId},select:{id:true}}),
    ]);
    const groupIds=accGroups.map(g=>g.id);
    const pageIds=accPages.map(p=>p.id);
    const inactivePageTasks=await tx.publishingTask.findMany({where:{userId,OR:[
      {facebookAccountId:accountId,targetType:'PAGE'},
      ...(pageIds.length?[{items:{some:{pageId:{in:pageIds}}}}]:[]),
    ]},select:{id:true}});
    await tx.$executeRaw`SELECT set_config('app.allow_task_cleanup', 'true', true)`;
    if(inactivePageTasks.length){
      const pageTaskIds=inactivePageTasks.map(t=>t.id);
      await cleanupTasksInTx(tx,userId,pageTaskIds);
      await tx.auditLog.createMany({data:pageTaskIds.map(entityId=>({actorUserId:userId,action:'TASK_DELETED',entityType:'publishing_tasks',entityId,metadata:{}}))});
    }
    await tx.publishingTask.updateMany({where:{userId,facebookAccountId:accountId,targetType:'GROUP'},data:{facebookAccountId:null}});
    if(groupIds.length){
      for(const batch of chunkList(groupIds,200))await tx.groupCollectionItem.deleteMany({where:{userId,groupId:{in:batch}}});
      const referencedSet=new Set<string>();
      for(const batch of chunkList(groupIds,200)){
        const refs=await tx.publishingTaskItem.findMany({where:{userId,groupId:{in:batch}},select:{groupId:true},distinct:['groupId']});
        for(const r of refs)if(r.groupId)referencedSet.add(r.groupId);
      }
      const unreferenced=groupIds.filter(id=>!referencedSet.has(id));
      for(const batch of chunkList(unreferenced,200))await tx.facebookGroup.deleteMany({where:{userId,id:{in:batch}}});
      if(referencedSet.size){
        const unassigned=await tx.facebookGroup.findMany({where:{userId,facebookAccountId:null},select:{id:true,groupUrl:true,groupUid:true}});
        const byUrl=new Map(unassigned.map(g=>[g.groupUrl.toLowerCase(),g.id]));
        const byUid=new Map(unassigned.filter(g=>g.groupUid).map(g=>[g.groupUid!,g.id]));
        const now=new Date();
        for(const grp of accGroups){
          if(!referencedSet.has(grp.id))continue;
          const existingId=byUrl.get(grp.groupUrl.toLowerCase())??(grp.groupUid?byUid.get(grp.groupUid):undefined);
          if(existingId){
            await tx.publishingTaskItem.updateMany({where:{userId,groupId:grp.id},data:{groupId:existingId}});
            await tx.facebookGroup.delete({where:{id:grp.id}});
          }else{
            await tx.facebookGroup.update({where:{id:grp.id},data:{facebookAccountId:null,archivedAt:now}});
            byUrl.set(grp.groupUrl.toLowerCase(),grp.id);
            if(grp.groupUid)byUid.set(grp.groupUid,grp.id);
          }
        }
      }
    }
    for(const batch of chunkList(pageIds,200))await tx.facebookPage.deleteMany({where:{userId,id:{in:batch}}});
    await tx.facebookAccount.delete({where:{id:accountId}});
    await record(tx,userId,'ACCOUNT_DELETED','facebook_accounts',accountId);
    return {deleted:true,id:accountId};
  },30000);}
  async itemAction(userId:string,id:string,action:'confirm'|'retry',input:any){return this.transaction(userId,async tx=>{
    const item=await tx.publishingTaskItem.findFirst({where:{id,userId}});if(!item)throw fail('NOT_FOUND','Item not found.',404);await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${item.taskId}::uuid FOR UPDATE`;const task=await tx.publishingTask.findUniqueOrThrow({where:{id:item.taskId},include:taskInclude});const current=task.items.find(i=>i.id===id)!;
    if(action==='confirm'){const check=validateUserConfirmItem(taskDTO(task),json(current));if(!check.allowed)throw fail('INVALID_TRANSITION',check.error??'Confirmation rejected.');await tx.publishingTaskItem.update({where:{id},data:{status:input.status,leaseOwner:null,leaseExpiresAt:null,leaseHeartbeatAt:null,confirmationType:'USER',resultPostUrl:input.resultPostUrl??null,errorCode:input.status==='FAILED'?'USER_REPORTED_FAILURE':input.status==='NEEDS_REVIEW'?'MANUAL_REVIEW_REQUIRED':null,errorMessage:input.errorMessage??null,finishedAt:new Date(),attemptCount:Math.max(1,current.attemptCount)}});}
    else{await activePlan(tx,userId);if(current.status!=='FAILED'||!['USER_REPORTED_FAILURE','BROWSER_NOT_SUBMITTED','SUBSCRIPTION_EXPIRED','ACCOUNT_NOT_AUTHORIZED','PRE_DISPATCH_VALIDATION'].includes(current.errorCode??'')||current.externalPostId||['PAUSED','CANCELLED','SCHEDULED'].includes(task.status))throw fail('RETRY_UNSAFE','Retry requires evidence that no publication occurred; uncertain outcomes need review.');await tx.publishingTaskItem.update({where:{id},data:{status:task.executionMode==='MANUAL_GROUP'?'WAITING_CONFIRMATION':'PENDING',attemptCount:{increment:1},confirmationType:null,errorCode:null,errorMessage:null,finishedAt:null}});}
    const items=await tx.publishingTaskItem.findMany({where:{taskId:task.id}});const status=deriveTaskStatus(json(items));await tx.publishingTask.update({where:{id:task.id},data:{status,finishedAt:['COMPLETED','FAILED','PARTIAL_FAILED','NEEDS_REVIEW','CANCELLED'].includes(status)?new Date():null}});await record(tx,userId,`ITEM_${action.toUpperCase()}`,'publishing_task_items',id);return taskDTO(await tx.publishingTask.findUniqueOrThrow({where:{id:task.id},include:taskInclude}));
  });}
  async applyPayment(orderId:string,reference:string,amount:number,actor:string|null){const initial=await this.db.paymentOrder.findUnique({where:{id:orderId}});if(!initial)throw fail('NOT_FOUND','Payment order not found.',404);return this.transaction(initial.userId,async tx=>{if(actor)await assertAdmin(tx,actor);const order=await tx.paymentOrder.findUniqueOrThrow({where:{id:orderId}});if(order.subscriptionAppliedAt)return order;if(order.status!=='PENDING'||order.expiresAt<=new Date()||order.amountVnd!==amount)throw fail('PAYMENT_REJECTED','Order is expired, amount mismatched or no longer pending.');const current=await tx.subscription.findFirst({where:{userId:order.userId,status:'ACTIVE'},orderBy:{createdAt:'desc'}});const effective=current&&current.expiresAt>new Date();if(effective&&current.planId!==order.planId)throw fail('PLAN_CHANGE_POLICY_UNAPPROVED','Midterm plan change is not approved.');const duration=(order.billingPeriod==='YEARLY'?365:30)*86400000;const now=new Date();if(effective){await tx.subscription.update({where:{id:current.id},data:{billingPeriod:order.billingPeriod,expiresAt:new Date(current.expiresAt.getTime()+duration)}});}else{await tx.subscription.updateMany({where:{userId:order.userId,status:'ACTIVE'},data:{status:'EXPIRED'}});await tx.subscription.create({data:{userId:order.userId,planId:order.planId,billingPeriod:order.billingPeriod,status:'ACTIVE',startsAt:now,expiresAt:new Date(now.getTime()+duration)}});}const paid=await tx.paymentOrder.update({where:{id:order.id},data:{status:'PAID',paidAt:now,providerReference:reference,subscriptionAppliedAt:now}});await tx.auditLog.create({data:{actorUserId:actor,action:'PAYMENT_CONFIRMED',entityType:'payment_orders',entityId:order.id,metadata:{}}});return paid;});}
  async workspace(userId:string){const [user,accounts,pages,groups,collections,posts,activeTasks,recentTasks,devices,orders,plans,subscriptions]=await Promise.all([this.db.user.findUniqueOrThrow({where:{id:userId}}),this.db.facebookAccount.findMany({where:{userId},select:{id:true,userId:true,facebookUid:true,displayName:true,avatarUrl:true,connectionType:true,status:true,lastConnectedAt:true,createdAt:true,updatedAt:true}}),this.db.facebookPage.findMany({where:{userId,archivedAt:null},select:{id:true,userId:true,facebookAccountId:true,pageUid:true,pageName:true,avatarUrl:true,pageUrl:true,canPublish:true,createdAt:true,updatedAt:true}}),this.db.facebookGroup.findMany({where:{userId,archivedAt:null}}),this.db.groupCollection.findMany({where:{userId},include:{items:true}}),this.db.post.findMany({where:{userId},include:{media:{include:{media:true},orderBy:{sortOrder:'asc'}}}}),this.db.publishingTask.findMany({where:{userId,status:{in:['SCHEDULED','QUEUED','RUNNING','WAITING_CONFIRMATION','PAUSED']}},include:taskInclude,orderBy:{createdAt:'desc'},take:40}),this.db.publishingTask.findMany({where:{userId},include:taskInclude,orderBy:{createdAt:'desc'},take:20}),this.db.extensionDevice.findMany({where:{userId},select:{id:true,userId:true,deviceName:true,extensionVersion:true,lastSeenAt:true,revokedAt:true,tokenExpiresAt:true,createdAt:true}}),this.db.paymentOrder.findMany({where:{userId},orderBy:{createdAt:'desc'},take:100}),this.db.plan.findMany(),this.db.subscription.findMany({where:{userId},orderBy:{createdAt:'desc'}})]);
    const tasks=[...new Map([...activeTasks,...recentTasks].map(t=>[t.id,t])).values()].sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime());
    const postModels=posts.map(postDTO),taskModels=tasks.map(taskDTO);
    return json({freeAccess:isFreeAccess(),users:[publicUser(user)],accounts,pages,groups,collections:collections.map(({items,...c})=>c),collectionItems:collections.flatMap(c=>c.items),posts:postModels,tasks:taskModels,devices,orders:orders.map(({subscriptionAppliedAt,...o})=>o),plans,subscriptions,auditLogs:[]});
  }
}
