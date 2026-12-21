// Customer page: /b/#<id>.<token>. The token stays in the URL fragment, so it
// never reaches server logs or other sites through the Referer header.
import './style.css';
import { niceDate, people, prettyPhone } from '../shared/format';
import { api, errorText } from './api';
import { $, h, safeHref } from './dom';

interface View {
  id: string;
  business: { name: string; phone: string; whatsapp: string | null; address: string; kind: 'mesa' | 'cita' };
  date: string;
  time: string;
  party: number;
  name: string;
  zone: string | null;
  service: string | null;
  status: 'pending' | 'confirmed' | 'rejected' | 'cancelled' | 'noshow';
  canCancel: boolean;
}

const STATUS: Record<View['status'], string> = {
  pending: 'Pendiente: el negocio te la confirmará pronto.',
  confirmed: 'Confirmada. ¡Te esperamos!',
  rejected: 'No han podido aceptarla. Llama para buscar otra hora.',
  cancelled: 'Cancelada.',
  noshow: 'Pasada.',
};

const app = $('#app')!;
const [id = '', token = ''] = location.hash.slice(1).split('.');

function render(v: View, message = '') {
  const b = v.business;
  app.replaceChildren(
    h(
      'main',
      { class: 'page' },
      h('h1', {}, b.kind === 'mesa' ? 'Tu reserva' : 'Tu cita'),
      h('p', { class: 'muted' }, b.name),
      h(
        'section',
        { class: 'card' },
        h('p', { class: 'status-big', role: 'status' }, message || STATUS[v.status]),
        h(
          'dl',
          {},
          h('dt', {}, 'Día'),
          h('dd', {}, niceDate(v.date)),
          h('dt', {}, 'Hora'),
          h('dd', {}, v.time),
          b.kind === 'mesa' ? [h('dt', {}, 'Personas'), h('dd', {}, people(v.party))] : null,
          v.service ? [h('dt', {}, 'Servicio'), h('dd', {}, v.service)] : null,
          v.zone ? [h('dt', {}, 'Zona'), h('dd', {}, v.zone)] : null,
          h('dt', {}, 'A nombre de'),
          h('dd', {}, v.name),
          b.address ? [h('dt', {}, 'Dirección'), h('dd', {}, b.address)] : null,
        ),
        h(
          'div',
          { class: 'row' },
          h('a', { class: 'btn', href: safeHref(`tel:${b.phone}`) }, `Llamar · ${prettyPhone(b.phone)}`),
          v.canCancel ? h('button', { class: 'btn danger', onclick: () => cancel(v) }, 'Cancelar reserva') : null,
        ),
      ),
      h('p', { class: 'hint' }, 'Este enlace es solo tuyo. Tus datos se borran solos unos meses después de la fecha.'),
    ),
  );
}

async function cancel(v: View) {
  if (!window.confirm('¿Seguro que quieres cancelar?')) return;
  try {
    const r = await api<View>(`/api/b/${encodeURIComponent(id)}/cancel`, { body: { token } });
    render(r, 'Reserva cancelada. Gracias por avisar.');
  } catch (e) {
    render(v, errorText(e));
  }
}

function notFound() {
  app.replaceChildren(h('main', { class: 'page' }, h('h1', {}, 'Reserva no encontrada'), h('p', {}, 'El enlace no es correcto o la reserva ya se borró. Si tienes dudas, llama al negocio.')));
}

if (!id || !token) notFound();
else
  api<View>(`/api/b/${encodeURIComponent(id)}`, { body: { token } })
    .then((v) => render(v))
    .catch(notFound);
