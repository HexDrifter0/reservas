// Spanish date wording and the messages an owner sends to customers.
import { weekday } from './slots';

const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "martes 22 de diciembre" */
export function niceDate(date: string): string {
  const [, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${DAYS[weekday(date)]} ${d} de ${MONTHS[m - 1]}`;
}

/** "mar 22" */
export function shortDate(date: string): string {
  const [, , d] = date.split('-').map(Number) as [number, number, number];
  return `${DAYS[weekday(date)]!.slice(0, 3)} ${d}`;
}

export const people = (n: number) => `${n} ${n === 1 ? 'persona' : 'personas'}`;

/** Local phone for display: "+34612345678" -> "612 34 56 78". */
export function prettyPhone(p: string): string {
  const m = /^\+34(\d{3})(\d{2})(\d{2})(\d{2})$/.exec(p);
  return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}` : p;
}

export interface MessageInput {
  business: string;
  businessPhone: string;
  kind: 'mesa' | 'cita';
  name: string;
  date: string;
  time: string;
  party: number;
  service: string | null;
}

const first = (n: string) => n.split(/\s+/)[0] ?? n;

export function confirmMessage(b: MessageInput): string {
  const what = b.kind === 'mesa' ? `tu reserva para ${people(b.party)}` : `tu cita${b.service ? ` (${b.service})` : ''}`;
  return `Hola ${first(b.name)}, te confirmamos ${what} en ${b.business} el ${niceDate(b.date)} a las ${b.time}. Si no podéis venir, avísanos al ${prettyPhone(b.businessPhone)}. ¡Gracias!`;
}

export function rejectMessage(b: MessageInput): string {
  const what = b.kind === 'mesa' ? 'no nos queda sitio' : 'no tenemos hueco';
  return `Hola ${first(b.name)}, lo sentimos: el ${niceDate(b.date)} a las ${b.time} ${what} en ${b.business}. Si te viene bien otra hora, llámanos al ${prettyPhone(b.businessPhone)}.`;
}

export function waLink(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

export function smsLink(phone: string, text: string): string {
  return `sms:${phone}?&body=${encodeURIComponent(text)}`;
}
