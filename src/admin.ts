// Owner panel: sign in, today's bookings, pending requests, settings.
import './style.css';
import { addDays, type PublicConfig } from '../shared/slots';
import { confirmMessage, niceDate, people, prettyPhone, rejectMessage, shortDate, smsLink, waLink, type MessageInput } from '../shared/format';
import { api, ApiError, errorText } from './api';
import { $, h, icon, safeHref, SVG } from './dom';

interface Booking {
  id: string;
  date: string;
  time: string;
  dur: number;
  party: number;
  name: string;
  phone: string;
  zone: string | null;
  service: string | null;
  chips: string[];
  extras: { id: string; qty: string }[];
  notes: string;
  ownerNote: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'cancelled' | 'noshow';
  source: 'web' | 'phone';
}

interface Settings {
  hours: string[][];
  closed: string[];
  partyMax: number;
  capacity: number;
  lead: number;
  ahead: number;
  autoConfirm: boolean;
}

interface Me {
  username: string;
  mustChange: boolean;
  today: string;
  business: PublicConfig;
  settings: Settings;
  calendar: boolean;
}

const STATUS_TEXT: Record<Booking['status'], string> = {
  pending: 'Por confirmar',
  confirmed: 'Confirmada',
  rejected: 'Rechazada',
  cancelled: 'Cancelada',
  noshow: 'No vino',
};

const app = $('#app')!;
const live = $('#live')!;
let me: Me;
let day = '';
let view: 'day' | 'pending' | 'settings' = 'day';
let refreshTimer = 0;

function say(text: string) {
  live.textContent = '';
  window.setTimeout(() => (live.textContent = text), 50);
}

function toast(text: string, kind: 'ok' | 'err' = 'ok') {
  const t = h('div', { class: `toast ${kind}`, role: kind === 'err' ? 'alert' : 'status' }, text);
  document.body.append(t);
  window.setTimeout(() => t.remove(), 4000);
}

async function guard<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'signed_out') return void showLogin('Tu sesión ha caducado. Entra otra vez.');
    if (e instanceof ApiError && e.code === 'must_change_password') return void showChangePassword(true);
    toast(errorText(e), 'err');
    return undefined;
  }
}

// ---------------------------------------------------------------- sign in

function showLogin(message = '') {
  window.clearInterval(refreshTimer);
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo') === '1';
  const err = h('p', { class: 'form-error', role: 'alert' }, message);
  const form = h(
    'form',
    { class: 'card login', novalidate: true },
    h('h1', {}, 'Panel de reservas'),
    demo ? h('p', { class: 'hint' }, 'Demo: los datos ya están puestos. Todo vuelve a como estaba cada noche.') : null,
    h('label', {}, 'Negocio', h('input', { name: 'business', autocomplete: 'organization', autocapitalize: 'none', spellcheck: 'false', required: true, value: demo ? 'demo' : params.get('negocio') ?? '' })),
    h('label', {}, 'Usuario', h('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, value: demo ? 'demo' : '' })),
    h('label', {}, 'Contraseña', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, value: demo ? 'demo-reservas' : '' })),
    err,
    h('button', { class: 'btn primary wide', type: 'submit' }, 'Entrar'),
  );
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    const btn = $('button[type=submit]', form) as HTMLButtonElement;
    btn.disabled = true;
    err.textContent = '';
    try {
      const r = await api<{ mustChange: boolean }>('/api/admin/login', { body: { business: f.get('business'), username: f.get('username'), password: f.get('password') } });
      if (r.mustChange) return showChangePassword(true);
      await start();
    } catch (e) {
      err.textContent = errorText(e);
      btn.disabled = false;
    }
  });
  app.replaceChildren(h('main', { class: 'center' }, form));
  ($('input[name=password]', form) as HTMLInputElement | null)?.focus();
}

function passwordForm(first: boolean) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    h('label', {}, 'Contraseña actual', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
    h('label', {}, 'Contraseña nueva', h('input', { name: 'next', type: 'password', autocomplete: 'new-password', minlength: 12, required: true }), h('small', {}, 'Mínimo 12 caracteres. Una frase corta funciona bien.')),
    err,
    h('button', { class: 'btn primary', type: 'submit' }, 'Guardar contraseña'),
  );
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    err.textContent = '';
    try {
      await api('/api/admin/password', { body: { current: f.get('current'), next: f.get('next') } });
      form.reset();
      toast('Contraseña cambiada. Las demás sesiones se han cerrado.');
      if (first) await start();
    } catch (e) {
      err.textContent = errorText(e);
    }
  });
  return form;
}

function usernameForm(current: string, done: (u: string) => void) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    h('label', {}, 'Usuario nuevo', h('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, minlength: 3, maxlength: 40, value: current }), h('small', {}, 'Minúsculas, números, punto o guion.')),
    h('label', {}, 'Contraseña actual', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
    err,
    h('button', { class: 'btn primary', type: 'submit' }, 'Guardar usuario'),
  );
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    err.textContent = '';
    try {
      const r = await api<{ username: string }>('/api/admin/username', { body: { current: f.get('current'), username: f.get('username') } });
      toast(`Usuario cambiado a «${r.username}». Las demás sesiones se han cerrado.`);
      done(r.username);
    } catch (e) {
      err.textContent = errorText(e);
    }
  });
  return form;
}

function showChangePassword(first: boolean) {
  app.replaceChildren(
    h('main', { class: 'center' }, h('div', { class: 'card login' }, h('h1', {}, 'Pon tu contraseña'), h('p', { class: 'hint' }, 'Es tu primera vez. Cambia la contraseña que te dimos por una tuya. El usuario lo puedes cambiar luego en Ajustes.'), passwordForm(first))),
  );
}

async function logout() {
  await api('/api/admin/logout', { body: {} }).catch(() => undefined);
  showLogin();
}

// ---------------------------------------------------------------- shell

async function start() {
  const r = await guard(api<Me>('/api/admin/me'));
  if (!r) return;
  if (r.mustChange) return showChangePassword(true);
  me = r;
  day ||= me.today;
  document.title = `Reservas · ${me.business.name}`;
  render();
  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && view !== 'settings' && !document.querySelector('dialog[open]')) void load(true);
  }, 60_000);
}

function render() {
  const tab = (id: typeof view, label: string, extra: Node | null = null) =>
    h('button', { class: 'tab', 'aria-current': view === id ? 'page' : null, onclick: () => ((view = id), render()) }, label, extra);
  const header = h(
    'header',
    { class: 'top' },
    h('div', { class: 'brand' }, h('strong', {}, me.business.name), me.business.demo ? h('span', { class: 'tag' }, 'Demo') : null),
    h('button', { class: 'btn ghost small', onclick: logout }, 'Salir'),
  );
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Secciones' }, tab('day', 'Día'), tab('pending', 'Por confirmar', h('span', { class: 'count', id: 'pending-count' })), tab('settings', 'Ajustes'));
  const main = h('main', { id: 'main', class: 'wrap' });
  app.replaceChildren(header, nav, main);
  void load();
}

async function load(quiet = false) {
  const main = $('#main');
  if (!main) return;
  if (view === 'settings') return renderSettings(main);
  if (view === 'pending') {
    const r = await guard(api<{ bookings: Booking[] }>('/api/admin/pending'));
    if (!r) return;
    setPending(r.bookings.length);
    return renderList(main, r.bookings, true, quiet);
  }
  const r = await guard(api<{ bookings: Booking[]; pendingAhead: number }>(`/api/admin/bookings?from=${day}&to=${day}`));
  if (!r) return;
  setPending(r.pendingAhead);
  renderList(main, r.bookings, false, quiet);
}

function setPending(n: number) {
  const c = $('#pending-count');
  if (c) {
    c.textContent = n ? String(n) : '';
    c.setAttribute('aria-label', n ? `${n} por confirmar` : '');
  }
}

// ---------------------------------------------------------------- booking list

function dayBar() {
  const go = (d: string) => {
    day = d;
    void load();
  };
  const input = h('input', { type: 'date', value: day, 'aria-label': 'Elegir día', onchange: (e: Event) => go((e.target as HTMLInputElement).value || me.today) });
  return h(
    'div',
    { class: 'daybar' },
    h('button', { class: 'btn icon', 'aria-label': 'Día anterior', onclick: () => go(addDays(day, -1)) }, icon(SVG.chevL)),
    h('div', { class: 'daytitle' }, h('h2', {}, day === me.today ? 'Hoy' : day === addDays(me.today, 1) ? 'Mañana' : shortDate(day)), h('span', {}, niceDate(day))),
    h('button', { class: 'btn icon', 'aria-label': 'Día siguiente', onclick: () => go(addDays(day, 1)) }, icon(SVG.chevR)),
    input,
    day !== me.today ? h('button', { class: 'btn ghost small', onclick: () => go(me.today) }, 'Hoy') : null,
  );
}

function renderList(main: HTMLElement, list: Booking[], pendingView: boolean, quiet: boolean) {
  const active = list.filter((b) => b.status === 'confirmed' || b.status === 'pending');
  const covers = active.reduce((n, b) => n + b.party, 0);
  const summary = pendingView
    ? h('p', { class: 'summary' }, list.length ? `${list.length} ${list.length === 1 ? 'reserva espera' : 'reservas esperan'} tu respuesta.` : 'Nada por confirmar. Todo al día.')
    : h(
        'p',
        { class: 'summary' },
        me.business.kind === 'mesa' ? `${active.length} reservas · ${people(covers)}` : `${active.length} citas`,
        active.some((b) => b.status === 'pending') ? ` · ${active.filter((b) => b.status === 'pending').length} por confirmar` : '',
      );
  const add = h('button', { class: 'btn primary', onclick: () => openAdd() }, icon(SVG.plus), 'Añadir reserva');
  const items = list.length
    ? h('ol', { class: 'bookings' }, list.map((b) => card(b, pendingView)))
    : h('p', { class: 'empty' }, pendingView ? '' : 'No hay reservas este día.');
  main.replaceChildren(...(pendingView ? [] : [dayBar()]), h('div', { class: 'row-between' }, summary, add), items);
  if (!quiet) say(summary.textContent ?? '');
}

function msgInput(b: Booking): MessageInput {
  return { business: me.business.name, businessPhone: me.business.phone, kind: me.business.kind, name: b.name, date: b.date, time: b.time, party: b.party, service: b.service };
}

function card(b: Booking, showDate: boolean): HTMLElement {
  const extras = b.extras.map((e) => `${me.business.extras.find((x) => x.id === e.id)?.n ?? e.id}: ${e.qty}`);
  const details = [b.zone, b.service, ...b.chips, ...extras].filter(Boolean) as string[];
  const act = (label: string, path: string, status: Booking['status'], primary = false) =>
    h('button', { class: `btn small${primary ? ' primary' : ''}`, onclick: () => setStatus(b, status) }, icon(path), label);
  const actions: (HTMLElement | null)[] = [];
  if (b.status === 'pending') actions.push(act('Confirmar', SVG.check, 'confirmed', true), act('Rechazar', SVG.x, 'rejected'));
  if (b.status === 'confirmed') actions.push(act('No vino', SVG.x, 'noshow'), act('Cancelar', SVG.x, 'cancelled'));
  if (b.status === 'noshow' || b.status === 'cancelled' || b.status === 'rejected') actions.push(act('Deshacer', SVG.undo, b.status === 'rejected' ? 'pending' : 'confirmed'));
  if (b.phone) {
    const text = b.status === 'rejected' ? rejectMessage(msgInput(b)) : confirmMessage(msgInput(b));
    if (b.status === 'confirmed' || b.status === 'rejected') {
      actions.push(
        h('a', { class: 'btn small', href: safeHref(waLink(b.phone, text)), target: '_blank', rel: 'noopener noreferrer' }, icon(SVG.msg), 'WhatsApp'),
        h('a', { class: 'btn small', href: safeHref(smsLink(b.phone, text)) }, icon(SVG.msg), 'SMS'),
      );
    }
    actions.push(h('a', { class: 'btn small ghost', href: safeHref(`tel:${b.phone}`), 'aria-label': `Llamar a ${b.name}` }, icon(SVG.phone), prettyPhone(b.phone)));
  }
  actions.push(h('button', { class: 'btn small ghost', onclick: () => openNote(b) }, icon(SVG.note), b.ownerNote ? 'Editar nota' : 'Nota'));
  return h(
    'li',
    { class: `booking s-${b.status}` },
    h(
      'div',
      { class: 'b-head' },
      h('span', { class: 'b-time' }, showDate ? `${shortDate(b.date)} · ${b.time}` : b.time),
      h('span', { class: 'b-name' }, b.name),
      h('span', { class: 'b-party' }, me.business.kind === 'mesa' ? people(b.party) : ''),
      h('span', { class: `badge ${b.status}` }, STATUS_TEXT[b.status]),
    ),
    details.length ? h('p', { class: 'b-details' }, details.join(' · ')) : null,
    b.notes ? h('p', { class: 'b-note' }, h('span', { class: 'label' }, 'Cliente: '), b.notes) : null,
    b.ownerNote ? h('p', { class: 'b-note own' }, h('span', { class: 'label' }, 'Nota interna: '), b.ownerNote) : null,
    b.source === 'phone' ? h('p', { class: 'b-src' }, 'Apuntada a mano') : h('p', { class: 'b-src' }, `Web · ref. ${b.id.slice(0, 6).toUpperCase()}`),
    h('div', { class: 'b-actions' }, actions),
  );
}

async function setStatus(b: Booking, status: Booking['status']) {
  const r = await guard(api<Booking>(`/api/admin/bookings/${b.id}`, { method: 'PATCH', body: { status } }));
  if (!r) return;
  say(`${r.name}: ${STATUS_TEXT[r.status]}`);
  if ((status === 'confirmed' || status === 'rejected') && r.phone) offerMessage(r);
  void load(true);
}

/** After confirming or rejecting, offer to tell the customer in one tap. */
function offerMessage(b: Booking) {
  const text = b.status === 'rejected' ? rejectMessage(msgInput(b)) : confirmMessage(msgInput(b));
  const dlg = h(
    'dialog',
    { class: 'sheet', 'aria-labelledby': 'msg-title' },
    h('h2', { id: 'msg-title' }, b.status === 'rejected' ? 'Avisar al cliente' : 'Reserva confirmada'),
    h('p', {}, `¿Le mandas el aviso a ${b.name}?`),
    h('blockquote', { class: 'preview' }, text),
    h(
      'div',
      { class: 'stack' },
      h('a', { class: 'btn primary wide', href: safeHref(waLink(b.phone, text)), target: '_blank', rel: 'noopener noreferrer', onclick: () => dlg.close() }, icon(SVG.msg), 'Enviar por WhatsApp'),
      h('a', { class: 'btn wide', href: safeHref(smsLink(b.phone, text)), onclick: () => dlg.close() }, icon(SVG.msg), 'Enviar SMS'),
      h('button', { class: 'btn ghost wide', onclick: () => dlg.close() }, 'Ahora no'),
    ),
  );
  showDialog(dlg);
}

function showDialog(dlg: HTMLDialogElement) {
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal();
}

function openNote(b: Booking) {
  const ta = h('textarea', { name: 'note', maxlength: 300, rows: 3 }, b.ownerNote);
  const form = h(
    'form',
    { method: 'dialog', class: 'stack' },
    h('h2', {}, `Nota interna · ${b.name}`),
    h('label', {}, 'Solo la ves tú (y sale en tu calendario).', ta),
    h(
      'div',
      { class: 'row-end' },
      h('button', { class: 'btn ghost', value: 'cancel', formnovalidate: true }, 'Cancelar'),
      h('button', { class: 'btn primary', value: 'save' }, 'Guardar'),
    ),
    h('hr', {}),
    h('button', { class: 'btn danger small', type: 'button', onclick: () => erase(b, dlg) }, icon(SVG.trash), 'Borrar reserva para siempre'),
  );
  const dlg = h('dialog', { class: 'sheet' }, form);
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue !== 'save') return;
    const r = await guard(api<Booking>(`/api/admin/bookings/${b.id}`, { method: 'PATCH', body: { ownerNote: ta.value } }));
    if (r) {
      toast('Nota guardada');
      void load(true);
    }
  });
  showDialog(dlg);
  ta.focus();
}

async function erase(b: Booking, dlg: HTMLDialogElement) {
  if (!window.confirm(`¿Borrar la reserva de ${b.name}? No se puede deshacer. Úsalo si el cliente pide que borres sus datos.`)) return;
  dlg.close();
  const r = await guard(api(`/api/admin/bookings/${b.id}`, { method: 'DELETE' }));
  if (r) {
    toast('Reserva borrada');
    void load(true);
  }
}

function openAdd() {
  const B = me.business;
  const err = h('p', { class: 'form-error', role: 'alert' });
  const sel = (name: string, opts: string[], label: string) =>
    h('label', {}, label, h('select', { name }, h('option', { value: '' }, '—'), opts.map((o) => h('option', { value: o }, o))));
  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    h('h2', {}, 'Añadir reserva'),
    h('p', { class: 'hint' }, 'Para las que te piden por teléfono o en la barra. Entra ya confirmada.'),
    h(
      'div',
      { class: 'grid2' },
      h('label', {}, 'Día', h('input', { name: 'date', type: 'date', value: view === 'day' ? day : me.today, required: true })),
      h('label', {}, 'Hora', h('input', { name: 'time', type: 'time', step: 300, required: true })),
    ),
    h(
      'div',
      { class: 'grid2' },
      h('label', {}, B.kind === 'mesa' ? 'Personas' : 'Personas', h('input', { name: 'party', type: 'number', inputmode: 'numeric', min: 1, max: 100, value: 2, required: true })),
      B.services.length ? sel('service', B.services.map((s) => s.n), 'Servicio') : B.zones.length ? sel('zone', B.zones, 'Zona') : h('span'),
    ),
    h('label', {}, 'Nombre', h('input', { name: 'name', autocomplete: 'off', maxlength: 60, required: true })),
    h('label', {}, 'Teléfono (opcional)', h('input', { name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'off' })),
    h('label', {}, 'Nota interna (opcional)', h('textarea', { name: 'notes', maxlength: 300, rows: 2 })),
    err,
    h('div', { class: 'row-end' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'), h('button', { class: 'btn primary', type: 'submit' }, 'Guardar')),
  );
  const dlg = h('dialog', { class: 'sheet' }, form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    const body: Record<string, unknown> = {
      date: f.get('date'),
      time: f.get('time'),
      party: Number(f.get('party')),
      name: f.get('name'),
      phone: f.get('phone') ?? '',
      zone: f.get('zone') || null,
      service: f.get('service') || null,
      notes: f.get('notes') ?? '',
    };
    try {
      const r = await api<Booking>('/api/admin/bookings', { body });
      dlg.close();
      toast(`Reserva de ${r.name} guardada`);
      if (view === 'day') day = r.date;
      void load(true);
    } catch (e) {
      const field = e instanceof ApiError ? String(e.data.field ?? '') : '';
      const names: Record<string, string> = { date: 'el día', time: 'la hora', party: 'las personas', name: 'el nombre', phone: 'el teléfono', service: 'el servicio' };
      err.textContent = names[field] ? `Revisa ${names[field]}.` : errorText(e);
    }
  });
  showDialog(dlg);
  ($('input[name=time]', form) as HTMLInputElement).focus();
}

// ---------------------------------------------------------------- settings

const WEEK = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

function renderSettings(main: HTMLElement) {
  const s = me.settings;
  const save = async (patch: Partial<Settings>, okText: string) => {
    const r = await guard(api<{ settings: Settings }>('/api/admin/settings', { method: 'PUT', body: patch }));
    if (r) {
      me.settings = r.settings;
      toast(okText);
      renderSettings(main);
    }
    return r;
  };

  // Closed days
  const closedInput = h('input', { type: 'date', min: me.today, 'aria-label': 'Día cerrado' });
  const closed = h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Días cerrados'),
    h('p', { class: 'hint' }, 'Vacaciones, festivos o un evento privado. Esos días nadie puede reservar online.'),
    s.closed.length
      ? h(
          'ul',
          { class: 'chips' },
          s.closed.map((d) =>
            h('li', {}, niceDate(d), h('button', { class: 'chip-x', 'aria-label': `Quitar ${niceDate(d)}`, onclick: () => save({ closed: s.closed.filter((x) => x !== d) }, 'Día quitado') }, icon(SVG.x))),
          ),
        )
      : h('p', { class: 'muted' }, 'Ninguno.'),
    h('div', { class: 'row' }, closedInput, h('button', { class: 'btn', onclick: () => closedInput.value && save({ closed: [...s.closed, closedInput.value] }, 'Día cerrado añadido') }, 'Añadir')),
  );

  // Hours
  const hourInputs = WEEK.map((w, i) =>
    h('label', { class: 'hours-row' }, h('span', {}, w), h('input', { value: (s.hours[i] ?? []).join(', '), placeholder: 'Cerrado', 'data-day': i, inputmode: 'text', 'aria-describedby': 'hours-help' })),
  );
  const hoursErr = h('p', { class: 'form-error', role: 'alert' });
  const hours = h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Horario para reservas'),
    h('p', { class: 'hint', id: 'hours-help' }, 'Formato 13:00-16:00. Varios turnos separados por coma. Vacío = cerrado.'),
    hourInputs,
    hoursErr,
    h(
      'button',
      {
        class: 'btn',
        onclick: async () => {
          const next = hourInputs.map((l) => ($('input', l) as HTMLInputElement).value.split(',').map((x) => x.replace(/\s/g, '')).filter(Boolean));
          hoursErr.textContent = '';
          const r = await save({ hours: next }, 'Horario guardado');
          if (!r) hoursErr.textContent = 'Revisa el formato: 13:00-16:00, 20:00-23:30';
        },
      },
      'Guardar horario',
    ),
  );

  // Capacity and rules
  const num = (name: keyof Settings, label: string, min: number, max: number, help: string) =>
    h('label', {}, label, h('input', { name, type: 'number', inputmode: 'numeric', min, max, value: String(s[name]) }), h('small', {}, help));
  const rules = h(
    'form',
    { class: 'card stack', novalidate: true },
    h('h2', {}, 'Reglas'),
    num('capacity', me.business.kind === 'mesa' ? 'Plazas a la vez' : 'Citas a la vez', 0, 1000, me.business.kind === 'mesa' ? 'Personas que caben a la vez reservando online. 0 = sin límite.' : 'Cuántas citas a la misma hora. 0 = sin límite.'),
    num('partyMax', 'Máximo de personas por reserva online', 1, 100, 'Grupos más grandes tienen que llamar.'),
    num('lead', 'Antelación mínima (minutos)', 0, 10080, 'Ej.: 60 = no se puede reservar para dentro de menos de una hora.'),
    num('ahead', 'Días que se puede reservar por adelantado', 1, 365, ''),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'autoConfirm', checked: s.autoConfirm }), 'Confirmar automáticamente las reservas online'),
    h('button', { class: 'btn', type: 'submit' }, 'Guardar reglas'),
  );
  rules.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = new FormData(rules);
    void save(
      { capacity: Number(f.get('capacity')), partyMax: Number(f.get('partyMax')), lead: Number(f.get('lead')), ahead: Number(f.get('ahead')), autoConfirm: f.get('autoConfirm') === 'on' },
      'Reglas guardadas',
    );
  });

  // Calendar
  const out = h('div', { class: 'stack' });
  const link = `${location.origin}/r/${me.business.slug}`;
  const greeting = `¡Hola! Gracias por escribir a ${me.business.name}. Para ${me.business.kind === 'mesa' ? 'reservar mesa' : 'pedir cita'} en un minuto, entra aquí: ${link}`;
  const copy = (text: string, done: string) => async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      toast('No se ha podido copiar. Mantén pulsado el texto para copiarlo.');
    }
  };
  const share = h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Enlace de reservas'),
    h('p', { class: 'hint' }, 'Tu página para reservar. Ponla en WhatsApp, Instagram y Google Maps.'),
    h('p', {}, h('a', { href: link, target: '_blank', rel: 'noopener', class: 'mono' }, link)),
    h('p', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: copy(link, 'Enlace copiado') }, 'Copiar enlace')),
    h('h3', {}, 'Mensaje de bienvenida de WhatsApp Business'),
    h('p', { class: 'quote' }, greeting),
    h('p', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: copy(greeting, 'Mensaje copiado') }, 'Copiar mensaje')),
    h(
      'ol',
      { class: 'steps' },
      h('li', {}, 'Abre WhatsApp Business (la app gratis, con el número del negocio).'),
      h('li', {}, 'Herramientas para la empresa → Mensaje de bienvenida → actívalo.'),
      h('li', {}, 'Borra el texto que trae, pega este mensaje y guarda.'),
    ),
    h('p', { class: 'hint small' }, 'Así, quien escriba por primera vez (o tras 14 días sin hablar) recibe el enlace solo. Tú confirmas aquí con un toque.'),
  );

  const calendar = h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Google Calendar'),
    h('p', { class: 'hint' }, 'Las reservas confirmadas salen solas en tu calendario. No hace falta dar acceso a tu cuenta de Google.'),
    h(
      'ol',
      { class: 'steps' },
      h('li', {}, 'Pulsa "Crear enlace" y copia el enlace.'),
      h('li', {}, 'En el ordenador, abre Google Calendar → "Otros calendarios" → "+" → "Desde URL".'),
      h('li', {}, 'Pega el enlace y pulsa "Añadir calendario". Google lo actualiza cada pocas horas.'),
    ),
    h('p', { class: 'hint' }, 'El enlace es secreto: quien lo tenga ve tus reservas. Si lo compartes sin querer, crea uno nuevo y el viejo deja de funcionar.'),
    out,
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        {
          class: 'btn',
          onclick: async () => {
            if (me.calendar && !window.confirm('El enlace anterior dejará de funcionar. ¿Seguir?')) return;
            const r = await guard(api<{ url: string }>('/api/admin/calendar', { body: { action: 'rotate' } }));
            if (!r) return;
            me.calendar = true;
            const field = h('input', { readonly: true, value: r.url, 'aria-label': 'Enlace del calendario', onfocus: (e: Event) => (e.target as HTMLInputElement).select() });
            out.replaceChildren(
              field,
              h('button', { class: 'btn primary', onclick: async () => {
                await navigator.clipboard?.writeText(r.url).then(() => toast('Enlace copiado'), () => field.select());
              } }, 'Copiar enlace'),
              h('p', { class: 'hint' }, 'Guárdalo ahora: por seguridad no se vuelve a mostrar.'),
            );
          },
        },
        me.calendar ? 'Crear enlace nuevo' : 'Crear enlace',
      ),
      me.calendar
        ? h('button', { class: 'btn ghost', onclick: async () => {
            if (!window.confirm('Tu calendario dejará de recibir reservas. ¿Seguir?')) return;
            if (await guard(api('/api/admin/calendar', { body: { action: 'off' } }))) {
              me.calendar = false;
              toast('Calendario desconectado');
              renderSettings(main);
            }
          } }, 'Desconectar')
        : null,
    ),
  );

  const pw = h('section', { class: 'card' }, h('h2', {}, 'Contraseña'), me.business.demo ? h('p', { class: 'muted' }, 'En la demo no se puede cambiar.') : passwordForm(false));
  const user = h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Usuario'),
    me.business.demo
      ? h('p', { class: 'muted' }, 'En la demo no se puede cambiar.')
      : usernameForm(me.username, (u) => {
          me.username = u;
          renderSettings(main);
        }),
  );
  main.replaceChildren(h('div', { class: 'settings' }, share, closed, hours, rules, calendar, user, pw));
}

// ---------------------------------------------------------------- boot

void (async () => {
  try {
    const r = await api<Me>('/api/admin/me');
    if (r.mustChange) return showChangePassword(true);
    await start();
  } catch (e) {
    showLogin(e instanceof ApiError && e.code !== 'signed_out' ? errorText(e) : '');
  }
})();
