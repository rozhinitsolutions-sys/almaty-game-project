import { CONFIG } from '../config';
import type { Chat } from '../sim/chat';

const C = CONFIG.online.chat, $ = (id: string): HTMLElement => document.getElementById(id)!;

/** Лента сообщений и строка ввода. Лента живёт на улице и переезжает в список фраз, когда он открыт. */
export class ChatBox {
  readonly form = document.createElement('form');
  private readonly field = document.createElement('input');
  private readonly feed = $('feed');
  private readonly chat: Chat;
  private shown = -1;
  private opened = false;

  constructor(chat: Chat, panel: HTMLElement, send: (text: string) => string, say: (text: string, ms: number) => void, close: () => void) {
    this.chat = chat;
    const b = document.createElement('button'), { field, form } = this;
    form.className = 'write'; field.type = 'text'; field.maxLength = C.long; field.placeholder = 'Сообщение всем'; field.autocomplete = 'off'; field.enterKeyHint = 'send'; field.setAttribute('aria-label', 'Сообщение всем в городе');
    b.type = 'submit'; b.textContent = 'Отправить'; form.append(field, b); panel.prepend(form);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!field.value.trim()) { close(); return; }
      const why = send(field.value);
      if (why) { say(why, 2500); return; }
      field.value = ''; close();
    });
  }
  /** Сразу печатать. */
  focus(): void { this.field.focus(); }
  /** Каждый кадр, дёшево: трогает страницу, только когда что-то изменилось. now — секунды. */
  frame(now: number, open: boolean, panel: HTMLElement): void {
    const { chat, feed } = this;
    if (open !== this.opened) { this.opened = open; if (open) panel.prepend(feed); else { document.body.append(feed); this.field.blur(); } this.shown = -1; }
    if (this.shown !== chat.version) {
      this.shown = chat.version;
      feed.replaceChildren(...chat.lines.map((m) => { const li = document.createElement('li'), who = document.createElement('b'); who.textContent = m.name; li.append(who, ` ${m.text}`); return li; }));
    }
    const first = Math.max(0, chat.lines.length - (open ? C.keep : C.brief));
    for (let i = 0; i < chat.lines.length; i++) { const li = feed.children[i] as HTMLElement, hide = i < first || (!open && now - chat.lines[i]!.at > C.fade); if (li.hidden !== hide) li.hidden = hide; }
  }
}
