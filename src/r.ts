// Short booking page for a business: /r/<slug>. The link the owner shares on
// WhatsApp, Instagram or Google. Loads the same widget the websites use.
import './style.css';
import type { PublicConfig } from '../shared/slots';
import { prettyPhone } from '../shared/format';
import { $, h } from './dom';

const app = $('#app')!;
const slug = (location.pathname.split('/')[2] ?? '').toLowerCase();

function fail(text: string) {
  app.replaceChildren(h('main', { class: 'page center' }, h('div', { class: 'card' }, h('h1', {}, 'No encontrado'), h('p', { class: 'muted' }, text))));
}

if (!/^[a-z0-9-]{2,40}$/.test(slug)) {
  fail('Este enlace de reservas no existe. Revisa que esté bien copiado.');
} else {
  const script = document.createElement('script');
  script.src = '/w.js';
  script.dataset.business = slug;
  script.addEventListener('load', async () => {
    const c: PublicConfig | null = await window.Reservas!.ready;
    if (!c) return fail('Este enlace de reservas no existe o no está disponible ahora mismo.');
    document.title = `${c.kind === 'mesa' ? 'Reservar mesa' : 'Pedir cita'} · ${c.name}`;
    const label = c.kind === 'mesa' ? 'Reservar mesa' : 'Pedir cita';
    app.replaceChildren(
      h(
        'main',
        { class: 'page center' },
        h(
          'div',
          { class: 'card login' },
          h('h1', {}, c.name),
          c.address ? h('p', { class: 'muted' }, c.address) : null,
          h('p', {}, h('button', { class: 'btn primary', type: 'button', 'data-reservar': '' }, label)),
          c.phone ? h('p', { class: 'hint' }, '¿Prefieres llamar? ', h('a', { href: `tel:${c.phone}` }, prettyPhone(c.phone))) : null,
          h('p', { class: 'hint small' }, h('a', { href: c.privacyUrl, target: '_blank', rel: 'noopener' }, 'Privacidad')),
        ),
      ),
    );
    window.Reservas!.open();
  });
  script.addEventListener('error', () => fail('No se ha podido cargar. Prueba otra vez en un momento.'));
  document.body.append(script);
}
