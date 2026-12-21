// Embeddable booking form for a business's website.
//
//   <script src="https://RESERVAS/w.js" data-business="bar-pepe" defer></script>
//   <button data-reservar>Reservar mesa</button>
//
// Builds its own dialog inside a shadow root so the site's CSS can't break it
// (and it can't break the site). window.Reservas.open() opens it from code.
import { addDays, localNow, weekday, type PublicConfig } from '../shared/slots';
import { niceDate, people, prettyPhone, shortDate } from '../shared/format';
import { h, icon, SVG } from './dom';
import CSS from './widget.css?inline';

declare global {
  interface Window {
    Reservas?: { open: (opts?: { extra?: string }) => void; ready: Promise<PublicConfig | null> };
    turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void };
  }
}

(function () {
  const script = document.currentScript as HTMLScriptElement | null;
  if (!script || window.Reservas) return;
  const slug = script.dataset.business ?? '';
  const base = new URL(script.src).origin;
  const triggerSel = script.dataset.trigger ?? '[data-reservar]';

  let cfg: PublicConfig | null = null;
  const ready: Promise<PublicConfig | null> = fetch(`${base}/api/t/${encodeURIComponent(slug)}`)
    .then((r) => (r.ok ? (r.json() as Promise<PublicConfig>) : null))
    .then((c) => (cfg = c))
    .catch(() => null);

  const host = document.createElement('div');
  host.setAttribute('data-reservas-host', '');
  const root = host.attachShadow({ mode: 'open' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch {
    root.append(h('style', {}, CSS));
  }
  let dialog: HTMLDialogElement | null = null;
  let tsId: string | undefined;

  interface State {
    party: number;
    date: string;
    time: string;
    zone: string | null;
    service: string | null;
    chips: string[];
    extras: Record<string, string>;
    step: 1 | 2 | 3;
    slots: string[] | null;
    sending: boolean;
    error: string;
    result: { id: string; token: string; status: string } | null;
  }
  let st: State;

  const err = (code: string) =>
    ({
      slot_unavailable: 'Esa hora ya no está libre. Elige otra.',
      full: 'Justo se ha llenado esa hora. Elige otra.',
      rate_limited: 'Has hecho muchas reservas seguidas. Prueba más tarde o llama.',
      too_many_active: 'Ya tienes varias reservas pendientes con este teléfono. Llama si necesitas otra.',
      busy: 'Ahora mismo no podemos recibir más reservas online. Llama, por favor.',
      captcha: 'No hemos podido comprobar que no eres un robot. Prueba otra vez.',
      consent: 'Marca la casilla de privacidad para seguir.',
      invalid: 'Revisa los datos.',
      bad_origin: 'Esta web no puede hacer reservas. Llama, por favor.',
    })[code] ?? 'No se ha podido enviar. Prueba otra vez o llama.';

  function open(opts: { extra?: string } = {}) {
    void ready.then((c) => {
      if (!c) {
        // The API is down or the business doesn't exist: fall back to calling.
        if (script?.dataset.phone) window.location.href = 'tel:' + script.dataset.phone;
        return;
      }
      const today = localNow(c.tz).date;
      st = { party: Math.min(2, c.partyMax), date: today, time: '', zone: null, service: c.services[0]?.n ?? null, chips: [], extras: {}, step: 1, slots: null, sending: false, error: '', result: null };
      const ex = opts.extra ? c.extras.find((e) => e.id === opts.extra) : undefined;
      if (ex) st.extras[ex.id] = ex.qty[0] ?? '';
      if (!host.isConnected) document.body.append(host);
      dialog?.remove();
      dialog = h('dialog', { 'aria-labelledby': 'rsv-title', class: 'rsv' }) as HTMLDialogElement;
      dialog.addEventListener('close', () => dialog?.remove());
      dialog.addEventListener('cancel', () => dialog?.close());
      dialog.addEventListener('click', (e) => e.target === dialog && dialog?.close());
      root.append(dialog);
      dialog.showModal();
      void firstOpenDay(c).then((d) => {
        st.date = d;
        void loadSlots();
      });
      render();
    });
  }

  async function slotsFor(date: string): Promise<string[]> {
    const q = new URLSearchParams({ date, party: String(st.party) });
    if (st.service) q.set('service', st.service);
    const r = await fetch(`${base}/api/t/${encodeURIComponent(slug)}/slots?${q}`);
    if (!r.ok) return [];
    return ((await r.json()) as { slots: string[] }).slots;
  }

  async function firstOpenDay(c: PublicConfig): Promise<string> {
    const today = localNow(c.tz).date;
    for (let i = 0; i <= Math.min(c.ahead, 13); i++) {
      const d = addDays(today, i);
      // Skip days we already know are closed, without asking the server.
      if (c.closed.includes(d) || !c.hours[weekday(d)]?.length) continue;
      if ((await slotsFor(d)).length) return d;
    }
    return today;
  }

  async function loadSlots() {
    st.slots = null;
    st.time = '';
    render();
    const want = `${st.date}|${st.party}|${st.service}`;
    const s = await slotsFor(st.date);
    if (want === `${st.date}|${st.party}|${st.service}`) {
      st.slots = s;
      render();
    }
  }

  function chips<T extends string | number>(label: string, items: T[], selected: (v: T) => boolean, pick: (v: T) => void, show: (v: T) => string = String) {
    const id = 'g' + Math.random().toString(36).slice(2, 8);
    return h(
      'div',
      { class: 'field' },
      h('span', { class: 'lbl', id }, label),
      h(
        'div',
        { class: 'chips', role: 'group', 'aria-labelledby': id },
        items.map((v) => h('button', { type: 'button', 'aria-pressed': selected(v) ? 'true' : 'false', onclick: () => pick(v) }, show(v))),
      ),
    );
  }

  function header(c: PublicConfig, title: string) {
    return h(
      'div',
      { class: 'head' },
      h('div', {}, h('h2', { id: 'rsv-title' }, title), h('p', { class: 'sub' }, c.name)),
      h('button', { class: 'x', type: 'button', 'aria-label': 'Cerrar', onclick: () => dialog?.close() }, icon(SVG.x)),
    );
  }

  function render() {
    if (!dialog || !cfg) return;
    const c = cfg;
    const focusKey = (root.activeElement as HTMLElement | null)?.dataset?.k;
    if (st.step === 3 && st.result) return renderDone(c);
    const title = c.kind === 'mesa' ? 'Reservar mesa' : 'Pedir cita';
    if (st.step === 1) {
      const parties = Array.from({ length: Math.min(c.partyMax, 12) }, (_, i) => i + 1);
      const today = localNow(c.tz).date;
      const days = Array.from({ length: Math.min(c.ahead + 1, 14) }, (_, i) => addDays(today, i));
      const dayName = (d: string) => (d === today ? 'Hoy' : d === addDays(today, 1) ? 'Mañana' : shortDate(d));
      const times =
        st.slots === null
          ? h('p', { class: 'muted', role: 'status' }, 'Buscando horas libres…')
          : st.slots.length
            ? chips('Hora', st.slots, (v) => v === st.time, (v) => ((st.time = v), render()))
            : h('p', { class: 'muted', role: 'status' }, 'Ese día no queda hueco online. Prueba otro día o llama al ', h('a', { href: `tel:${c.phone}` }, prettyPhone(c.phone)), '.');
      dialog.replaceChildren(
        header(c, title),
        h(
          'div',
          { class: 'body' },
          c.services.length ? chips('Servicio', c.services.map((s) => s.n), (v) => v === st.service, (v) => ((st.service = v), void loadSlots())) : null,
          c.kind === 'mesa' ? chips('¿Cuántos sois?', parties, (v) => v === st.party, (v) => ((st.party = v), void loadSlots())) : null,
          c.kind === 'mesa' ? h('p', { class: 'muted small' }, `¿Más de ${c.partyMax}? Llama al `, h('a', { href: `tel:${c.phone}` }, prettyPhone(c.phone)), '.') : null,
          chips('Día', days, (v) => v === st.date, (v) => ((st.date = v), void loadSlots()), dayName),
          times,
          c.zones.length ? chips('Zona', c.zones, (v) => v === st.zone, (v) => ((st.zone = st.zone === v ? null : v), render())) : null,
        ),
        h(
          'div',
          { class: 'foot' },
          h('button', { class: 'go', type: 'button', disabled: !st.time, 'data-k': 'next', onclick: () => ((st.step = 2), render()) }, st.time ? `Seguir · ${dayName(st.date)} ${st.time}` : 'Elige una hora'),
        ),
      );
    } else {
      const form = h(
        'form',
        { class: 'body', novalidate: true, id: 'rsv-form' },
        h('p', { class: 'summary' }, `${niceDate(st.date)} · ${st.time}${c.kind === 'mesa' ? ` · ${people(st.party)}` : ''}${st.service ? ` · ${st.service}` : ''}${st.zone ? ` · ${st.zone}` : ''}`, ' ', h('button', { type: 'button', class: 'link', onclick: () => ((st.step = 1), render()) }, 'Cambiar')),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Nombre'), h('input', { name: 'name', autocomplete: 'name', required: true, maxlength: 60, minlength: 2, 'data-k': 'name' })),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Teléfono'), h('input', { name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'tel', required: true, maxlength: 20 }), h('small', { class: 'muted' }, 'Para confirmarte la reserva.')),
        c.chips.length ? chips('¿Algo que debamos saber?', c.chips, (v) => st.chips.includes(v), (v) => ((st.chips = st.chips.includes(v) ? st.chips.filter((x) => x !== v) : [...st.chips, v]), syncChips())) : null,
        c.extras.map((e) =>
          chips(e.n, ['No', ...e.qty], (v) => (st.extras[e.id] ?? 'No') === v, (v) => (v === 'No' ? delete st.extras[e.id] : (st.extras[e.id] = v), syncChips())),
        ),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Comentario (opcional)'), h('textarea', { name: 'notes', rows: 2, maxlength: 300 })),
        // Honeypot: hidden from people and screen readers.
        h('div', { class: 'hp', 'aria-hidden': 'true' }, h('label', {}, 'Web', h('input', { name: 'website', tabindex: -1, autocomplete: 'off' }))),
        h(
          'label',
          { class: 'consent' },
          h('input', { type: 'checkbox', name: 'consent', required: true }),
          h('span', {}, `Acepto que ${c.name} use estos datos (también alergias o necesidades, si las indico) solo para gestionar esta reserva. Se borran solos a los pocos meses. `, h('a', { href: new URL(c.privacyUrl, base).href, target: '_blank', rel: 'noopener' }, 'Privacidad')),
        ),
        c.turnstileSiteKey ? h('slot', { name: 'ts' }) : null,
        h('p', { class: 'error', role: 'alert' }, st.error),
      );
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        void submit(form, c);
      });
      dialog.replaceChildren(
        header(c, title),
        form,
        h('div', { class: 'foot' }, h('button', { class: 'go', type: 'submit', form: 'rsv-form', disabled: st.sending }, st.sending ? 'Enviando…' : c.kind === 'mesa' ? 'Enviar reserva' : 'Pedir cita')),
      );
      if (c.turnstileSiteKey) mountTurnstile(c.turnstileSiteKey);
    }
    const again = focusKey ? (root.querySelector(`[data-k="${focusKey}"]`) as HTMLElement | null) : null;
    (again ?? (root.querySelector('.body button[aria-pressed], .body input') as HTMLElement | null))?.focus({ preventScroll: true });
  }

  /** Updates toggle chips on the details step without wiping typed text. */
  function syncChips() {
    const c = cfg!;
    root.querySelectorAll<HTMLButtonElement>('.chips button').forEach((b) => {
      const group = b.closest('.field')?.querySelector('.lbl')?.textContent ?? '';
      const v = b.textContent ?? '';
      const extra = c.extras.find((e) => e.n === group);
      const on = extra ? (st.extras[extra.id] ?? 'No') === v : st.chips.includes(v);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function mountTurnstile(siteKey: string) {
    let box = host.querySelector<HTMLElement>('[slot=ts]');
    if (!box) {
      box = h('div', { slot: 'ts' });
      host.append(box);
    }
    const draw = () => {
      if (!window.turnstile || !box) return;
      box.replaceChildren();
      tsId = window.turnstile.render(box, { sitekey: siteKey, language: 'es', appearance: 'interaction-only' });
    };
    if (window.turnstile) return draw();
    if (!document.querySelector('script[data-rsv-ts]')) {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.dataset.rsvTs = '';
      s.onload = draw;
      document.head.append(s);
    }
  }

  async function submit(form: HTMLFormElement, c: PublicConfig) {
    const f = new FormData(form);
    const name = String(f.get('name') ?? '').trim();
    const phone = String(f.get('phone') ?? '').trim();
    const show = (m: string, field?: string) => {
      st.error = m;
      (form.querySelector('.error') as HTMLElement).textContent = m;
      if (field) (form.querySelector(`[name=${field}]`) as HTMLElement | null)?.focus();
    };
    if (name.length < 2) return show('Escribe tu nombre.', 'name');
    if (!/^[+\d][\d\s().-]{7,19}$/.test(phone)) return show('Escribe un teléfono válido.', 'phone');
    if (f.get('consent') !== 'on') return show(err('consent'), 'consent');
    const turnstile = c.turnstileSiteKey ? (host.querySelector('[name="cf-turnstile-response"]') as HTMLInputElement | null)?.value : undefined;
    st.sending = true;
    (dialog?.querySelector('.go') as HTMLButtonElement | null)?.setAttribute('disabled', '');
    try {
      const r = await fetch(`${base}/api/t/${encodeURIComponent(slug)}/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: st.date,
          time: st.time,
          party: c.kind === 'mesa' ? st.party : 1,
          name,
          phone,
          zone: st.zone,
          service: st.service,
          chips: st.chips,
          extras: Object.entries(st.extras).map(([id, qty]) => ({ id, qty })),
          notes: String(f.get('notes') ?? ''),
          consent: true,
          website: String(f.get('website') ?? ''),
          turnstile,
        }),
      });
      const data = (await r.json().catch(() => ({}))) as { error?: string; field?: string; id: string; token: string; status: string };
      st.sending = false;
      if (!r.ok) {
        if (window.turnstile) window.turnstile.reset(tsId);
        if (data.error === 'slot_unavailable' || data.error === 'full') {
          st.step = 1;
          st.error = '';
          await loadSlots();
          const note = root.querySelector('.body');
          note?.prepend(h('p', { class: 'error', role: 'alert' }, err(data.error)));
          return;
        }
        const fieldText: Record<string, string> = { phone: 'Revisa el teléfono.', name: 'Revisa el nombre.', notes: 'El comentario es demasiado largo.' };
        show(data.field && fieldText[data.field] ? fieldText[data.field]! : err(data.error ?? ''), data.field);
        (dialog?.querySelector('.go') as HTMLButtonElement | null)?.removeAttribute('disabled');
        return;
      }
      st.result = { id: data.id, token: data.token, status: data.status };
      st.step = 3;
      render();
    } catch {
      st.sending = false;
      show('Sin conexión. Prueba otra vez o llama.');
      (dialog?.querySelector('.go') as HTMLButtonElement | null)?.removeAttribute('disabled');
    }
  }

  function when(c: PublicConfig): string {
    return `${niceDate(st.date)} a las ${st.time}${c.kind === 'mesa' ? `, ${people(st.party)}` : st.service ? `, ${st.service}` : ''}`;
  }
  /** Text the customer sends to their own chat (or anyone) to keep the booking at hand. */
  function selfText(c: PublicConfig, link: string): string {
    return `${c.kind === 'mesa' ? 'Mi reserva' : 'Mi cita'} en ${c.name}: ${when(c)}.${c.address ? `\n${c.address}` : ''}\nVer o cancelar: ${link}`;
  }
  function bizText(c: PublicConfig, id: string): string {
    return `Hola, acabo de ${c.kind === 'mesa' ? 'reservar' : 'pedir cita'} desde la web: ${when(c)} (ref. ${id.slice(0, 6).toUpperCase()}).`;
  }

  function renderDone(c: PublicConfig) {
    const r = st.result!;
    const confirmed = r.status === 'confirmed';
    const link = `${base}/b/#${r.id}.${r.token}`;
    dialog!.replaceChildren(
      header(c, confirmed ? '¡Reserva confirmada!' : '¡Solicitud enviada!'),
      h(
        'div',
        { class: 'body done', role: 'status' },
        h('p', { class: 'big' }, `${niceDate(st.date)} a las ${st.time}${c.kind === 'mesa' ? `, ${people(st.party)}` : ''}`),
        confirmed
          ? h('p', {}, 'Te esperamos. Si no puedes venir, cancélala desde el enlace de abajo.')
          : h('p', {}, `${c.name} la revisa y te confirma por WhatsApp o llamada. Hasta entonces no está confirmada.`),
        h('p', {}, h('a', { href: link, target: '_blank', rel: 'noopener' }, 'Ver o cancelar mi reserva')),
        h('p', { class: 'muted small' }, 'Guarda ese enlace: es solo tuyo.'),
        h('p', {}, h('a', { class: 'wa', href: `https://wa.me/?text=${encodeURIComponent(selfText(c, link))}`, target: '_blank', rel: 'noopener' }, 'Enviármelo por WhatsApp')),
        c.whatsapp
          ? h('p', {}, h('a', { class: 'wa alt', href: `https://wa.me/${c.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(bizText(c, r.id))}`, target: '_blank', rel: 'noopener' }, `Escribir a ${c.name}`))
          : null,
      ),
      h('div', { class: 'foot' }, h('button', { class: 'go', type: 'button', onclick: () => dialog?.close() }, 'Listo')),
    );
    (dialog!.querySelector('.go') as HTMLElement).focus();
  }

  document.addEventListener('click', (e) => {
    const t = (e.target as Element | null)?.closest?.(triggerSel) as HTMLElement | null;
    if (!t) return;
    e.preventDefault();
    open({ extra: t.dataset.reservar || undefined });
  });

  window.Reservas = { open, ready };
})();
