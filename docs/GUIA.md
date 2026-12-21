# Guía: dar de alta un negocio

Para cuando un cliente firma. Unos 20 minutos.

## 1. Datos que necesitas del negocio

| Dato | Ejemplo |
| --- | --- |
| Nombre como aparece al cliente | Bar-Restaurante El Lindero |
| Tipo | `mesa` (restaurante, bar) o `cita` (peluquería, taller, estética) |
| Horario para reservas, por día (lunes primero) | `13:00-16:00, 20:30-23:30` |
| Aforo online | Personas a la vez (mesa) o citas a la vez (cita). 0 = sin límite |
| Máximo de personas por reserva online | 8 (más grandes, que llamen) |
| Duración | Mesa: 90 min. Cita: una por servicio |
| Antelación mínima | 60 min |
| Teléfono y WhatsApp del negocio | +34… |
| Dominio de su web | https://ellindero.es |
| Usuario del dueño | `lindero` |
| ¿Confirmar automático? | Normalmente no: que el dueño confirme |

## 2. Archivo del negocio

Copia `tenants/ejemplo-restaurante.json` (o `ejemplo-peluqueria.json`) a `tenants/<slug>.json` y rellénalo. El `slug` es corto, en minúsculas, con guiones: `el-lindero`.

`origins` son las webs que pueden mostrar el formulario: `https://ellindero.es` y `https://www.ellindero.es`. Para una demo en GitHub Pages: `https://hexdrifter0.github.io`.

`privacyUrl` apunta al aviso de privacidad del negocio (plantilla en `docs/AVISO-PRIVACIDAD.md`).

> Los archivos de negocios reales no se suben al repo público (están en `.gitignore`, solo los `ejemplo-*`).

## 3. Crear el negocio

```bash
npm run tenant -- tenants/el-lindero.json > /tmp/el-lindero.sql
```

Sale la **primera contraseña** del dueño. Apúntala para dársela en persona o por teléfono, nunca por escrito en un sitio público.

Abre Cloudflare → Workers & Pages → D1 → `reservas` → Console, pega el contenido de `/tmp/el-lindero.sql` y ejecuta.

## 4. Poner el botón en su web

```html
<button data-reservar>Reservar mesa</button>
<script src="https://reservas-hex.pages.dev/w.js" data-business="el-lindero" defer></script>
```

Si la web tiene una Content-Security-Policy, añade `https://reservas-hex.pages.dev` a `script-src` y `connect-src`.

## 5. Con el dueño (5 minutos, en persona)

1. Abre `https://reservas-hex.pages.dev/admin/?negocio=el-lindero` en su móvil y "Añadir a pantalla de inicio".
2. Entra con su usuario y la primera contraseña. Le pide una nueva: que la elija él.
3. Enséñale: confirmar, el aviso de WhatsApp, "No vino", días cerrados.
4. Ajustes → Google Calendar → Crear enlace → pegarlo en Google Calendar (desde ordenador: Otros calendarios → + → Desde URL).
5. Haz una reserva de prueba desde su web y bórrala.

## 6. Contrato

Firma el anexo de encargado del tratamiento junto al contrato. El negocio es el responsable de los datos; tú eres el encargado.

## Si el dueño olvida la contraseña

```bash
npm run tenant -- tenants/el-lindero.json --reset > /tmp/reset.sql
```

Sale una contraseña temporal. Ejecuta `/tmp/reset.sql` en la consola de D1: cierra todas sus sesiones y le obliga a elegir una nueva al entrar.

## Si un negocio se da de baja

```sql
DELETE FROM tenants WHERE slug = 'el-lindero';
```

Borra en cascada usuarios, sesiones y reservas. Avisa al negocio por escrito de que sus datos se han borrado (lo pide el anexo).

## Reservas por WhatsApp (gratis)

Sirve para cualquier negocio con WhatsApp Business: peluquería, estética, taller, restaurante.

1. **Enlace de reservas:** cada negocio tiene una página corta, `https://reservas-hex.pages.dev/r/<slug>`. Está en el panel, en Ajustes → Enlace de reservas, con botón de copiar.
2. **Mensaje de bienvenida:** en esa misma tarjeta hay un texto listo. En la app gratis de WhatsApp Business: Herramientas para la empresa → Mensaje de bienvenida → activar → pegar → guardar. Quien escriba por primera vez (o tras 14 días sin hablar) recibe el enlace solo.
3. **Después de reservar,** el cliente ve "Enviármelo por WhatsApp" (se manda los datos y el enlace de cancelar a sí mismo o a quien quiera) y, si el negocio tiene WhatsApp, "Escribir a <negocio>" con la referencia de la reserva. Esa referencia (6 letras) sale en cada reserva del panel.
4. **Confirmar:** el dueño confirma en el panel y el aviso sale desde su propio WhatsApp con un toque.

Todo sin API de Meta, sin coste y sin que el número cambie de app.

### Más adelante (no hecho): WhatsApp Cloud API

Para que el propio WhatsApp responda con huecos libres y confirme solo:

- Número en WhatsApp Cloud API (Meta for Developers, cuenta de empresa verificada). Ese número deja de poder usarse en la app normal.
- Un Worker con webhook (`/api/wa/<slug>`) que verifique la firma `X-Hub-Signature-256`, lea el mensaje, ofrezca horas con mensajes interactivos (lista/botones) y cree la reserva con la misma API.
- Avisos fuera de la ventana de 24 h solo con plantillas aprobadas; Meta cobra por conversación iniciada por el negocio (las de servicio que abre el cliente son gratis dentro de esas 24 h, según sus condiciones actuales; revisar antes de vender).
- Token y secreto del webhook como secretos de Cloudflare, nunca en el repo.
