# AGENTS.md · sintemed-web

Web oficial estática de **SinteMed** (`index.html`, `privacy.html`, `soporte.html`, `i18n_10lang.js`, `faq_10lang.js`, `media/`, `CNAME`).

Políticas globales: `/Users/fernando/AGENTS.md`. Chat dueño: `7 · SINTEMED`.

## Estructura y verificación

- `index.html`, `privacy.html`, `soporte.html`: páginas principales y soporte.
- `i18n_10lang.js`, `faq_10lang.js`: textos y preguntas frecuentes en 10 idiomas.
- `tests/`: verificación multilingüe y responsive.

Ejecuta antes de cerrar cambios:

```bash
node tests/verify_web_10lang.cjs
node tests/verify_web_responsive_chromium.cjs
```

## Guardrails del repositorio

- **Consistencia veraz con la app:** afirma siempre que el almacenamiento es local y cifrado en el dispositivo, sin servidores externos, y que la extracción de conclusiones es 100% determinista (sin IA generativa sobre informes médicos).
- **Seguridad e higiene:** Zero-XSS (`0` `innerHTML` inseguro), `0` secretos, `0` PHI y no commitear duplicados de macOS/iCloud (`* 2.cjs`, `.DS_Store`).
- **Proveedores:** prohibida DeepL API de pago (`api.deepl.com`); usar traducción local por defecto.
