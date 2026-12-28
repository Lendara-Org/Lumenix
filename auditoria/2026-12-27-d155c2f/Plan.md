# Plan de remediación y arranque · Peep

## Ejecución autorizada · 28 de diciembre de 2026

| Paso | Cambios locales                                                                                                     | Estado                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 0    | `c5b1513`, `d445b31`, permisos locales. Arranque inerte, red y operador verificados, esquema y copia SQLite.        | Comprobado en local.                                                       |
| 1    | `7a0bad5`, `d445b31`. Permiso ligado a la generación, firma atómica y separación de cuentas y respuestas.           | Comprobado con dobles y SQLite.                                            |
| 2–3  | `ff455cb`, `52c97d2`, `7a34b69`, `82741b6`, `04cbe8f`. Límites enteros, identidad y salida, recibos y recuperación. | Comprobado según [matriz](Matriz.md). Restauración tras archivo pendiente. |
| 4    | `0b0fb8e`, `d445b31`. Identidad del bot, cuotas, cursor, cifrado y privacidad.                                      | Comprobado sin proveedor.                                                  |
| 5    | `1193eec`, `e68fa4a` y `7a34b69`. Dependencias, CI y accesibilidad.                                                 | Verificación local. Sin lanzamiento externo.                               |

**Arranque actual.** Usar `pnpm dev` y abrir `http://127.0.0.1:5173/app`. Conservar desactivados worker, bot y vinculación. Antes de actualizar una instalación anterior, parar los procesos y hacer backup coherente de SQLite. La migración rechaza las órdenes antiguas sin firmar que no tienen autorización verificable. Las firmadas conservan el hash. Volver a vincular después de cambiar las reglas. El comando de demo sí mueve saldo Testnet.

**Pendientes externos.** La extensión requiere consentimiento del titular. Para un ciclo nuevo se necesita una bóveda de prueba controlada o autorización para crearla. Para probar restauración se necesita una instancia archivada. Mantener X apagado hasta contar con aprobación de gasto, tope del proveedor e identidad verificada. La rama local no habilita por sí sola ninguno de esos pasos.

## Plan original aprobado · registro histórico

**Estado actual.** Pendiente de aprobación. No se aplicaron correcciones, se inició el bot ni se desplegaron contratos. El primer cambio propuesto es aislar el arranque y cerrar la continuidad de permisos. No hace falta reescribir el vault para resolver los fallos observados fuera de la cadena.

## Qué falta para usarlo

| Objetivo                                        | Decisión y condición de entrada                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ver la web y practicar                          | Viable. Instalar las dependencias fijadas en el checkout o usar una exportación limpia. En el checkout auditado no había `node_modules`. Para solo frontend usar `pnpm --filter @peep/web dev`. El modo práctica usa precio de ejemplo.                 |
| Consultar bóveda con wallet                     | Viable con extensión Varial en Testnet y sin solicitudes de firma. Verificar primero ID y dueño. Si existe un contrato histórico y la pantalla dice crear, detener el alta y recuperar por ID.                                                          |
| Levantar API local con garantías de inactividad | Completar paso 0. El worker arranca si encuentra credenciales de operador aunque la lectura de X esté apagada. Una base con órdenes pendientes puede producir actividad. El botón de vinculación también puede llamar al proveedor por separado.        |
| Operar manualmente en Testnet                   | Completar 0 a 3 y la parte aplicable de 5. Probar primero revocación y recuperación con wallet de prueba, solo después de autorizar esa etapa. No se necesita X para la demo. Una mención simulada en la CLI sí puede producir un swap real de Testnet. |
| Activar X o dar acceso a terceros               | Bloqueado hasta cerrar 0 a 5, revisión independiente y autorización expresa del equipo para uso y costo de X. Ninguna prueba de este informe habilita esa activación.                                                                                   |

## Orden de trabajo propuesto

### 0 · Aislar procesos y proteger el entorno — R09, R10, R11

- **Operación.** Restringir el archivo de entorno al titular, comprobar ACL, fijar explícitamente el apagado y separar configuración y base de demo de las del operador. Git ya lo excluye. Faltan cuatro nombres de la plantilla, `PUBLIC_APP_URL`, `X_BOT_LIVE`, `X_DAILY_MENTIONS` y `X_POLL_SECONDS`. Sus defaults pasaron el esquema. No se requiere completar valores reales de X para arrancar sin proveedor.
- **API.** Separar arranque HTTP, admisión de órdenes y ejecución. Verificar identidad de la red, exclusión de proceso y base antes de habilitar trabajo. Rechazar esquemas futuros y usar copia consistente de SQLite para probar recuperación.
- **Aceptación.** Con una cola sintética preexistente, el modo de consulta no firma, envía, vincula ni consulta X. Segundo proceso y red discordante se detienen antes de efectos. Una base futura conserva su marcador. La copia restaurada conserva hashes y estados.

### 1 · Cerrar permisos de extremo a extremo — R01, R07

- **API y datos.** Persistir autor numérico, versión del vínculo, bóveda y generación observada de la política. Invalidar órdenes sin firma al retirar o sustituir la autorización. Validar otra vez de forma atómica al reservar el envío. Si la política cambió entre el post y su primera lectura, requerir intención nueva cuando no pueda acreditarse la vigencia anterior. Una lectura tardía sola no resuelve ese intervalo.
- Invalidar flujos OAuth pendientes al desvincular y volver a verificar la sesión al finalizar el callback. Añadir cierre de sesión y prueba reciente para cambios. Definir alcance para multifirma y cuentas con clave maestra deshabilitada. Limitar creación de desafíos y solicitudes OAuth.
- **Aceptación.** Los casos de O03 y A02 pasan con cero envíos o vínculos residuales, incluso con dos conexiones, cuentas cambiadas en el mismo segundo y callback en curso. Un post nuevo válido produce una ejecución. Para una transacción ya enviada, reconciliar por hash. No prometer cancelación retroactiva.

### 2 · Hacer visible y recuperable la custodia — R02, R04, R12, R14

- **Paquete Stellar y web.** Compartir una validación de instancia para lectura y firma. Comprobar dirección, dueño, Wasm aprobado, pool, contratos e índices. Ofrecer entrada de ID histórico verificado con controles de salida independientes del asistente y de la disponibilidad de X. Permitir elegir explícitamente la bóveda vinculada tras prueba de titularidad.
- Mostrar operador completo frente a una identidad de confianza, cambios de tasa, presupuesto repuesto y fecha exacta. Evitar que editar un límite cambie otros sin confirmación. Separar vínculo desconocido de cuenta sin vínculo. Mostrar montos exactos y tokens desconocidos por ID.
- **Aceptación.** Las dos instancias documentadas se reconocen para su titular. Instancias incompatibles y otro dueño no admiten una acción normal. Un error RPC no ofrece crear otra bóveda. Sin trustline AQUA se mantiene acceso al retiro de XLM y a revocar. Ensayar archivo y restauración con estado preservado.

### 3 · Evitar dobles decisiones financieras — R03, R08, R09

- **Wallet y worker.** Calcular y guardar el hash local antes de transmitir. Conservar operación pendiente por wallet, red e intención. Al volver, reconciliar antes de ofrecer repetir. Separar rechazo, expiración, desconocido y fallo posterior al éxito. Validar retorno y sobre frente a lo solicitado, y cotejar el evento esperado para swaps. Aplicar presupuesto de comisiones antes de firmar.
- **Precio.** Definir el máximo de deslizamiento como límite estricto y redondear hacia arriba en unidades base. Conservar el mayor entre ambos mínimos. Si el producto i128 no cabe, anticipar rechazo legible. Mostrar antigüedad de la cotización, impacto por tamaño y efecto del mínimo bajo compromiso del operador.
- **Aceptación.** El corpus P1 produce cero incumplimientos. Pérdida de conexión tras envío, recarga, hash discordante, salida ausente, RPC sin historial o fee excesiva no producen segunda firma automática ni confirmación falsa. Un solo pago confirmado completa la intención.

### 4 · Contener publicación, privacidad y gasto de X — R05, R06, R10

- **Bot.** Verificar ID estable y handle antes de leer o responder, al renovar sesión y al recuperar cola. Mantener lista obligatoria y comprobar la elegibilidad actual al admitir. Separar el cursor de lectura de la identidad original de la orden. Registrar consumo al recibir páginas, limitar por separado lecturas, respuestas y consultas de identidad. Ante incertidumbre de cuota, detener nuevas solicitudes.
- Acordar qué datos financieros pueden aparecer en respuestas públicas. Proteger tokens recuperables, definir rotación interrumpida y evitar dos procesos. Establecer límite del proveedor antes de autorizar gasto.
- **Aceptación sin X real.** Cuenta incorrecta, identidad sin verificar o lista vacía producen cero lecturas de menciones y cero publicaciones. Una edición mueve el cursor sin crear otra orden. Reinicio, paginación fallida, cuota agotada y respuestas inciertas no duplican efectos.

### 5 · Verificar candidata y habilitar por etapas — R13, R15, R16

- **Dependencias y UI.** Resolver el aviso de semver y comprobar lockfiles. Corregir el selector bilingüe. Repetir solo las regresiones afectadas, incluidos montos exactos, errores, foco, navegación con teclado y prueba con extensión real en un entorno de prueba autorizado.
- **Cierre.** Sobre la misma candidata contrastar hashes de builds, CI y filas afectadas de la [matriz](Matriz.md). Revisión separada de QA, seguridad y evaluación. Un alto abierto o evidencia esencial ausente bloquea el objetivo afectado. Para actividad real futura, agregar transacciones y limitaciones a los documentos del proyecto sin sobrescribir los registros previos.
- **Reversión.** Detener nuevas admisiones, conservar base y WAL, conciliar los envíos pendientes y permitir que el titular revoque en cadena. La rotación del operador por sí sola no invalida la clave anterior en las bóvedas. Volver a una versión de aplicación solo con esquema compatible. Si cambiara el vault, las instancias existentes necesitarían salida y consentimiento individual.

**Punto de parada.** Aprobar primero los pasos 0 y 1 como cambios separados sobre ramas nacidas de `develop`. Esta propuesta no autoriza cambios de configuración, ejecución con credenciales reales ni operaciones externas.
