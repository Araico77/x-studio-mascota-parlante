# Guía de contribución · X Studio · Mascota parlante 3.0

¡Gracias por tu interés en mejorar **X Studio · Mascota parlante** para la comunidad docente de eXeLearning!

## Cómo contribuir

1. Haz un *fork* del repositorio y crea una rama descriptiva (`feat/nueva-plantilla`, `fix/subtitulos-vtt`, `i18n/galego`).
2. Mantén la arquitectura modular en ES Modules (`src/`) sin añadir dependencias innecesarias ni enviar datos del usuario a servidores externos.
3. Respeta la fidelidad visual de la mascota 3D original, los criterios de accesibilidad **WCAG 2.2 AA** y el funcionamiento offline del Service Worker (`sw.js`).
4. Si añades nuevos archivos estáticos esenciales, recuérdalo en `CORE_ASSETS` dentro de `sw.js`.
5. Prueba tus cambios con un servidor HTTP local (por ejemplo `python -m http.server 8080`) y abre una *Pull Request* explicando el cambio y cómo probarlo.

## Traducciones

Las cadenas de interfaz viven en `src/i18n/` (`es.js`, `ca.js`, `eu.js`, `en.js`). Cualquier corrección lingüística o nuevo idioma educativo (gallego, asturiano, francés, portugués…) es muy bienvenido.
