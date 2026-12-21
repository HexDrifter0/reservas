// The public demo business. Its bookings and settings go back to this state
// once a day (Madrid time), so anyone can try the panel without breaking it.
import { addDays } from '../shared/slots';
import type { TenantConfig } from './config';

export const DEMO_SLUG = 'demo';
export const DEMO_USER = 'demo';
export const DEMO_PASSWORD = 'demo-reservas';

export const DEMO_CONFIG: TenantConfig = {
  kind: 'mesa',
  tz: 'Europe/Madrid',
  hours: [['13:00-16:00', '20:00-23:30'], ['13:00-16:00', '20:00-23:30'], ['13:00-16:00', '20:00-23:30'], ['13:00-16:00', '20:00-23:30'], ['13:00-16:00', '20:00-00:30'], ['13:00-16:30', '20:00-00:30'], ['13:00-17:00']],
  step: 30,
  dur: 90,
  lead: 60,
  ahead: 60,
  partyMax: 10,
  capacity: 40,
  autoConfirm: false,
  zones: ['Terraza', 'Comedor', 'Me da igual'],
  chips: ['Trona para bebé', 'Carrito', 'Silla de ruedas', 'Celiaco', 'Vegetariano', 'Cumpleaños'],
  extras: [{ id: 'arroz', n: 'Encargar paella', qty: ['2', '3', '4', '5', '6'] }],
  services: [],
  closed: [],
  phone: '+34910000000',
  whatsapp: '+34600000000',
  address: 'Calle Ejemplo, 1, 28330 San Martín de la Vega',
  privacyUrl: '/privacidad.html',
  retentionDays: 90,
  turnstile: false,
};

interface Seed {
  day: number;
  time: string;
  party: number;
  name: string;
  phone: string;
  zone: string | null;
  chips: string[];
  notes: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'noshow' | 'rejected';
  source: 'web' | 'phone';
  ownerNote?: string;
  extras?: { id: string; qty: string }[];
}

// Made-up names and 600 000 0xx numbers (not real lines).
const SEEDS: Seed[] = [
  { day: 0, time: '13:30', party: 4, name: 'Lucía Romero', phone: '+34600000011', zone: 'Terraza', chips: ['Trona para bebé'], notes: '', status: 'confirmed', source: 'web' },
  { day: 0, time: '14:00', party: 2, name: 'Javier Ortega', phone: '+34600000012', zone: 'Comedor', chips: [], notes: 'Mesa tranquila si puede ser', status: 'pending', source: 'web' },
  { day: 0, time: '14:30', party: 6, name: 'Familia Herrera', phone: '+34600000013', zone: 'Me da igual', chips: ['Cumpleaños'], notes: 'Traemos tarta', status: 'confirmed', source: 'phone', ownerNote: 'Velas en cocina', extras: [{ id: 'arroz', qty: '6' }] },
  { day: 0, time: '21:00', party: 3, name: 'Marta Gil', phone: '+34600000014', zone: 'Terraza', chips: ['Celiaco'], notes: '', status: 'pending', source: 'web' },
  { day: 0, time: '21:30', party: 2, name: 'Sergio Pardo', phone: '+34600000015', zone: null, chips: [], notes: '', status: 'cancelled', source: 'web' },
  { day: 1, time: '13:30', party: 5, name: 'Andrea Molina', phone: '+34600000016', zone: 'Comedor', chips: ['Carrito'], notes: '', status: 'pending', source: 'web' },
  { day: 1, time: '20:30', party: 2, name: 'Pablo Rey', phone: '+34600000017', zone: 'Terraza', chips: [], notes: 'Aniversario', status: 'confirmed', source: 'web' },
  { day: 1, time: '21:00', party: 8, name: 'Peña Los Martes', phone: '+34600000018', zone: 'Comedor', chips: [], notes: 'Menú cerrado hablado por teléfono', status: 'confirmed', source: 'phone' },
  { day: 2, time: '14:00', party: 4, name: 'Clara Vidal', phone: '+34600000019', zone: 'Me da igual', chips: ['Vegetariano'], notes: '', status: 'pending', source: 'web' },
  { day: -1, time: '14:00', party: 2, name: 'Raúl Santos', phone: '+34600000020', zone: 'Terraza', chips: [], notes: '', status: 'noshow', source: 'web' },
  { day: -1, time: '21:00', party: 4, name: 'Elena Castro', phone: '+34600000021', zone: 'Comedor', chips: [], notes: '', status: 'confirmed', source: 'web' },
];

export interface DemoBooking {
  date: string;
  time: string;
  dur: number;
  party: number;
  name: string;
  phone: string;
  zone: string | null;
  chips: string;
  extras: string;
  notes: string;
  ownerNote: string;
  status: string;
  source: string;
}

/** Demo bookings around `today` (the demo is open every day, so today always has some). */
export function demoBookings(today: string): DemoBooking[] {
  return SEEDS.map((s) => {
    return {
      date: addDays(today, s.day),
      time: s.time,
      dur: DEMO_CONFIG.dur,
      party: s.party,
      name: s.name,
      phone: s.phone,
      zone: s.zone,
      chips: JSON.stringify(s.chips),
      extras: JSON.stringify(s.extras ?? []),
      notes: s.notes,
      ownerNote: s.ownerNote ?? '',
      status: s.status,
      source: s.source,
    };
  });
}

/** Sites allowed to embed the demo widget (the demo pages on GitHub Pages). Restored on every daily reset. */
export const DEMO_ORIGINS = ['https://hexdrifter0.github.io'];
