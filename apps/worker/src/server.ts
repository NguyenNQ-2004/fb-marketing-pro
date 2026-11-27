import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDatabase, disconnectDatabase } from '@fb-marketing-pro/database';
import { deriveTaskStatus } from '@fb-marketing-pro/shared';
import { activePlan, lockUser, taskDTO, taskInclude, record } from '@fb-marketing-pro/api/core';
import { MetaAdapter, S3MediaStorage } from '@fb-marketing-pro/api/adapters';
const env=fileURLToPath(new URL('../../../.env',import.meta.url));if(existsSync(env))loadEnvFile(env);
const db=getDatabase(),workerId=randomUUID(),meta=new MetaAdapter(),storage=new S3MediaStorage();let stopping=false;
const leaseMs=90000,pollMs=Math.max(1000,Number(process.env.WORKER_POLL_MS??3000));
async function aggregate(tx:any,taskId:string){const task=await tx.publishingTask.findUniqueOrThrow({where:{id:taskId},include:taskInclude});const status=deriveTaskStatus(taskDTO(task).items,{isPaused:task.status==='PAUSED',isCancelled:task.status==='CANCELLED'});await tx.publishingTask.update({where:{id:taskId},data:{status,finishedAt:['COMPLETED','FAILED','PARTIAL_FAILED','NEEDS_REVIEW','CANCELLED'].includes(status)?new Date():null}});}
async function next(){
  // Recovery never retries uncertain external side effects, even after process death.
  const expired=await db.publishingTaskItem.findMany({where:{status:'PROCESSING',leaseExpiresAt:{lt:new Date()}},take:25,select:{id:true,taskId:true,userId:true}});
  for(const item of expired)await db.$transaction(async tx=>{await tx.$queryRaw`SELECT id FROM users WHERE id=${item.userId}::uuid FOR UPDATE`;await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${item.taskId}::uuid FOR UPDATE`;const changed=await tx.publishingTaskItem.updateMany({where:{id:item.id,status:'PROCESSING',leaseExpiresAt:{lt:new Date()}},data:{status:'NEEDS_REVIEW',errorCode:'WORKER_LEASE_EXPIRED',errorMessage:'Publication outcome is uncertain; inspect Facebook before any retry.',leaseOwner:null,leaseExpiresAt:null,finishedAt:new Date()}});if(changed.count)await aggregate(tx,item.taskId);});
  const candidate=await db.publishingTask.findFirst({where:{status:{in:['SCHEDULED','QUEUED','RUNNING']},OR:[{scheduledAt:null},{scheduledAt:{lte:new Date()}}],items:{some:{status:'PENDING'}}},orderBy:{createdAt:'asc'},select:{id:true,userId:true}});if(!candidate)return;
  const claimed=await db.$transaction(async tx=>{
    await lockUser(tx,candidate.userId);const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM publishing_tasks WHERE id=${candidate.id}::uuid AND status IN ('SCHEDULED','QUEUED','RUNNING') FOR UPDATE SKIP LOCKED`;if(!locked.length)return null;
    const task=await tx.publishingTask.findUniqueOrThrow({where:{id:candidate.id},include:taskInclude});if(task.scheduledAt&&task.scheduledAt>new Date())return null;
    try{await activePlan(tx,task.userId);}catch{await tx.publishingTaskItem.updateMany({where:{taskId:task.id,status:'PENDING'},data:{status:'FAILED',errorCode:'SUBSCRIPTION_EXPIRED',finishedAt:new Date()}});await aggregate(tx,task.id);return null;}
    if(task.executionMode==='MANUAL_GROUP'){
      if(task.items.some(item=>item.status==='PROCESSING'))return null;
      if(task.facebookAccountId&&!await tx.facebookAccount.findFirst({where:{id:task.facebookAccountId,userId:task.userId,status:{not:'DISCONNECTED'}}})){
        await tx.publishingTaskItem.updateMany({where:{taskId:task.id,status:'PENDING'},data:{status:'FAILED',errorCode:'ACCOUNT_NOT_AUTHORIZED',finishedAt:new Date()}});await aggregate(tx,task.id);return null;
      }
      await tx.publishingTaskItem.updateMany({where:{taskId:task.id,status:'PENDING'},data:{status:'WAITING_CONFIRMATION',startedAt:new Date()}});await tx.publishingTask.update({where:{id:task.id},data:{status:'WAITING_CONFIRMATION',startedAt:task.startedAt??new Date()}});return null;
    }
    const item=task.items.find(i=>i.status==='PENDING');if(!item)return null;
    const page=await tx.facebookPage.findFirst({where:{id:item.pageId!,userId:task.userId,facebookAccountId:task.facebookAccountId!,canPublish:true,archivedAt:null},include:{account:true}});
    if(!page||page.account.status!=='CONNECTED'||!page.credentialEncrypted||!meta.configured()){
      await tx.publishingTaskItem.update({where:{id:item.id},data:{status:'FAILED',errorCode:'ACCOUNT_NOT_AUTHORIZED',errorMessage:'Official Meta permission or configuration is unavailable.',finishedAt:new Date()}});await aggregate(tx,task.id);return null;
    }
    await tx.publishingTaskItem.update({where:{id:item.id},data:{status:'PROCESSING',leaseOwner:workerId,leaseExpiresAt:new Date(Date.now()+leaseMs),leaseHeartbeatAt:new Date(),attemptCount:{increment:1},startedAt:new Date()}});await tx.publishingTask.update({where:{id:task.id},data:{status:'RUNNING',startedAt:task.startedAt??new Date()}});return {task,item,page};
  });if(!claimed)return;
  const {task,item,page}=claimed;let dispatched=false;const heartbeat=setInterval(()=>{void db.publishingTaskItem.updateMany({where:{id:item.id,status:'PROCESSING',leaseOwner:workerId},data:{leaseExpiresAt:new Date(Date.now()+leaseMs),leaseHeartbeatAt:new Date()}}).catch(()=>{});},15000);
  try{
    const current=await db.publishingTask.findUniqueOrThrow({where:{id:task.id}});if(['PAUSED','CANCELLED','NEEDS_REVIEW'].includes(current.status)){await db.publishingTaskItem.updateMany({where:{id:item.id,status:'PROCESSING',leaseOwner:workerId},data:{status:'PENDING',leaseOwner:null,leaseExpiresAt:null}});return;}
    const media=[];for(const link of item.media)media.push({url:await storage.signed(link.media.storageKey),type:link.media.mediaType});
    await db.$transaction(async tx=>{
      await lockUser(tx,task.userId);await activePlan(tx,task.userId);
      const live=await tx.publishingTaskItem.findFirst({where:{id:item.id,status:'PROCESSING',leaseOwner:workerId,leaseExpiresAt:{gt:new Date()},task:{status:'RUNNING'}}});
      const permitted=await tx.facebookPage.findFirst({where:{id:page.id,userId:task.userId,canPublish:true,archivedAt:null,credentialEncrypted:page.credentialEncrypted,account:{status:'CONNECTED'}}});
      if(!live||!permitted||item.media.some(link=>link.media.status!=='READY'))throw Error('Execution authorization changed');
    });
    // Permission/validation failures before this line are known not-dispatched. After it, any error is uncertain.
    dispatched=true;const result=await meta.publish(page.pageUid,page.credentialEncrypted!,{content:item.contentSnapshot,link:item.linkSnapshot,media});const external=String(result.post_id??result.id??'');if(!external)throw Error('No verified external ID');
    await db.$transaction(async tx=>{await lockUser(tx,task.userId);await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${task.id}::uuid FOR UPDATE`;const updated=await tx.publishingTaskItem.updateMany({where:{id:item.id,status:'PROCESSING',leaseOwner:workerId},data:{status:'SUCCESS',confirmationType:'API',externalPostId:external,resultPostUrl:`https://www.facebook.com/${external}`,leaseOwner:null,leaseExpiresAt:null,finishedAt:new Date()}});if(!updated.count)await tx.publishingTaskItem.updateMany({where:{id:item.id,status:'NEEDS_REVIEW'},data:{externalPostId:external,resultPostUrl:`https://www.facebook.com/${external}`,confirmationType:'API'}});await aggregate(tx,task.id);await record(tx,task.userId,'META_RESULT_RECORDED','publishing_task_items',item.id);});
  }catch{await db.$transaction(async tx=>{await lockUser(tx,task.userId);await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${task.id}::uuid FOR UPDATE`;await tx.publishingTaskItem.updateMany({where:{id:item.id,status:'PROCESSING',leaseOwner:workerId},data:{status:dispatched?'NEEDS_REVIEW':'FAILED',errorCode:dispatched?'META_RESULT_UNCERTAIN':'PRE_DISPATCH_VALIDATION',errorMessage:dispatched?'External result uncertain; manual review required.':'Pre-dispatch configuration or media validation failed.',leaseOwner:null,leaseExpiresAt:null,finishedAt:new Date()}});await aggregate(tx,task.id);});}finally{clearInterval(heartbeat);}
}
process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
await db.$connect();while(!stopping){try{await next();writeFileSync(process.env.WORKER_HEARTBEAT_FILE||join(tmpdir(),'fb-worker-heartbeat'),new Date().toISOString());}catch{process.stderr.write(JSON.stringify({event:'worker_cycle_failed',workerId})+'\n');}await new Promise(r=>setTimeout(r,pollMs));}await disconnectDatabase();
