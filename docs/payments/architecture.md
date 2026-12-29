# ADR 002 · Pagos con una firma por transferencia

**Aceptado para fase 1 local.** La base de trabajo es `develop` en `139089256f13ce93abdf1b5f6ab47073ceb51d86`. El experimento quedó en `cb06f505be8c8255d3fdabf191e2f682c5a1c4f3`. Se conservaron de fase 0 los recorridos, la separación entre aviso y autorización, el caso de cambio de titular y los criterios de rechazo. Se descartaron estado volátil, simulación de firma y contabilidad de garantía para A/B. No se incorporó la rama experimental.

## Decisiones

1. **Transferencia clásica de XLM nativo.** Una operación Payment entre cuentas G individuales activas en Testnet. Evita nuevos permisos del operador o retiros del vault. Se excluyen tokens por ticker, cuentas multiplexadas, multisig y cuentas inexistentes. Los swaps y sus políticas conservan su propio ciclo.
2. **Identidad para cobros.** Reutilizar `AuthStore`, OAuth PKCE de `XIdentity`, Varial y los desafíos firmados existentes. El registro de cobros tiene propósito, nonce y tablas propios. Usar el vínculo del vault automáticamente expondría la dirección con otra finalidad. Los pagos requieren un directorio acotado con pares alias/ID y autorización de billeteras durante el piloto. Un nombre nuevo o reasignado bloquea el flujo hasta revisión.
3. **Invitación privada.** La referencia aleatoria de 128 bits sirve para comparar la solicitud con la bandeja autenticada. La copia manual omite monto, destinatario, URL y claves. Ningún enlace o mensaje autoriza acciones. B paga con el mismo motor que A después de aceptar.
4. **Persistencia y despacho.** SQLite local comparte la autenticación de Peep. Tablas `payments_*`, transacciones cortas `BEGIN IMMEDIATE`, comprobación de estado y hash, restricciones de unicidad y auditoría transaccional. Sin red dentro de las transacciones SQLite. El simulador usa tablas `demo_*` en una base aparte. PostgreSQL, Vercel y workers quedan fuera de esta implementación.
5. **Firma verificable.** Se reutilizan `parseAmount`, `formatAmount` y el constructor de transacciones de Peep. El monto viaja en stroops como cadena, se procesa en bigint y se limita al entero positivo de 64 bits con signo. Se verifica la transacción completa antes y después de firmar y en el servidor. Ninguna clave del operador interviene.

## A · Pago directo

```mermaid
sequenceDiagram
  actor S as Remitente
  participant W as Web y billetera
  participant P as Fastify y SQLite
  participant X as Directorio X
  participant L as Stellar
  S->>W: Elegir alias e importe
  W->>P: Sesión firmada y create con UUID
  P->>X: Resolver alias permitido
  X-->>P: ID fijado
  P-->>W: ready con G, versión e importe
  W-->>S: Revisar identidad, dirección, monto y comisión
  S->>W: Autorizar pago
  W->>P: prepare
  P->>X: Revalidar ID
  P->>L: Consultar cuentas, saldo y secuencia
  P-->>W: XDR y hash persistidos
  W->>W: Verificar, firmar y volver a verificar
  W->>P: submit con sobre firmado
  P->>X: Revalidar ID
  P->>P: Verificar firma, vínculo y transición exclusiva
  P->>L: Validar red y secuencia, enviar una vez
  P->>L: Consultar por hash
  P-->>W: Confirmado, fallido o pendiente de conciliación
```

## B · Alta y aceptación

```mermaid
sequenceDiagram
  actor S as Remitente
  participant P as Peep
  participant X as Identidad X
  actor R as Destinatario
  S->>P: create con alias, importe y UUID
  P->>X: Resolver y fijar ID
  P-->>S: invited sin destino ni débito
  S-->>R: Referencia por canal privado opcional
  R->>P: Iniciar sesión con prueba de wallet y consentir
  P->>X: OAuth PKCE con estado de un uso
  X-->>P: Callback y consulta de identidad
  P-->>R: Desafío específico de cobro
  R->>P: Firma sobre sitio, ID, alias, G, nonce y vencimiento
  P-->>R: Bandeja de esa identidad
  R->>P: Aceptar
  P->>X: Revalidar titular
  P-->>S: ready al actualizar, G y versión fijadas
  S->>P: Revisar y autorizar como en A
```

El adaptador de demo reemplaza OAuth por roles y Stellar por un libro local. La UI hace explícito qué se simula. En el piloto conectado el usuario vuelve del callback, reconecta la misma wallet y confirma el vínculo.

## Estados observables

```mermaid
stateDiagram-v2
  [*] --> invited : B
  [*] --> ready : A
  invited --> ready : aceptación verificada
  invited --> cancelled : remitente
  ready --> cancelled : remitente o baja
  invited --> expired : siete días
  ready --> expired : siete días desde creación
  ready --> prepared : reservar hash y secuencia local
  prepared --> submitting : firma válida
  prepared --> unknown : baja o recibo incierto al vencer
  prepared --> confirmed : recibo verificado tras vencer
  prepared --> failed : fallo probado tras vencer
  submitting --> confirmed : éxito verificado
  submitting --> unknown : respuesta incierta
  submitting --> failed : fallo probado
  unknown --> confirmed : conciliar
  unknown --> failed : conciliar
```

- La clave de creación se acota al remitente y a los términos originales. Un reintento recupera el estado actual sin otra búsqueda si ya se persistió. Dos primeras peticiones concurrentes pueden consultar el directorio dos veces, pero crean una sola intención.
- La aceptación no extiende el plazo. La expiración se materializa al acceder al almacén. Se puede cancelar antes de preparar. El sobre preparado se conserva hasta 120 segundos de validez, como máximo hasta el vencimiento original. No reserva fondos en cadena.
- Un sobre puede haber salido del navegador. Desde `prepared`, una baja o rechazo no garantiza cancelación. Hay una sola preparación o conciliación pendiente por remitente. Una firma rechazada permite volver a firmar el mismo borrador vigente. Tras vencer, consultar por hash.
- `submitting` es el punto de despacho exclusivo. Si el proceso se detiene, la acción Consultar transacción recupera el resultado. La ausencia solo prueba fallo con cobertura de historial suficiente y cierre posterior al plazo. Si la evidencia falta, persiste `unknown`. En fase 1 la conciliación es manual.
