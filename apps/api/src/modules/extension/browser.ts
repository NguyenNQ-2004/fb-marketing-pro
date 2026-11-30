import { Router } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@fb-marketing-pro/database';
import { deriveTaskStatus, normalizeFacebookGroupUrl, validateUserConfirmItem } from '@fb-marketing-pro/shared';
import { opaqueToken, tokenHash } from '../../lib/tokens.ts';
import { validate } from '../auth/validation.ts';
import { CoreService, activePlan, fail, record, taskInclude, taskDTO, json } from '../core/service.ts';
import { S3MediaStorage } from '../core/adapters.ts';

const REASON_MESSAGES: Record<string, string> = {
  COMPOSER_UNAVAILABLE: 'Không tìm thấy khung tạo bài viết trên nhóm Facebook này (có thể bạn chưa tham gia nhóm hoặc bị hạn chế đăng).',
  AUTH_REQUIRED: 'Facebook yêu cầu đăng nhập hoặc vượt qua bước xác nhận bảo mật trong trình duyệt.',
  RESTRICTION: 'Tài khoản Facebook đang bị hạn chế hoặc tạm chặn đăng bài.',
  MEDIA_FAILED: 'Không thể tải hoặc đính kèm ảnh/video vào khung đăng bài Facebook.',
  CONTENT_MISMATCH: 'Nội dung điền vào khung đăng Facebook không khớp với bản gốc nên đã dừng để tránh đăng sai.',
  SUBMISSION_SENT: 'Đã bấm nút Đăng trên Facebook. Hãy mở nhóm kiểm tra bài viết (hoặc chờ quản trị viên duyệt) rồi xác nhận kết quả.',
  DOM_CHANGED: 'Giao diện nhóm Facebook tải chậm hoặc thay đổi cấu trúc trước khi gửi bài.',
  CANCELLED: 'Người dùng đã dừng thao tác trước khi gửi bài.',
  CONNECTION_LOST: 'Mất kết nối hoặc phiên chạy bị gián đoạn; hãy kiểm tra trực tiếp trên Facebook trước khi thử lại.',
};
// A browser claim is an exclusive, single-use permission to attempt one explicit
// task item. No DOM result is accepted as an official Meta API success.
export function browserRoutes(db:PrismaClient){
  const router=Router(),core=new CoreService(db);
  const send=(res:any,data:any)=>res.json({data:json(data)});
  const owner=(device:any,claim:string)=>`browser:${device.id}:${tokenHash(claim)}`;
  const deviceLive=async(tx:any,d:any)=>{
    if(!await tx.extensionDevice.findFirst({where:{id:d.id,userId:d.userId,revokedAt:null,tokenExpiresAt:{gt:new Date()}}}))throw fail('DEVICE_REVOKED','Device authorization changed.',401);
  };
  const aggregate=async(tx:any,id:string)=>{
    const task=await tx.publishingTask.findUniqueOrThrow({where:{id},include:taskInclude});
    const status=deriveTaskStatus(taskDTO(task).items,{isPaused:task.status==='PAUSED',isCancelled:task.status==='CANCELLED'});
    await tx.publishingTask.update({where:{id},data:{status,finishedAt:['COMPLETED','FAILED','PARTIAL_FAILED','NEEDS_REVIEW','CANCELLED'].includes(status)?new Date():null}});
  };
  router.post('/items/:id/browser-claim',async(req,res)=>{
    const d=(req as any).device,id=validate(z.uuid(),req.params.id),claim=opaqueToken();validate(z.object({}).strict(),req.body);
    const result=await core.transaction(d.userId,async tx=>{
      await deviceLive(tx,d);await activePlan(tx,d.userId);
      const item=await tx.publishingTaskItem.findFirst({where:{id,userId:d.userId}});if(!item)throw fail('NOT_FOUND','Item not found.',404);
      await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${item.taskId}::uuid FOR UPDATE`;
      const task=await tx.publishingTask.findUniqueOrThrow({where:{id:item.taskId},include:taskInclude});
      const current=task.items.find(i=>i.id===id)!;
      if(task.executionMode!=='MANUAL_GROUP'||!validateUserConfirmItem(taskDTO(task),json(current)).allowed||!['PENDING','WAITING_CONFIRMATION'].includes(current.status))throw fail('BROWSER_CLAIM_DENIED','Only due unattempted group items can be claimed. Review uncertain results first.');
      if(task.facebookAccountId&&!await tx.facebookAccount.findFirst({where:{id:task.facebookAccountId,userId:d.userId,status:{not:'DISCONNECTED'}}}))throw fail('ACCOUNT_UNAVAILABLE','Task account is unavailable.',403);
      const url=normalizeFacebookGroupUrl(current.destinationUrlSnapshot);if(!url)throw fail('INVALID_DESTINATION','Invalid group destination.',422);
      const media=[];for(const ref of current.media){if(ref.media.status!=='READY')throw fail('INVALID_MEDIA','Media is not ready.',422);media.push({id:ref.mediaId,name:ref.media.originalName,mime:ref.media.mimeType,size:Number(ref.media.sizeBytes),url:await new S3MediaStorage().signed(ref.media.storageKey)});}
      if(media.reduce((sum,file)=>sum+file.size,0)>104857600)throw fail('BROWSER_MEDIA_LIMIT','Browser automation supports at most 100 MiB total attachments per attempt. Use the manual flow for larger posts.',422);
      await tx.publishingTaskItem.update({where:{id},data:{status:'PROCESSING',leaseOwner:owner(d,claim),leaseExpiresAt:new Date(Date.now()+90000),leaseHeartbeatAt:new Date(),attemptCount:{increment:1},startedAt:new Date(),errorCode:null,errorMessage:null}});
      await tx.publishingTask.update({where:{id:task.id},data:{status:'RUNNING',startedAt:task.startedAt??new Date()}});
      await record(tx,d.userId,'BROWSER_GROUP_ATTEMPT_CLAIMED','publishing_task_items',id);
      return {itemId:id,taskId:task.id,url,content:current.contentSnapshot,link:current.linkSnapshot,media,expiresIn:90};
    });send(res,{...result,claim});
  });
  router.post('/items/:id/browser-heartbeat',async(req,res)=>{
    const d=(req as any).device,id=validate(z.uuid(),req.params.id),{claim}=validate(z.object({claim:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict(),req.body);
    await core.transaction(d.userId,async tx=>{
      await deviceLive(tx,d);await activePlan(tx,d.userId);
      const item=await tx.publishingTaskItem.findFirst({where:{id,userId:d.userId}});if(!item)throw fail('NOT_FOUND','Item not found.',404);
      await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${item.taskId}::uuid FOR UPDATE`;
      const result=await tx.publishingTaskItem.updateMany({where:{id,userId:d.userId,status:'PROCESSING',leaseOwner:owner(d,claim),leaseExpiresAt:{gt:new Date()},task:{status:'RUNNING'}},data:{leaseExpiresAt:new Date(Date.now()+90000),leaseHeartbeatAt:new Date()}});
      if(!result.count)throw fail('BROWSER_LEASE_LOST','Browser attempt is no longer authorized.');
    });send(res,{authorized:true});
  });
  router.post('/items/:id/browser-result',async(req,res)=>{
    const d=(req as any).device,id=validate(z.uuid(),req.params.id);
    const input=validate(z.object({claim:z.string().regex(/^[A-Za-z0-9_-]{43}$/),outcome:z.enum(['NOT_SUBMITTED','SUBMITTED','UNKNOWN']),reason:z.enum(['COMPOSER_UNAVAILABLE','AUTH_REQUIRED','RESTRICTION','MEDIA_FAILED','CONTENT_MISMATCH','SUBMISSION_SENT','DOM_CHANGED','CANCELLED','CONNECTION_LOST']),detail:z.string().trim().max(500).nullable().optional()}).strict(),req.body);
    const resolvedMessage=input.detail||REASON_MESSAGES[input.reason]||input.reason;
    const isEmergencySafety=input.reason==='RESTRICTION'||input.reason==='AUTH_REQUIRED';
    await core.transaction(d.userId,async tx=>{
      await deviceLive(tx,d);
      const item=await tx.publishingTaskItem.findFirst({where:{id,userId:d.userId}});if(!item)throw fail('NOT_FOUND','Item not found.',404);
      await tx.$queryRaw`SELECT id FROM publishing_tasks WHERE id=${item.taskId}::uuid FOR UPDATE`;
      const changed=await tx.publishingTaskItem.updateMany({where:{id,userId:d.userId,status:'PROCESSING',leaseOwner:owner(d,input.claim)},data:{status:input.outcome==='NOT_SUBMITTED'?'FAILED':'NEEDS_REVIEW',errorCode:isEmergencySafety?input.reason:(input.outcome==='NOT_SUBMITTED'?'BROWSER_NOT_SUBMITTED':'BROWSER_RESULT_UNVERIFIED'),errorMessage:resolvedMessage,leaseOwner:null,leaseExpiresAt:null,finishedAt:new Date()}});
      if(!changed.count)throw fail('BROWSER_LEASE_LOST','Attempt already finalized or changed; do not resubmit.');
      if(isEmergencySafety){
        const srcTask=await tx.publishingTask.findUniqueOrThrow({where:{id:item.taskId}});
        await tx.publishingTask.updateMany({
          where:{
            userId:d.userId,
            executionMode:'MANUAL_GROUP',
            status:{in:['RUNNING','QUEUED','WAITING_CONFIRMATION']},
            ...(srcTask.facebookAccountId?{OR:[{facebookAccountId:srcTask.facebookAccountId},{facebookAccountId:null}]}:{}),
          },
          data:{status:'PAUSED'},
        });
        await record(tx,d.userId,`BROWSER_EMERGENCY_PAUSED_${input.reason}`,'publishing_tasks',item.taskId);
      }else{
        await aggregate(tx,item.taskId);
      }
      await record(tx,d.userId,`BROWSER_${input.outcome}`,'publishing_task_items',id);
    });send(res,{recorded:true,emergencyStopped:isEmergencySafety});
  });return router;
}
