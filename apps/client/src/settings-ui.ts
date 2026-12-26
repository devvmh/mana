import { $ } from './ui.ts';
import { onSettings, type Settings, setSettings, settings } from './settings.ts';

/** The Settings dialog: opens from the HUD button (or the , key), closes with Done or Esc. */
export function initSettingsUi(): void {
  const dlg = $('settings');
  const open = $('settings-open') as HTMLButtonElement;
  const check = (id: string, key: keyof Settings) => {
    const el = $<HTMLInputElement>(id);
    el.addEventListener('change', () => setSettings({ [key]: el.checked } as Partial<Settings>));
    return (s: Settings) => (el.checked = Boolean(s[key]));
  };
  const range = (id: string, key: 'master' | 'music' | 'sfx') => {
    const el = $<HTMLInputElement>(id);
    el.addEventListener('input', () => setSettings({ [key]: Number(el.value) / 100 }));
    return (s: Settings) => (el.value = String(Math.round(s[key] * 100)));
  };
  const fills = [
    check('set-muted', 'muted'),
    range('set-master', 'master'),
    range('set-music', 'music'),
    range('set-sfx', 'sfx'),
  ];
  const fill = (s: Settings) => fills.forEach((f) => f(s));
  fill(settings());
  onSettings(fill);

  const show = () => {
    dlg.hidden = false;
    $<HTMLInputElement>('set-muted').focus();
  };
  const hide = () => {
    dlg.hidden = true;
    opener.focus();
  };
  let opener: HTMLElement = open;
  for (const b of [open, document.getElementById('menu-settings')]) {
    b?.addEventListener('click', () => {
      opener = b;
      show();
    });
  }
  $('settings-close').addEventListener('click', hide);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) hide();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (!dlg.hidden && e.key === 'Escape') {
        e.stopImmediatePropagation();
        hide();
      } else if (dlg.hidden && e.key === ',' && !(e.target instanceof HTMLInputElement)) show();
    },
    { capture: true },
  );
}
