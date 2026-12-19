#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""WFM 3.67 · патч B (R-07, этап 8): детерминированное закрытие соединения при 413.

Найено смоуком security-server: readBody отклоняет тело >лимита на середине потока
(req.pause + reject), ответ 413 уходит по сокету с недочитанным телом. Node оставляет
такой сокет в keep-alive, undici переиспользует его для следующего запроса →
ECONNRESET (гонка, проявилась после scrypt-миграции входа изменившей тайминги).
Фикс: во всех трёх точках 413 выставляем Connection: close — сервер и клиент
гарантированно закрывают соединение после ответа, пул его не переиспользует.
Применять после patch-server-367.py. Идемпотентность: повторный запуск → ошибка якоря.
"""
import io, sys

P = 'server/sync-server.mjs'
s = io.open(P, encoding='utf-8').read()

def rep(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        print(f'ANCHOR-FAIL [{label}]: count={n}'); sys.exit(1)
    s = s.replace(old, new)
    print(f'ok [{label}]')

rep("let body='';try{body=await readBody(req,max)}catch(e){return sendJ(",
    "let body='';try{body=await readBody(req,max)}catch(e){res.setHeader('Connection','close');return sendJ(",
    'rest-413-connection-close')

rep("let b='';try{b=await readBody(req,BODY_MAX)}catch(e){return send(413,adminLoginPage(",
    "let b='';try{b=await readBody(req,BODY_MAX)}catch(e){res.setHeader('Connection','close');return send(413,adminLoginPage(",
    'admin-login-413-connection-close')

rep("let b='';try{b=await readBody(req,BODY_MAX)}catch(e){return send(413,JSON.stringify(",
    "let b='';try{b=await readBody(req,BODY_MAX)}catch(e){res.setHeader('Connection','close');return send(413,JSON.stringify(",
    'admin-api-413-connection-close')

io.open(P, 'w', encoding='utf-8').write(s)
print('PATCH-B-OK')
