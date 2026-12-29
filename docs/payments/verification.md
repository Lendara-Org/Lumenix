# Evidencia reproducible · 28 de diciembre de 2026

## Base y alcance

Se comprobó el árbol limpio, se actualizaron las referencias remotas y se verificó el ancestro. `origin/main` estaba en `adb178ede93c54e7aa67f1e5ca9d5aebe1298471` con solo `.gitignore`, `LICENSE` y `README.md`. No tenía una versión ejecutable de Peep para validar. `develop` y `origin/develop` coincidían en `139089256f13ce93abdf1b5f6ab47073ceb51d86`, 89 commits por delante, con [CI satisfactoria](https://github.com/Lendara-Org/Peep/actions/runs/52378609275). Se creó `feature/p2p-payments-x-handle` desde esa base según AGENTS.md. Se preservó `experiment/p2p-payments-x-handle` en `cb06f505be8c8255d3fdabf191e2f682c5a1c4f3`.

```sh
git rev-parse origin/main develop experiment/p2p-payments-x-handle
git merge-base 1390892 HEAD
git log --oneline 1390892..HEAD
git diff --exit-code 1390892 HEAD -- contracts apps/api/src/orders apps/api/src/bot apps/web/src/app packages/stellar/src/gateway.ts pnpm-lock.yaml
git diff --check 1390892 HEAD
```

## Control independiente

Node 24.23.0, pnpm 9.15.0. Se ejecutó `pnpm check` antes de implementar y después de integrar. Ambas ejecuciones terminaron con código cero. Se mantuvieron los mínimos del 80% y la configuración de cobertura.

| Control    |               Base |             Fase 1 |
| ---------- | -----------------: | -----------------: |
| Vitest     | 292 en 20 archivos | 400 en 27 archivos |
| Rust       |                 29 |                 29 |
| Sentencias |            87,98 % |            89,00 % |
| Ramas      |            84,80 % |            86,02 % |
| Funciones  |            85,39 % |            86,78 % |
| Líneas     |            90,33 % |            91,65 % |

```sh
pnpm exec vitest run apps/api/src/payments apps/web/src/payments packages/stellar/src/payments.test.ts
pnpm check
pnpm audit --audit-level moderate
pnpm build:cloud
gitleaks git . --redact --no-banner
```

- **108 pruebas específicas aprobadas.** En la API y Stellar, 56 pruebas. En la web, 52. La revisión independiente incluyó la lectura de los cambios de cada responsable, ejecución focal, casos adicionales HTTP y prueba de la integración real del navegador contra servicios dobles.
- `apps/api/src/payments/routes.test.ts` reproduce A y B con Fastify, sesiones y firmas SDK. Tres entregas concurrentes de un mismo sobre devuelven 200, 409 y 409 en cualquier orden. Una única llamada de envío cambia el saldo. Una caída posterior al débito deja `unknown`, y una consulta por hash lo confirma sin reenvío. Se probaron también cambio de ID y baja durante la consulta.
- `store.test.ts` abre dos conexiones SQLite, fuerza contención, verifica rollback ante error de auditoría y reabre el archivo con un envío pendiente. Controla que las tablas de swaps sigan intactas. `oauth.test.ts` sustituye únicamente servicios externos y ejercita PKCE, callback, sesión, denegación, cuota y replay de pruebas.
- `packages/stellar/src/payments.test.ts` cubre montos grandes, cuerpos XDR alterados, red equivocada, reservas, otra firma, secuencia obsoleta y recibos insuficientes. `client.test.ts` comprueba el mismo límite desde el navegador con firmas locales y Varial simulado. `demoWallet.test.ts` y `PaymentPage.test.tsx` verifican el firmante local, decisiones de interfaz y recuperación.
- Prettier, ESLint, TypeScript, clippy, formato Rust y cargo deny pasaron. La auditoría de npm informó cero vulnerabilidades. Gitleaks 8.30.1 no halló secretos según las reglas del repositorio. Se comprobó que no hay nuevas dependencias ni cambios de lockfile. Playwright se utilizó como herramienta externa de QA.
- Compilaciones locales de web estándar, API de nube, web de piloto y demo correctas. El build estándar no produjo un chunk PaymentPage. Vite advirtió que hay chunks de más de 500 kB. No hubo despliegue ni validación de rendimiento en equipos físicos.

## Repetir la integración del navegador

En una terminal desde la raíz, compilar y arrancar el servidor 5191. Inicia una base de datos vacía en memoria. Reiniciarlo para cada ejecución.

```sh
node apps/web/build-payments.js
node apps/api/src/payments/demo.ts --check
```

En otra terminal, usar un entorno que ya tenga Playwright 1.62.1 y Chromium. Si está fuera del proyecto, asignar a `NODE_PATH` la carpeta `node_modules` de ese entorno antes de ejecutar el script. No requiere cambiar el manifiesto de Peep.

```sh
node scripts/check-payments.js
```

Resultado observado en Chromium sin interfaz gráfica, con conexiones externas del contexto bloqueadas. A y B completados, saldos persistentes después de recargar, flujo en español y recibo final en inglés. Se comprobó ausencia de desbordamiento horizontal en anchos de 320, 375, 390, 768, 1180 y 1366 píxeles. La revisión visual incluyó la confirmación de pago en escritorio y móvil. La demo persistente separada en 5190 devolvió 200 en `/payments`, salud Testnet y 401 al consultar pagos sin sesión.

## Límites de la aprobación

No se ejercitaron APIs reales de X, extensión real, RPC externo, liquidación de red, PostgreSQL para pagos ni contratos nuevos. No se midieron costos reales de red. Las pruebas de interfaz no sustituyen una revisión de accesibilidad integral. No se actualiza la evidencia de transacciones Testnet porque estos recibos son simulados. La aprobación técnica se restringe a la rama local.
