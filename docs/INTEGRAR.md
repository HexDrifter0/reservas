# Integrar el formulario en una web

## Lo mínimo

```html
<button data-reservar>Reservar mesa</button>
<script src="https://reservas-hex.pages.dev/w.js" data-business="SLUG" defer></script>
```

| Atributo del `<script>` | Para qué |
| --- | --- |
| `data-business` | Slug del negocio (obligatorio) |
| `data-trigger` | Selector CSS de los botones que abren el formulario. Por defecto `[data-reservar]` |
| `data-phone` | Teléfono al que llamar si la API no responde |

En un botón, `data-reservar="arroz"` deja preseleccionado el extra con ese id.

Desde código: `window.Reservas.open()` o `window.Reservas.open({ extra: 'arroz' })`. `window.Reservas.ready` es una promesa con la config pública (o `null` si el negocio no existe o la API no responde).

## Color

```css
:root { --rsv-accent: #8a3b12; }
```

Usa un color con buen contraste sobre blanco (el texto del botón es blanco).

## CSP de la web del cliente

Si la web manda `Content-Security-Policy`, añade el origen del sistema:

```
script-src ... https://reservas-hex.pages.dev;
connect-src ... https://reservas-hex.pages.dev;
```

Con Turnstile activado, también `https://challenges.cloudflare.com` en `script-src` y `frame-src`.

## Demos con reserva.js

Las demos de San Martín usan `reserva.js` (su propio formulario, sin servidor). Para que una demo mande las reservas al panel sin cambiar su diseño, basta con añadir `api` a su `window.BK`:

```js
window.BK = { "api": { "base": "https://reservas-hex.pages.dev", "business": "SLUG", "privacy": "https://reservas-hex.pages.dev/privacidad.html", "demo": true }, /* ...lo de siempre... */ };
```

Con eso, `reserva.js`:

- añade la casilla de consentimiento;
- envía la reserva a la API (mesa, cita o encargo con hora);
- enseña "Recibida" con el enlace "Ver o cancelar";
- si la hora se llenó, lo dice y deja elegir otra;
- si la API no responde o la reserva no encaja (grupos de 9 o más, "cualquier hora"), sigue con el WhatsApp o la llamada de siempre.

Lo que el panel no tiene como campo (grupos de chips, raciones, texto de la tarta, servicios extra) va en la nota. El negocio en la API tiene que tener los mismos horarios, zonas, chips, extras y servicios que el `BK` de la página (en las citas y encargos, los servicios son los `services` o `items` de la página, con la duración de `slotDur`).

Las demos sin `api` no cambian en nada.
