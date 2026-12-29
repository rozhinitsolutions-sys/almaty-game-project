#!/usr/bin/env python3
"""Открывает страницу в WebKitGTK (движок Safari), ждёт готовности, печатает консоль и снимает кадр.

Нужны пакеты Ubuntu: gir1.2-webkit2-4.1 python3-gi python3-gi-cairo xvfb.
xvfb-run -a -s "-screen 0 1100x700x24" /usr/bin/python3.12 tools/webkit-check.py URL снимок.png секунд [сценарий.js]
Сценарий вызывается раз в полторы секунды и возвращает строку: «готово …» заканчивает проверку.
"""
import sys
import time

import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import GLib, Gtk, WebKit2 as W  # noqa: E402

url, out, limit = sys.argv[1], sys.argv[2], float(sys.argv[3])
script = open(sys.argv[4], encoding='utf-8').read() if len(sys.argv) > 4 else "document.body&&document.body.dataset.ready?'готово':'нет'"
start = time.time()


def say(*what):
    print(round(time.time() - start, 1), *what, flush=True)


HOOK = """(()=>{const say=(k,a)=>{try{webkit.messageHandlers.log.postMessage(k+' '+a.map(x=>x instanceof Error?x.message+' '+x.stack:typeof x==='object'?JSON.stringify(x):String(x)).join(' '))}catch{}};
for(const k of ['error','warn','info','log']){const own=console[k];console[k]=(...a)=>{say(k,a);own.apply(console,a)}}
addEventListener('error',e=>say('ОШИБКА',[e.message||'не загрузилось '+(e.target.src||e.target.href),(e.filename||'')+':'+(e.lineno||'')]),true);
addEventListener('unhandledrejection',e=>say('ОТКАЗ',[e.reason]))})()"""

manager = W.UserContentManager()
manager.register_script_message_handler('log')
manager.connect('script-message-received::log', lambda _m, r: say(r.get_js_value().to_string()[:900]))
manager.add_script(W.UserScript(HOOK, W.UserContentInjectedFrames.TOP_FRAME, W.UserScriptInjectionTime.START, None, None))
view = W.WebView(web_context=W.WebContext.new_ephemeral(), user_content_manager=manager)
settings = view.get_settings()
settings.set_enable_webgl(True)
settings.set_hardware_acceleration_policy(W.HardwareAccelerationPolicy.ALWAYS)
window = Gtk.Window()
window.set_default_size(1000, 625)
window.add(view)
window.show_all()


def shot():
    def done(v, result):
        try:
            v.get_snapshot_finish(result).write_to_png(out)
            say('снимок', out)
        except Exception as e:  # noqa: BLE001
            say('снимок не вышел:', e)
        Gtk.main_quit()
    view.get_snapshot(W.SnapshotRegion.VISIBLE, W.SnapshotOptions.NONE, None, done)


def check():
    def done(v, result):
        try:
            answer = v.evaluate_javascript_finish(result).to_string()
        except Exception as e:  # noqa: BLE001
            answer = 'ждём: ' + str(e)[:200]
        if answer.startswith('готово') or time.time() - start > limit:
            say(answer[:3000])
            shot()
        else:
            GLib.timeout_add(1500, check)
    view.evaluate_javascript(script, -1, None, None, None, done)
    return False


view.connect('web-process-terminated', lambda _v, why: (say('ПРОЦЕСС УПАЛ', why), Gtk.main_quit()))
view.load_uri(url)
GLib.timeout_add(2000, check)
Gtk.main()
