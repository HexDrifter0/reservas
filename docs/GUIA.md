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
