#!/usr/bin/env node
/* Создание/обновление пользователя офлайн-аутентификации WFM.
   Использование:
     node server/make-user.mjs <login> <pin> <role> [users.json] [emp] [--allow=a,b] [--deny=c,d] [--mods=m1,m2] [--block]
   Роли: admin | hr | editor | tab | viewer
   PIN хранится ТОЛЬКО как salted scrypt-хэш ('s3$N$salt$…') без бессольного crv (Wave 1 P0 / NEW-02).
   Для передачи PIN без аргумента командной строки поддерживается --pin-stdin.
   Формат файла: {"users":[{login,pinHash,role,emp,allow,deny,modsOff,blocked}]} */
import {readFileSync,writeFileSync,renameSync,chmodSync} from 'node:fs';
import {createHash,randomBytes,scryptSync} from 'node:crypto';
import path from 'node:path';

const args=process.argv.slice(2);
if(args.length<3){
  console.log('Использование: node server/make-user.mjs <login> <pin> <role> [users.json] [emp] [--allow=a,b] [--deny=c,d] [--mods=m1,m2] [--block]');
  process.exit(1);
}
const login=args[0];let pin=args[1];const role=args[2];
if(args.includes('--pin-stdin')||pin==='--stdin'){
  pin=readFileSync(0,'utf8').replace(/[\r\n]+$/,'');
}
if(pin!=='-'&&String(pin||'').length<6){
  console.error('Ошибка: PIN должен быть не короче 6 символов (или "-" для сохранения прежнего PIN).');
  process.exit(1);
}
const ROLES=['admin','hr','editor','tab','viewer'];
if(!ROLES.includes(role)){console.error('Роль должна быть одной из: '+ROLES.join(', '));process.exit(1)}
let file='users.json',emp=null;
const flags={};
{
  const rest=args.slice(3);
  const pos=[];
  for(const a of rest){
    if(a.startsWith('--')){const eq=a.indexOf('=');const k=a.slice(2,eq<0?a.length:eq);flags[k]=eq<0?'1':a.slice(eq+1)}
    else pos.push(a);
  }
  if(pos[0]&&pos[0].endsWith('.json')){file=pos[0];emp=pos[1]||null}
  else if(pos[0]){emp=pos[0];if(pos[1]&&pos[1].endsWith('.json'))file=pos[1]}
}

const sha256=x=>createHash('sha256').update(x).digest('hex');
const h2='s2$'+sha256('planTabel$'+pin);
/* Wave 1 P0 (NEW-02): ТОЛЬКО s3$ (scrypt с индивидуальной солью); поле crv удалено */
const N=+(process.env.PT_SCRYPT_N||16384);
const salt=randomBytes(16).toString('hex');
const pinHash='s3$'+N+'$'+salt+'$'+scryptSync(h2,salt,32,{N,r:8,p:1}).toString('hex');
let data={users:[]};
try{data=JSON.parse(readFileSync(file,'utf8'));if(Array.isArray(data))data={users:data}}catch(e){}
if(!Array.isArray(data.users))data.users=[];
const rec={login,pinHash,role,
  emp:flags.emp!==undefined?flags.emp:emp,
  allow:flags.allow?String(flags.allow).split(',').filter(Boolean):[],
  deny:flags.deny?String(flags.deny).split(',').filter(Boolean):[],
  modsOff:flags.mods?String(flags.mods).split(',').filter(Boolean):[],
  blocked:!!flags.block};
const i=data.users.findIndex(u=>u.login===login);
if(i>=0){
  const oldPin=data.users[i].pinHash;
  const merged={...data.users[i],...rec,pinHash:pin==='-'?oldPin:pinHash};
  delete merged.crv;
  data.users[i]=merged;
  console.log('Обновлён пользователь:',login,'→ роль',role);
}else{
  data.users.push(rec);
  console.log('Добавлен пользователь:',login,'· роль',role,rec.emp?'· emp '+rec.emp:'');
}
const target=path.resolve(file);
const tmp=target+'.tmp.'+process.pid;
writeFileSync(tmp,JSON.stringify(data,null,1),{mode:0o600});
try{chmodSync(tmp,0o600)}catch(e){}
renameSync(tmp,target);
console.log('Файл:',path.resolve(file),'· запуск сервера: PT_USERS_FILE='+path.resolve(file)+' node server/sync-server.mjs');
