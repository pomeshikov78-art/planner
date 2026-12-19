#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""3.67 / R-07: криптографическая политика PIN и challenge-response WS-вход.
   - s3$ = scrypt(s2$-хэш, соль) с параметром N в строке; миграция s2$→s3$+crv при
     успешном входе (REST/admin/legacy-WS), создание учёток сразу в s3$+crv;
   - challenge-response: сервер шлёт authChallenge {nonce} на подключении и обновляет
     nonce после каждой попытки входа; клиент отвечает resp=SHA256(nonce+':'+SHA256('wfm-cr$'+s2$));
     перехваченный ответ непригоден для повторного входа (nonce одноразовый);
   - legacy-вход по pinHash: для мигрированных учёток (есть crv) разрешён только с loopback
     (локальные инструменты), удалённый legacy отклонён (pass-the-hash закрыт);
     немигрированные учётки входят по legacy и мигрируют при первом успехе;
   - crv маскируется в выдачах пользователей; PT_SCRYPT_N / PT_CR_TTL_S — настройка.
   Идемпотентность: повторный запуск обнаруживает маркер R-07 и ничего не меняет."""
import io, os

HERE = os.path.dirname(os.path.abspath(__file__))
P = os.path.join(HERE, 'server', 'sync-server.mjs')
s = io.open(P, encoding='utf-8').read()
if 'R-07 (3.67)' in s:
    print('SKIP: патч 3.67 уже применён'); raise SystemExit(0)

def rep(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        raise SystemExit('ANCHOR FAIL [%s]: %d' % (label, n))
    s = s.replace(old, new, 1)

# 1) импорт timingSafeEqual
rep("import {createHash,randomBytes,scryptSync} from 'node:crypto';",
    "import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';", 'import')

# 2) KDF/CR-хелперы после hashPin
rep("const hashPin=pin=>'s2$'+sha256('planTabel$'+pin);",
    """const hashPin=pin=>'s2$'+sha256('planTabel$'+pin);
/* ===== R-07 (3.67): salted-KDF s3$ + challenge-response WS-вход =====
   s3$N$salt$scrypt(s2$-хэш,salt,N,r=8,p=1,32Б); crv=SHA256('wfm-cr$'+s2$) — StoredKey
   для challenge-response. Клиентский секрет остаётся s2$ (SHA-256 доступен и по http). */
const SCRYPT_N=+(E('PT_SCRYPT_N')||16384);
const CR_TTL=+(E('PT_CR_TTL_S')||120)*1000;
const hashPinS3=h=>{const salt=randomBytes(16).toString('hex');return 's3$'+SCRYPT_N+'$'+salt+'$'+scryptSync(h,salt,32,{N:SCRYPT_N,r:8,p:1}).toString('hex')};
const crvOf=h=>sha256('wfm-cr$'+h);
function s3Verify(h,st){const p=String(st).split('$');if(p.length!==4||p[0]!=='s3')return false;const N=+p[1]||16384;
  try{const calc=scryptSync(h,p[2],32,{N,r:8,p:1});const ref=Buffer.from(p[3],'hex');return calc.length===ref.length&&timingSafeEqual(calc,ref)}catch(e){return false}}
function pinVerify(usr,presented){const h=String(presented).startsWith('s2$')?String(presented):hashPin(safeStr(presented,64));
  const st=String((usr&&usr.pinHash)||'');if(st.startsWith('s3$'))return s3Verify(h,st);if(st.startsWith('s2$'))return st===h;return false}
async function pinMigrate(usr,presented){const h=String(presented).startsWith('s2$')?String(presented):hashPin(safeStr(presented,64));
  if(!String(usr.pinHash||'').startsWith('s3$')||!usr.crv){usr.pinHash=hashPinS3(h);usr.crv=crvOf(h);await saveUsers();
    await audit('pin-migrate','PIN → s3$+crv: '+usr.login,{login:usr.login})}}
const isLoopback=ip=>{const a=String(ip||'');return a==='127.0.0.1'||a==='::1'||a==='::ffff:127.0.0.1'};""", 'kdf helpers')

# 3) REST-вход: pinVerify + миграция
rep("""    const h=String((usr&&usr.pinHash)||'');
    const pinOk=h&&h===hashPin(safeStr(m.pin,64));
    if(!usr||usr.blocked||!pinOk){noteLoginFail(lk);await audit('auth-fail','REST: неверный вход '+safeStr(m.login,40));return sendJ(401,{err:'Неверная пара логин/PIN'})}
    noteLoginOk(lk);""",
    """    const pinOk=usr&&pinVerify(usr,safeStr(m.pin,64));
    if(!usr||usr.blocked||!pinOk){noteLoginFail(lk);await audit('auth-fail','REST: неверный вход '+safeStr(m.login,40));return sendJ(401,{err:'Неверная пара логин/PIN'})}
    noteLoginOk(lk);await pinMigrate(usr,safeStr(m.pin,64));   /* R-07: s2$→s3$+crv при успехе */""", 'rest login')

# 4) admin-вход: pinVerify + миграция
rep("""    const usr=findUser(login);
    const h=String((usr&&usr.pinHash)||'');
    const pinOk=h&&h===hashPin(pin);
    if(usr&&!usr.blocked&&pinOk){noteLoginOk(lk);""",
    """    const usr=findUser(login);
    const pinOk=usr&&pinVerify(usr,pin);
    if(usr&&!usr.blocked&&pinOk){noteLoginOk(lk);await pinMigrate(usr,pin);   /* R-07 */""", 'admin login')

# 5) создание учётки в /admin: сразу s3$+crv
rep("""      USERS.push({login:safeStr(u.login,60),pinHash:hashPin(np),role:u.role||'viewer',
        emp:u.emp||null,allow:u.allow||[],deny:u.deny||[],modsOff:u.modsOff||[],blocked:false});""",
    """      USERS.push({login:safeStr(u.login,60),pinHash:hashPinS3(hashPin(np)),crv:crvOf(hashPin(np)),role:u.role||'viewer',
        emp:u.emp||null,allow:u.allow||[],deny:u.deny||[],modsOff:u.modsOff||[],blocked:false});   /* R-07 */""", 'userSave')

# 6) сброс PIN: s3$+crv
rep("    usr.pinHash=hashPin(np);await saveUsers();invalidateTokens(m.login);",
    "    usr.pinHash=hashPinS3(hashPin(np));usr.crv=crvOf(hashPin(np));await saveUsers();invalidateTokens(m.login);   /* R-07 */", 'resetPin')

# 7) маскировка crv в выдачах пользователей
rep("if(req.method==='GET')return sendJ(200,{ok:1,users:USERS.map(x=>({...x,pinHash:'***'}))});",
    "if(req.method==='GET')return sendJ(200,{ok:1,users:USERS.map(x=>({...x,pinHash:'***',crv:x.crv?'***':undefined}))});", 'mask rest users')
rep("if(act==='users')return{ok:1,users:(USERS||[]).map(u=>({...u,pinHash:u.pinHash?'***':''}))};",
    "if(act==='users')return{ok:1,users:(USERS||[]).map(u=>({...u,pinHash:u.pinHash?'***':'',crv:u.crv?'***':undefined}))};", 'mask ws users')

# 8) authChallenge при подключении
rep("""  CLIENTS.add(ws);
  ws.on('message',async data=>{""",
    """  CLIENTS.add(ws);
  /* R-07 (3.67): одноразовый nonce для challenge-response; обновляется после каждой попытки входа */
  if(USERS){ws._crNonce={v:randomBytes(16).toString('hex'),exp:now()+CR_TTL};send(ws,{type:'authChallenge',nonce:ws._crNonce.v})}
  ws.on('message',async data=>{""", 'challenge on connect')

# 9) WS-вход: CR + legacy-гейтинг + миграция
rep("""    const usr=findUser(safeStr(m.login,60));
    if(!usr||usr.blocked||usr.pinHash!==safeStr(m.pinHash,200)){
      noteLoginFail(lk);
      await audit('auth-fail','неверный вход: '+safeStr(m.login,40),{ip:ws._socket&&ws._socket.remoteAddress});
      return send(ws,{type:'authfail',text:'Неверная пара логин/PIN'});
    }
    noteLoginOk(lk);
    const token=issueToken(usr);ws.token=token;ws.login=usr.login;
    await audit('auth-ok','вход: '+usr.login+' ('+usr.role+')');""",
    """    const usr=findUser(safeStr(m.login,60));
    /* R-07: ротация nonce — каждая попытка входа получает свежий challenge */
    const n=ws._crNonce;
    ws._crNonce={v:randomBytes(16).toString('hex'),exp:now()+CR_TTL};
    send(ws,{type:'authChallenge',nonce:ws._crNonce.v});
    let authMethod='';
    if(m.cr&&m.resp){
      if(!n||now()>n.exp){noteLoginFail(lk);return send(ws,{type:'authfail',text:'challenge истёк — повторите вход'})}
      if(!usr||usr.blocked){noteLoginFail(lk);await audit('auth-fail','CR: неверный вход '+safeStr(m.login,40));return send(ws,{type:'authfail',text:'Неверная пара логин/PIN'})}
      if(!usr.crv)return send(ws,{type:'authfail',code:'need-legacy',text:'учётка ещё не мигрирована — повторите вход'});
      const expect=sha256(n.v+':'+usr.crv);const got=safeStr(m.resp,200);
      if(got.length!==expect.length||!timingSafeEqual(Buffer.from(got),Buffer.from(expect))){
        noteLoginFail(lk);await audit('auth-fail','CR: неверный ответ '+safeStr(m.login,40),{ip:ws._socket&&ws._socket.remoteAddress});
        return send(ws,{type:'authfail',text:'Неверная пара логин/PIN'});
      }
      authMethod='cr';
    }else{
      const ph=safeStr(m.pinHash,200);
      if(usr&&usr.crv&&!isLoopback(ws._socket&&ws._socket.remoteAddress)){
        noteLoginFail(lk);await audit('auth-fail','legacy-вход отклонён (pass-the-hash, R-07): '+safeStr(m.login,40),{ip:ws._socket&&ws._socket.remoteAddress});
        return send(ws,{type:'authfail',text:'Сервер требует challenge-response — обновите клиент до 3.67+'});
      }
      if(!usr||usr.blocked||!ph.startsWith('s2$')||!pinVerify(usr,ph)){
        noteLoginFail(lk);
        await audit('auth-fail','неверный вход: '+safeStr(m.login,40),{ip:ws._socket&&ws._socket.remoteAddress});
        return send(ws,{type:'authfail',text:'Неверная пара логин/PIN'});
      }
      authMethod='legacy';
    }
    noteLoginOk(lk);
    if(authMethod==='legacy')await pinMigrate(usr,safeStr(m.pinHash,200));   /* R-07: миграция при первом успехе */
    const token=issueToken(usr);ws.token=token;ws.login=usr.login;
    await audit('auth-ok','вход: '+usr.login+' ('+usr.role+')',{method:authMethod});""", 'ws login cr')

io.open(P, 'w', encoding='utf-8').write(s)
print('OK: server/sync-server.mjs — R-07 (s3$ KDF + challenge-response), +%d симв.' % 0)

# make-user.mjs: создание сразу s3$+crv
MU = os.path.join(HERE, 'server', 'make-user.mjs')
t = io.open(MU, encoding='utf-8').read()
if 's3$' not in t:
    t = t.replace("import {createHash} from 'node:crypto';",
                  "import {createHash,randomBytes,scryptSync} from 'node:crypto';")
    t = t.replace("const pinHash='s2$'+createHash('sha256').update('planTabel$'+pin).digest('hex');",
                  """const sha256=x=>createHash('sha256').update(x).digest('hex');
const h2='s2$'+sha256('planTabel$'+pin);
/* R-07 (3.67): хранение s3$ (scrypt с солью) + crv для challenge-response */
const N=+(process.env.PT_SCRYPT_N||16384);
const salt=randomBytes(16).toString('hex');
const pinHash='s3$'+N+'$'+salt+'$'+scryptSync(h2,salt,32,{N,r:8,p:1}).toString('hex');
const crv=sha256('wfm-cr$'+h2);""")
    t = t.replace("const rec={login,pinHash,role,", "const rec={login,pinHash,crv,role,")
    t = t.replace("data.users[i]={...data.users[i],...rec,pinHash:pin==='-'?oldPin:pinHash};",
                  "data.users[i]={...data.users[i],...rec,pinHash:pin==='-'?oldPin:pinHash,crv:pin==='-'?data.users[i].crv:crv};")
    t = t.replace("PIN хранится как SHA-256 хэш ('s2$…') — тот же формат, что проверяет сервер и клиент.",
                  "PIN хранится как scrypt-хэш ('s3$N$salt$…') + crv для challenge-response (R-07, 3.67); сервер читает и легаси 's2$'.")
    io.open(MU, 'w', encoding='utf-8').write(t)
    print('OK: server/make-user.mjs — s3$+crv')
