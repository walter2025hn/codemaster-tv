# Contrato de códigos temporales de activación

La interfaz de Windows solicita el código al servidor; no debe generarlo localmente. Así se evita que dos dispositivos creen el mismo código.

## Endpoint requerido

### POST /api/app/device-code

Solicitud:

    { "device": { "deviceId": "UUID persistente", "deviceName": "PC-SALA", "appVersion": "0.2.0" } }

Respuesta:

    { "code": "K7M4Q9PX", "expiresAt": "2026-12-07T20:40:00.000Z" }

## Reglas obligatorias del servidor

- Crear códigos aleatorios criptográficamente seguros, no secuenciales.
- Usar una restricción UNIQUE en la base de datos para el código. Si hay colisión, generar otro.
- Cada código dura exactamente 10 minutos desde su emisión.
- Un código solo puede consumirse una vez.
- La activación debe comprobar código, vencimiento, estado no usado y dispositivo.
- Consumir el código y crear la asociación dispositivo-cuenta-lista dentro de una transacción atómica.
- Cada dispositivo solo puede tener una lista asignada a la vez.
- Nunca confiar en el temporizador del cliente: el vencimiento se valida usando la hora del servidor.
- No devolver ni guardar contraseñas de listas en el cliente. Las credenciales Xtream deben almacenarse cifradas en el servidor.
- Aplicar límites de intentos y auditoría de activaciones.

## Flujo

1. Al iniciar Windows, la app llama a este endpoint y muestra el código junto con la cuenta regresiva.
2. Al vencer, la app solicita uno nuevo automáticamente.
3. El cliente inicia sesión en el panel web, elige una de sus listas y envía el código.
4. El servidor valida y consume el código una sola vez, asocia el dispositivo a la cuenta y a la única lista elegida.
5. La app sincroniza y recibe solo la lista asignada.

**Importante:** el repositorio contiene el cliente de esta API y el contrato, pero el servicio backend y la base de datos aún deben desplegarse. Hasta entonces la app no puede emitir códigos reales ni garantizar unicidad global.
