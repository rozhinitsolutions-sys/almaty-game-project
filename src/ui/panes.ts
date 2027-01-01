/** Разделы меню паузы: слева список, справа содержание выбранного. Последний раздел запоминается до закрытия вкладки. */
export class Panes {
  private readonly tabs: HTMLButtonElement[];
  private readonly panes: HTMLElement[];
  constructor(menu: HTMLElement) {
    this.tabs = [...menu.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    this.panes = [...menu.querySelectorAll<HTMLElement>('.pane')];
    for (const p of this.panes) { p.id = `pane-${p.dataset.pane!}`; p.setAttribute('aria-label', this.tabs.find((t) => t.dataset.pane === p.dataset.pane)!.textContent!); }
    for (const t of this.tabs) {
      t.setAttribute('aria-controls', `pane-${t.dataset.pane!}`);
      t.addEventListener('click', () => this.show(t.dataset.pane!));
      t.addEventListener('keydown', (e) => {
        const by = e.code === 'ArrowDown' || e.code === 'ArrowRight' ? 1 : e.code === 'ArrowUp' || e.code === 'ArrowLeft' ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        const seen = this.tabs.filter((x) => !x.hidden), next = seen[(seen.indexOf(t) + by + seen.length) % seen.length]!;
        this.show(next.dataset.pane!); next.focus();
      });
    }
    this.show('story');
  }
  /** При открытии: на площадке без города заездов нет. */
  open(): void {
    const bare = document.querySelector<HTMLElement>('#menu .tasks')!.hidden;
    for (const t of this.tabs) if (t.dataset.pane === 'race' || t.dataset.pane === 'story') t.hidden = bare;
    if (bare && this.panes.some((p) => p.dataset.pane === 'story' && p.classList.contains('on'))) this.show('trip');
    for (const p of this.panes) p.scrollTop = 0;
  }
  show(pane: string): void {
    for (const t of this.tabs) { const on = t.dataset.pane === pane; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; }
    for (const p of this.panes) { p.classList.toggle('on', p.dataset.pane === pane); p.scrollTop = 0; }
  }
}
