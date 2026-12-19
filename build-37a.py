#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""3.67 поверх 3.66 — R-07: challenge-response WS-вход (клиент).
   Сервер (patch-server-367.py) шлёт authChallenge {nonce}; клиент отвечает
   resp = SHA256(nonce + ':' + SHA256('wfm-cr$' + s2$-хэш)) — перехваченный ответ
   непригоден для повторного входа. Легаси-путь сохранён для старых серверов и
   немигрированных учёток (код need-legacy → автоматический повтор по pinHash).
   Офлайн-сборка 3.67 собирается восстановленным билдером:
     node tests/build-offline.mjs --online План-табель-WFM-3.67.html \
       --donor План-табель-WFM-3.66-offline.html --out План-табель-WFM-3.67-offline.html
   (область ассетов 3.66-offline уже несёт SheetJS 0.20.2, этап 7)."""
import io, os

HERE = os.path.dirname(os.path.abspath(__file__))

CR_HELPERS = r"""/* R-07 (3.67): challenge-response WS-вход — сервер выдаёт одноразовый nonce,
   ответ привязан к нему; перехват ответа не даёт повторного входа (pass-the-hash закрыт). */
async function crStoredKey(pinHash){return await sha256Hex('wfm-cr$'+pinHash)}
async function crResponse(nonce,pinHash){return await sha256Hex(nonce+':'+await crStoredKey(pinHash))}
let PT_CR_NONCE=null,PT_LAST_LOGIN=null;"""


def V367(c):
    c.ver('3.67')
    # 1) CR-хелперы сразу после sha256Hex
    c.rep("""  return jsSha256Hex(str);   /* R-04: фолбэк вместо некриптостойкого fbHash */
}""",
          """  return jsSha256Hex(str);   /* R-04: фолбэк вместо некриптостойкого fbHash */
}
""" + CR_HELPERS, 'cr helpers')
    # 2) приём challenge от сервера
    c.rep("    if(m.type==='authfail'||m.type==='autherr'){",
          """    if(m.type==='authChallenge'){PT_CR_NONCE=String(m.nonce||'');return}   /* R-07 (3.67) */
    if(m.type==='authfail'||m.type==='autherr'){""", 'authChallenge handler')
    # 3) автоматический легаси-повтор для немигрированной учётки (код need-legacy)
    c.rep("""      if(m.type==='authfail'){
        showWsLogin(PT_WS_URL);""",
          """      if(m.type==='authfail'){
        /* R-07: учётка ещё не мигрирована на сервере — тихо повторяем легаси-вход один раз */
        if(m.code==='need-legacy'&&PT_LAST_LOGIN){const L=PT_LAST_LOGIN;PT_LAST_LOGIN=null;
          try{PT_WS&&PT_WS.send(JSON.stringify({type:'login',login:L.login,pinHash:L.pinHash}))}catch(e){}
          return}
        showWsLogin(PT_WS_URL);""", 'need-legacy fallback')
    # 4) отправка входа: CR при наличии nonce, иначе легаси (старый сервер)
    c.rep("""    const pinHash=await hashPin(pin);
    try{PT_WS&&PT_WS.send(JSON.stringify({type:'login',login,pinHash}))}catch(e){$('wsLogErr').textContent='Нет соединения с сервером'}""",
          """    const pinHash=await hashPin(pin);
    PT_LAST_LOGIN={login,pinHash};   /* R-07: для одноразового легаси-повтора при need-legacy */
    try{
      if(PT_CR_NONCE){const resp=await crResponse(PT_CR_NONCE,pinHash);PT_WS&&PT_WS.send(JSON.stringify({type:'login',login,cr:1,resp}))}
      else PT_WS&&PT_WS.send(JSON.stringify({type:'login',login,pinHash}));
    }catch(e){$('wsLogErr').textContent='Нет соединения с сервером'}""", 'login send cr')
    # 5) успешный вход: сброс одноразового состояния
    c.rep("      wsSetToken(m.token,m.login);",
          "      wsSetToken(m.token,m.login);PT_LAST_LOGIN=null;   /* R-07 */", 'auth success reset')
    # 6) экспорты для тестируемости
    c.rep("    icsEscapeText,jsSha256Hex,csvSafe,",
          "    icsEscapeText,jsSha256Hex,csvSafe,\n    /* 3.67: тестируемые helpers challenge-response (R-07) */\n    crStoredKey,crResponse,", 'exports 367')
    # 7) справка
    c.rep("""      <div class="lbl" style="margin-top:12px">Новое в версии 3.66 — контур исправлений аудита</div>""",
          """      <div class="lbl" style="margin-top:12px">Новое в версии 3.67 — защищённый вход (R-07)</div>
      <ul class="hint" style="margin:6px 0 18px;line-height:1.6">
        <li><b>Challenge-response вход</b>: сервер выдаёт одноразовый код (nonce), ответ привязан к нему — перехваченный ответ или хэш больше не дают повторного входа в ЛВС.</li>
        <li><b>PIN хранится солёным scrypt-хэшем (s3$)</b>: миграция старых учёток происходит при первом успешном входе; в users.json не остаётся бессольных хэшей.</li>
        <li><b>Совместимость</b>: со старым сервером вход выполняется по-прежнему; немигрированная учётка на новом сервере входит автоматически (однократный легаси-повтор).</li>
      </ul>
      <div class="lbl" style="margin-top:12px">Новое в версии 3.66 — контур исправлений аудита</div>""", 'help 367')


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
    src, dst = 'План-табель-WFM-3.66.html', 'План-табель-WFM-3.67.html'
    s = io.open(os.path.join(HERE, src), encoding='utf-8').read()
    c = Ctx(s); V367(c)
    io.open(os.path.join(HERE, dst), 'w', encoding='utf-8').write(c.s)
    print('OK %s -> %s (+%d)' % (src, dst, len(c.s) - len(s)))


if __name__ == '__main__':
    main()
