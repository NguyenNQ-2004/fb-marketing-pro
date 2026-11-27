import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { getDatabase, disconnectDatabase } from '../packages/database/src/index.ts';
import { S3MediaStorage } from '../apps/api/src/modules/core/adapters.ts';
const root=fileURLToPath(new URL('../.env',import.meta.url));if(existsSync(root))loadEnvFile(root);
const apply=process.argv.includes('--apply');
if(apply&&process.env.ALLOW_ORPHAN_MEDIA_DELETE!=='true')throw Error('Deletion requires explicit ALLOW_ORPHAN_MEDIA_DELETE=true.');
const hours=Number(process.env.MEDIA_ORPHAN_GRACE_HOURS??48);
if(!Number.isFinite(hours)||hours<24)throw Error('Orphan grace must be at least 24 hours.');
const before=new Date(Date.now()-hours*3600000),db=getDatabase(),storage=new S3MediaStorage();
try{
  const candidates=await db.mediaFile.findMany({where:{createdAt:{lt:before},posts:{none:{}},taskItems:{none:{}}},take:100,select:{id:true}});
  process.stdout.write(JSON.stringify({mode:apply?'apply':'dry-run',candidates:candidates.map(c=>c.id)})+'\n');
  if(apply)for(const candidate of candidates)await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM media_files WHERE id=${candidate.id}::uuid FOR UPDATE`;
    const file=await tx.mediaFile.findFirst({where:{id:candidate.id,createdAt:{lt:before},posts:{none:{}},taskItems:{none:{}}}});
    if(!file)return;
    // Delete is idempotent; metadata is retained on storage error and retried later.
    await storage.remove(file.storageKey);await tx.mediaFile.delete({where:{id:file.id}});
    await tx.auditLog.create({data:{actorUserId:null,action:'ORPHAN_MEDIA_REMOVED',entityType:'media_files',entityId:file.id,metadata:{}}});
  },{timeout:15000});
}catch{process.stderr.write('Media cleanup stopped; review storage/database configuration.\n');process.exitCode=1;}finally{await disconnectDatabase();}
