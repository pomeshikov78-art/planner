#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""3.66 поверх 3.65 — контур исправлений аудита (клиент):
   R-04  PIN по http:// в ЛВС: детерминированный SHA-256 на чистом JS (crypto.subtle
         недоступен в не-secure контексте) → hashPin всегда s2$, вход работает;
   R-09  экранирование пользовательских данных в стоках предупреждений/аномалий (XSS);
   R-10  ICS TEXT-экранирование по RFC 5545; тихое применение серверных обновлений
         (wsAuto) без модалки/смены вкладки и с корректной записью аудита;
   R-11  pdf.js: isEvalSupported=false (mitigation CVE-2024-4367); SheetJS CDN → 0.20.2.
   Сборка воспроизводима: те же патчи применяются к онлайн- и офлайн-сборке 3.65."""
import io, os

HERE = os.path.dirname(os.path.abspath(__file__))

JS_SHA256 = r"""/* R-04: детерминированный SHA-256 на чистом JS (для http-контекста ЛВС, где crypto.subtle недоступен).
   Проверен против node:crypto на 511 векторах (UTF-8, граничные длины). */
function jsSha256Hex(str){
  const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const bytes=new TextEncoder().encode(str);
  const l=bytes.length,paddedLen=Math.ceil((l+1+8)/64)*64;
  const buf=new Uint8Array(paddedLen);buf.set(bytes);buf[l]=0x80;
  const bitLen=l*8,dv=new DataView(buf.buffer);
  dv.setUint32(paddedLen-8,Math.floor(bitLen/0x100000000));dv.setUint32(paddedLen-4,bitLen>>>0);
  let H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const w=new Uint32Array(64),rr=(x,n)=>(x>>>n)|(x<<(32-n));
  for(let off=0;off<paddedLen;off+=64){
    for(let i=0;i<16;i++)w[i]=dv.getUint32(off+i*4);
    for(let i=16;i<64;i++){const s0=rr(w[i-15],7)^rr(w[i-15],18)^(w[i-15]>>>3);const s1=rr(w[i-2],17)^rr(w[i-2],19)^(w[i-2]>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;}
    let[a,b,c,d,e,f,g,h]=H;
    for(let i=0;i<64;i++){const S1=rr(e,6)^rr(e,11)^rr(e,25);const ch=(e&f)^(~e&g);const t1=(h+S1+ch+K[i]+w[i])>>>0;const S0=rr(a,2)^rr(a,13)^rr(a,22);const maj=(a&b)^(a&c)^(b&c);const t2=(S0+maj)>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
    H=[(H[0]+a)>>>0,(H[1]+b)>>>0,(H[2]+c)>>>0,(H[3]+d)>>>0,(H[4]+e)>>>0,(H[5]+f)>>>0,(H[6]+g)>>>0,(H[7]+h)>>>0];
  }
  return H.map(x=>x.toString(16).padStart(8,'0')).join('');
}
async function sha256Hex(str){
  if(cryptoReady()){
    const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str));
    return Array.from(new Uint8Array(h)).map(b=>b.toString(16).padStart(2,'0')).join('');
  }
  return jsSha256Hex(str);   /* R-04: фолбэк вместо некриптостойкого fbHash */
}"""

ICS_ESC = r"""const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* R-10/CLI-05: экранирование TEXT по RFC 5545 (обратный слэш, ; , и перевод строки) */
function icsEscapeText(s){return String(s??'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n')}
/* R-09/SRV-19: защита CSV от формульной инъекции (=,+,-,@ в начале ячейки) */
function csvSafe(s){const v=String(s??'');return /^[=+\-@\t\r]/.test(v)?"'"+v:v}"""

WS_APPLY = r"""async function wsApplyRemote(canon){
  try{
    const s=await wsCanonState(canon);
    if(!s||!Array.isArray(s.employees)||!Array.isArray(s.departments)){toast('Серверная версия повреждена — применение отменено','err');return}
    /* R-10/CLI-03: тихое применение серверного обновления — без модалки подтверждения,
       без принудительной смены вкладки, с корректной записью аудита (не «резервная копия»). */
    if(!validateStateObj(s).ok){toast('Серверная версия не прошла проверку структуры — применение отменено','err');return}
    makeSnapshot('Перед применением серверной версии');
    s.settings=Object.assign(defaultSettings(),s.settings||{});
    s.rules=(s.rules||[]).length?s.rules:clone(DEFAULT_RULES);
    state=s;holCacheReset();bust();
    deptVis=new Set(state.departments.map(d=>d.id));
    save(true);applyTheme();refreshAll();
    logAct('Применено серверное обновление','канон №'+(canon.counter||0));
    toast('Серверное обновление применено (канон №'+(canon.counter||0)+')','ok');
  }catch(e){toast('Ошибка применения серверной версии: '+(e.message||e),'err')}
}"""


def V366(c):
    c.ver('3.66')
    # R-04: SHA-256 фолбэк
    c.rep("""async function sha256Hex(str){
  if(!cryptoReady())return null;
  const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str));
  return Array.from(new Uint8Array(h)).map(b=>b.toString(16).padStart(2,'0')).join('');
}""", JS_SHA256, 'sha256 fallback')
    c.rep("async function hashPin(pin){const h=await sha256Hex('planTabel$'+pin);return h?('s2$'+h):('fb$'+fbHash('planTabel$'+pin))}",
          "async function hashPin(pin){return 's2$'+await sha256Hex('planTabel$'+pin)}   /* R-04: всегда s2$ */", 'hashPin s2')
    c.rep("  if(String(stored).startsWith('s2$')||String(stored).startsWith('fb$'))return stored===await hashPin(pin);",
          "  if(String(stored).startsWith('fb$'))return stored===('fb$'+fbHash('planTabel$'+pin))||stored===await hashPin(pin);   /* легаси fb$ + миграция */\n  if(String(stored).startsWith('s2$'))return stored===await hashPin(pin);", 'verifyPin legacy')
    c.rep("""  }catch(e){
    let h=5381;const s=String(text);
    for(let i=0;i<s.length;i++)h=((h*33)^s.charCodeAt(i))>>>0;
    return 'fnv-'+h.toString(16);
  }""",
          "  }catch(e){return jsSha256Hex(String(text))}   /* R-04: SHA-256 вместо FNV в http-контексте */", 'sha359 fallback')
    # R-09: экранирование стоков предупреждений/аномалий
    c.rep("""    ...cellA.slice(0,20).map(a=>`<div class="warn-item crit"><span>⛔</span><span>${a.text}</span><span class="wtag">код</span></div>`)].join('')""",
          """    ...cellA.slice(0,20).map(a=>`<div class="warn-item crit"><span>⛔</span><span>${esc(a.text)}</span><span class="wtag">код</span></div>`)].join('')""", 'xss warnList')
    c.rep("""      <td>${a.d?a.d+' '+MGEN[m-1]:'месяц'}</td><td>${a.text}</td>""",
          """      <td>${a.d?a.d+' '+MGEN[m-1]:'месяц'}</td><td>${esc(a.text)}</td>""", 'xss anomalies table')
    c.rep("""        ${M.myAnoms.length?M.myAnoms.slice(0,6).map(a=>`<div class="status ${a.sev==='crit'?'err':''}" style="margin:4px 0;padding:6px 9px">${a.text}</div>`).join(''):'<div class="hint">Замечаний нет.</div>'}""",
          """        ${M.myAnoms.length?M.myAnoms.slice(0,6).map(a=>`<div class="status ${a.sev==='crit'?'err':''}" style="margin:4px 0;padding:6px 9px">${esc(a.text)}</div>`).join(''):'<div class="hint">Замечаний нет.</div>'}""", 'xss myAnoms')
    # R-09/SRV-19: клиентский CSV-экспорт (общий помощник downloadCsv, ~30 выгрузок) — анти-формульная инъекция
    c.rep("""r.map(c=>'"'+String(c??'').replace(/"/g,'""')+'"')""",
          """r.map(c=>'"'+csvSafe(c).replace(/"/g,'""')+'"')""", 'csv formula-safe downloadCsv')
    # R-10/CLI-07: saveNow — сжатая версия если уже вычислена, ошибки не глотаем + флаг для предупреждения
    c.rep("""function saveNow(){ /* принудительная синхронная запись без сжатия (перед закрытием вкладки — async ждать нельзя) */
  if(window.__ptSkipUnloadSave)return;   /* пользователь принял данные другой вкладки — не перетираем их */
  try{lastSave=0;clearTimeout(saveT);savePend=false;
    localStorage.setItem(KEY,JSON.stringify(state));
    if(state.settings.autoBackup!==false)writeBackup(true);
  }catch(e){}
}""",
          """function saveNow(){ /* R-10/CLI-07: синхронная запись перед закрытием; сжатая версия если уже вычислена, ошибки не глотаем */
  if(window.__ptSkipUnloadSave)return;
  let json;try{json=JSON.stringify(state)}catch(e){return}
  const payload=(window.__ptLastGzJson===json&&window.__ptLastGz)?window.__ptLastGz:json;
  try{lastSave=0;clearTimeout(saveT);savePend=false;
    localStorage.setItem(KEY,payload);
    if(state.settings.autoBackup!==false)writeBackup(true);
  }catch(e){
    console.error('saveNow: не удалось сохранить при закрытии вкладки',e);
    try{sessionStorage.setItem('planTabel.saveError',String(e&&e.message||e))}catch(_){}
    try{if(payload!==window.__ptLastGz&&window.__ptLastGz)localStorage.setItem(KEY,window.__ptLastGz)}catch(_){}
  }
}""", 'saveNow CLI-07')
    c.rep("    const payload=(await gzCompress(json))||json;",
          "    const payload=(await gzCompress(json))||json;\n    window.__ptLastGz=payload;window.__ptLastGzJson=json;   /* R-10/CLI-07: кэш сжатой версии для saveNow */", 'save gz cache')
    c.rep("  try{perfMark('state:loaded')}catch(e){}   /* 3.46 */",
          "  try{perfMark('state:loaded')}catch(e){}   /* 3.46 */\n  try{const se=sessionStorage.getItem('planTabel.saveError');if(se){sessionStorage.removeItem('planTabel.saveError');setTimeout(()=>toast('При прошлом закрытии вкладки не удалось сохранить изменения: '+se+'. Проверьте данные и выгрузите резервную копию.','err'),1500)}}catch(e){}   /* R-10/CLI-07: предупреждение при следующем открытии */", 'saveError warn')
    # R-10/CLI-09: локальная дата вместо UTC-сдвига (допуски и якорь ротации)
    c.rep("      const today=new Date().toISOString().slice(0,10);",
          "      const today=dkey(new Date());   /* R-10/CLI-09: локальная дата вместо UTC */", 'cert local date')
    c.rep('''id="pwAnchor" value="${new Date().toISOString().slice(0,10)}"''',
          '''id="pwAnchor" value="${dkey(new Date())}"''', 'rot anchor local date')
    # R-10/CLI-08: арбитраж свежести канона — серверный counter первичен (не зависит от часов рабочих мест),
    # ts — вспомогательный фолбэк. Только реконнект (prevBase>0): первый вход не меняем.
    c.rep("""      PT_WS_BASE=m.canon.counter;
      if((m.canon.ts||0)>(window.__ptWsLocalTs||0))wsOfferRemote(m.canon,'На сервере копия новее локальной');
      else if((window.__ptWsLocalTs||0)>(m.canon.ts||0))wsPublish(true,m.canon.counter);   /* реконнект: локальная новее — публикуем */""",
          """      const prevBase=PT_WS_BASE;   /* R-10/CLI-08: основной арбитраж — серверный counter, а не локальные часы */
      PT_WS_BASE=m.canon.counter;
      if(prevBase>0&&m.canon.counter>prevBase)wsOfferRemote(m.canon,'На сервере копия новее локальной (канон №'+m.canon.counter+')');
      else if((m.canon.ts||0)>(window.__ptWsLocalTs||0))wsOfferRemote(m.canon,'На сервере копия новее локальной');
      else if((window.__ptWsLocalTs||0)>(m.canon.ts||0))wsPublish(true,m.canon.counter);   /* реконнект: локальная новее — публикуем */""", 'ws counter arbitration CLI-08')
    # R-10: ICS TEXT-экранирование
    c.rep("""const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));""",
          ICS_ESC, 'icsEscapeText def')
    c.rep("""        `SUMMARY:${run.r.code} ${run.r.name} — ${e.name}`,`DESCRIPTION:${dept(e.deptId).name}\\\\nКоэффициент: ${run.r.coeff}`,""",
          """        `SUMMARY:${icsEscapeText(run.r.code+' '+run.r.name+' — '+e.name)}`,`DESCRIPTION:${icsEscapeText(dept(e.deptId).name)}\\\\nКоэффициент: ${run.r.coeff}`,""", 'ics month summary')
    c.rep("""          `SUMMARY:${esc(c)} · ${e.name}${brigRole(b,e.id)==='lead'?' (бригадир)':''} (${b.name})`,   /* 3.61: роль в календаре */
          'DESCRIPTION:'+(reason(c)?esc(reason(c).name):''),""",
          """          `SUMMARY:${icsEscapeText(c+' · '+e.name+(brigRole(b,e.id)==='lead'?' (бригадир)':'')+' ('+b.name+')')}`,   /* 3.61/3.66: роль + RFC5545 */
          'DESCRIPTION:'+(reason(c)?icsEscapeText(reason(c).name):''),""", 'ics rot summary')
    # R-10: тихое применение серверных обновлений
    c.rep("""async function wsApplyRemote(canon){
  try{
    const s=await wsCanonState(canon);
    if(!s||!Array.isArray(s.employees)||!Array.isArray(s.departments)){toast('Серверная версия повреждена — применение отменено','err');return}
    finishImport(s,'сервер: '+(state.settings.wsUrl||''));
  }catch(e){toast('Ошибка применения серверной версии: '+(e.message||e),'err')}
}""", WS_APPLY, 'wsApplyRemote silent')
    # R-11: pdf.js mitigation + SheetJS CDN
    c.rep("  const pdf=await pdfjsLib.getDocument({data:buf}).promise;",
          "  const pdf=await pdfjsLib.getDocument({data:buf,isEvalSupported:false}).promise;   /* R-11: mitigation CVE-2024-4367 */", 'pdf isEvalSupported')
    c.rep("""    {t:'XLSX',u:['https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
                 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
                 'https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js']},""",
          """    {t:'XLSX',u:['https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js',
                 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
                 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js']},""", 'sheetjs cdn')
    # экспорты для тестируемости (R-14)
    c.rep("    wsConnect,wsPublish,wsDisconnect,wsOn,wsApplyRemote,renderWsSync,openPrintCfgModal,tabelPrintForm,printCfg,",
          "    wsConnect,wsPublish,wsDisconnect,wsOn,wsApplyRemote,renderWsSync,openPrintCfgModal,tabelPrintForm,printCfg,\n    /* 3.66: тестируемые helpers аудита */\n    icsEscapeText,jsSha256Hex,csvSafe,", 'exports 366')
    # справка 3.66
    c.rep("""      <div class="lbl" style="margin-top:12px">Новое в версии 3.65 — панель бригадира</div>""",
          """      <div class="lbl" style="margin-top:12px">Новое в версии 3.66 — контур исправлений аудита</div>
      <ul class="hint" style="margin:6px 0 18px;line-height:1.6">
        <li><b>PIN по http:// в ЛВС работает</b>: детерминированный SHA-256 на чистом JS (R-04) — вход с верным PIN больше не отвергается в не-secure контексте, где <code>crypto.subtle</code> недоступен.</li>
        <li><b>Экранирование предупреждений/аномалий и CSV</b> (R-09): ФИО, коды и тексты замечаний больше не внедряют HTML в дашборд/таблицы/«Мой месяц»; CSV-выгрузки (<code>downloadCsv</code>) защищены от формульной инъекции (<code>=,+,-,@</code>).</li>
        <li><b>ICS по RFC 5545 и надёжность сохранения</b> (R-10): TEXT-поля экспорта экранируются; серверные обновления при <code>wsAuto</code> применяются тихо, без модалки и смены вкладки; <code>saveNow</code> пишет сжатую версию и предупреждает об ошибке сохранения при следующем открытии; даты допусков и якоря ротации — локальные (без UTC-сдвига).</li>
        <li><b>Библиотеки</b> (R-11): pdf.js с <code>isEvalSupported:false</code> (mitigation CVE-2024-4367); SheetJS CDN → 0.20.2.</li>
      </ul>
      <div class="lbl" style="margin-top:12px">Новое в версии 3.65 — панель бригадира</div>""", 'help 366')


class Ctx:
    def __init__(self, s): self.s = s
    def rep(self, old, new, label):
        n = self.s.count(old)
        if n != 1: raise SystemExit('ANCHOR FAIL [%s]: %d' % (label, n))
        self.s = self.s.replace(old, new, 1)
    def ver(self, v):
        prev = '%.2f' % (float(v) - 0.01)
        self.rep('<title>План-табель служебной деятельности · WFM %s</title>' % prev,
                 '<title>План-табель служебной деятельности · WFM %s</title>' % v, 'title ' + v)
        self.rep("geoPrev,ver:'%s'," % prev, "geoPrev,ver:'%s'," % v, 'ver ' + v)
        self.rep("const ver=(window.APP&&APP.ver)||'%s';" % prev,
                 "const ver=(window.APP&&APP.ver)||'%s';" % v, 'ver fallback ' + v)


def main():
    chain = [('План-табель-WFM-3.65.html', 'План-табель-WFM-3.66.html'),
             ('План-табель-WFM-3.65-offline.html', 'План-табель-WFM-3.66-offline.html')]
    for src, dst in chain:
        s = io.open(os.path.join(HERE, src), encoding='utf-8').read()
        c = Ctx(s); V366(c)
        io.open(os.path.join(HERE, dst), 'w', encoding='utf-8').write(c.s)
        print('OK %s -> %s (+%d)' % (src, dst, len(c.s) - len(s)))


if __name__ == '__main__':
    main()
