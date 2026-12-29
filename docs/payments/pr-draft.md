# feat(payments): support direct XLM payments and private invitations by X identity

**Borrador local pendiente de autorización para publicar.** Base `develop`. Rama `feature/p2p-payments-x-handle`.

## Alcance

- Identidad de cobro separada de swaps, consentimiento firmado y pares ID–wallet versionados.
- Pago directo A e invitación B con aceptación del receptor y firma posterior del remitente.
- Pagos nativos XLM de Testnet, control de idempotencia y conciliación por hash.
- UI ES/EN, demo local aislada y prueba de navegador. Piloto conectado apagado por defecto.
- [ADR y secuencias](architecture.md), [riesgos](security.md), [C](claimable.md) y [evidencia](verification.md).

## Revisión solicitada

Verificar límites del directorio, autorización en cada transición, alcance del consentimiento, bloqueo de envíos inciertos y aislamiento del operador. Reproducir `pnpm demo:payments` y las pruebas del documento de evidencia. Confirmar que la ruta normal sigue sin habilitar pagos.

## Validación y reversión

`pnpm check` pasó con 400 pruebas de TypeScript y 29 de Rust. Se completaron compilaciones locales, auditorías de dependencias y secretos y prueba en Chromium. Los proveedores externos fueron simulados. La rama no incluye cambios de contratos, migración de pagos a la nube, DMs ni escrow.

Para desactivar, detener la demo o mantener el piloto y la variante de web apagados. Si alguna vez se habilita el adaptador conectado, detener nuevas creaciones y conciliar primero los hashes pendientes. Conservar la base para recuperación. Una transferencia confirmada no se revierte al apagar el servicio.
