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

## Junto a reserva.js (demos actuales)

Las demos de San Martín usan `reserva.js`, que arma un mensaje de WhatsApp o una llamada sin servidor. Para pasar un negocio al sistema con panel sin tocar su diseño:

1. Carga `w.js` en la página con `data-trigger=".nada"` (para que no capture clics él solo):
   ```html
   <script src="https://reservas-hex.pages.dev/w.js" data-business="SLUG" data-trigger=".nada" defer></script>
   ```
2. En `reserva.js`, al abrir el formulario, delega si el sistema está disponible:
   ```js
   if (window.Reservas && C.api !== false) { window.Reservas.ready.then(function (c) { c ? window.Reservas.open({ extra: extraId }) : openOld(); }); return; }
   ```
   Si la API cae, sigue funcionando el formulario de siempre.

Las demos que no tengan `w.js` no cambian en nada.
