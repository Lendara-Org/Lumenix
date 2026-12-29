# Peep · Pagos por identidad de X

**Dictamen de fase 1 · 28 de diciembre de 2026.** Aprobados A y B para evaluación local con servicios simulados. Pendientes la autorización y verificación de una prueba conectada. Sin despliegue, publicación, custodia ni cambios de contratos. C sigue siendo el objetivo de producto.

- [ADR, secuencias y estados](architecture.md)
- [Informe de seguridad y límites del piloto](security.md)
- [Investigación independiente de C](claimable.md)
- [Evidencia reproducible](verification.md)
- [Texto para un PR en borrador](pr-draft.md)

## Demo integrada

Con Node 24 y las dependencias del repositorio instaladas, ejecutá `pnpm demo:payments` desde la raíz y abrí [Peep local](http://127.0.0.1:5190/payments) en Chromium. Si ya está en ejecución, abrí directamente el enlace. Usá un solo perfil de navegador para los tres personajes. El botón ES o EN cambia el idioma.

1. **A · Destinataria registrada.** Elegí Sol. La demo crea la identidad local de Luna y la vincula con su propia firma. Revisá el pago de 2 XLM a `@luna_demo`, el ID 101, la dirección completa y el total máximo. Firmá el pago simulado. El saldo de Sol pasa de 20 a 17,999 XLM. Luna recibe 2.
2. **B · Primera invitación.** Con Sol, elegí Nuevo pago y `@nico_demo`. Revisá 2 XLM. Podés copiar la referencia para compartirla en privado. No hay reserva ni envío automático. Cambiá a Nico, marcá el consentimiento, vinculá X y la billetera y aceptá. El saldo de Nico sigue en cero.
3. **Confirmación.** Volvé a Sol. Compará el ID 202, la dirección y el total. Firmá para que Nico reciba 2 XLM y Sol conserve 15,998. Recargá y elegí un perfil para consultar la actividad. Los importes de la demo incluyen 0,001 XLM de comisión simulada por operación.
4. **Volver a probar B.** Desvinculá a Nico antes de generar una nueva invitación. La misma billetera puede volver a vincularse. Los pagos terminados conservan su historial.

El perfil controla claves de demostración Ed25519 no exportables en IndexedDB. El servidor guarda datos ficticios en `data/payments-demo-5190.db`. Si borrás los datos del navegador perdés esas claves. Para una sesión descartable usá el servidor de QA en memoria descrito en [verificación](verification.md). El simulador fija los roles en la primera conexión y permite alternarlos, por lo que no ofrece aislamiento entre personas que usan el mismo perfil.

## Qué funciona

| Recorrido        | Cuándo se determina el destino                                           | Qué autoriza los fondos                              | Si nadie continúa                              |
| ---------------- | ------------------------------------------------------------------------ | ---------------------------------------------------- | ---------------------------------------------- |
| A                | Vínculo activo para cobros, al crear la solicitud                        | Firma del remitente sobre una transferencia concreta | Sin firma no hay pago                          |
| B                | Tras acreditar ID y wallet y aceptar la invitación                       | Nueva intervención del remitente después del alta    | La solicitud vence sin inmovilizar saldo       |
| C, investigación | Al depositar si ya se conoce la clave, o mediante una política posterior | Dependerá del modelo de confianza elegido            | Debe existir devolución exigible tras el plazo |

El alias es la entrada. La referencia persistida es el ID de X. Ser usuario de swaps por sí solo no habilita cobros. El alta de pagos exige consentimiento específico. La prueba usa el frontend React de Peep, Fastify, autenticación por desafío firmado, SQLite y el SDK Stellar. Se simulan el proveedor de identidad, la billetera de extensión y la liquidación. Se generan y verifican firmas y sobres Stellar XDR localmente.

## Siguiente decisión

Primero revisar el PR y validar las condiciones de X. Después, con autorización independiente, probar el adaptador en Testnet con dos billeteras dedicadas, costos acotados y una ventana de observación de recibos. Mantener el piloto local hasta resolver retención, recuperación de identidad, monitoreo, autorización de uso y persistencia para entornos alojados. No habilitar C con fondos hasta validar sus invariantes y su autoridad de pago.
