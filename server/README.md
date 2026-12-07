# CodeMaster TV API

API para el panel de cliente y la aplicación de Windows.

## Estado

Base inicial en desarrollo. No es un servicio de producción ni debe recibir listas reales hasta completar pruebas de seguridad y sincronización.

## Despliegue en Render

El archivo `../render.yaml` define un Web Service Node y una base PostgreSQL. Desde Render se puede usar **New + Blueprint** y seleccionar este repositorio. Render solicitará confirmar la creación de los recursos definidos.

Variables generadas por Render:
- `DATABASE_URL`
- `PLAYLIST_ENCRYPTION_KEY`

No publiques ni compartas los valores de esas variables.

## Endpoints principales

- `GET /api/health`
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`
- `GET /api/me`
- `GET/POST /api/customer/lists`
- `PUT/DELETE /api/customer/lists/:id`
- `GET /api/customer/devices`
- `POST /api/customer/devices/claim`
- `PUT /api/customer/devices/:id/playlist`
- `POST /api/customer/devices/:id/deactivate`
- `POST /api/app/device-code`
- `POST /api/app/activate`
- `GET /api/app/sync`

Los códigos son de un solo uso, expiran a los 10 minutos y la base impone unicidad global del código.

## Importante

La sincronización M3U y la integración Xtream aún requieren pruebas con listas autorizadas reales. La respuesta Xtream de series necesita expandir temporadas y episodios antes de considerarse completa. La protección de destinos de red debe reforzarse antes de aceptar URLs arbitrarias de terceros.
