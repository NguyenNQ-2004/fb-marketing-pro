import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { getDatabase, disconnectDatabase } from '../packages/database/src/index.ts';
import { hashPassword } from '../apps/api/src/lib/password.ts';
import { schemas, validate } from '../apps/api/src/modules/auth/validation.ts';
const root=fileURLToPath(new URL('../.env',import.meta.url));if(existsSync(root))loadEnvFile(root);
// Explicit operator command, never executed by server startup or migration.
if(process.env.ALLOW_ADMIN_BOOTSTRAP!=='true')throw Error('Explicit ALLOW_ADMIN_BOOTSTRAP=true is required.');
const input=validate(schemas.register,{email:process.env.ADMIN_BOOTSTRAP_EMAIL,displayName:process.env.ADMIN_BOOTSTRAP_NAME,password:process.env.ADMIN_BOOTSTRAP_PASSWORD});
const db=getDatabase();
try{
  const passwordHash=await hashPassword(input.password);
  await db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(783621)`;
    if(await tx.user.count({where:{role:'ADMIN'}}))throw Error('An administrator already exists; use authenticated administration.');
    if(await tx.user.findUnique({where:{email:input.email}}))throw Error('Email already exists; bootstrap cannot overwrite an account.');
    const user=await tx.user.create({data:{email:input.email,displayName:input.displayName,passwordHash,role:'ADMIN'}});
    await tx.post.createMany({data:Array.from({length:10},(_,i)=>({userId:user.id,slotNumber:i+1,status:'DRAFT' as const}))});
    await tx.auditLog.create({data:{actorUserId:user.id,action:'INITIAL_ADMIN_BOOTSTRAPPED',entityType:'users',entityId:user.id,metadata:{}}});
  });
  process.stdout.write('Initial administrator created. Remove bootstrap variables from the environment.\n');
}catch{process.stderr.write('Administrator bootstrap refused or failed (details omitted).\n');process.exitCode=1;}finally{delete process.env.ADMIN_BOOTSTRAP_PASSWORD;await disconnectDatabase();}
