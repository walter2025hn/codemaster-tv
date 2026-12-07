# CodeMaster TV

Aplicación de escritorio para Windows construida con Electron.

## Estado actual — V0.1

- Interfaz inicial de escritorio.
- Pantalla de activación por código.
- Navegación base para Inicio, Películas, Series y TV en vivo.
- Catálogo de espera hasta que el servidor asigne una lista.
- Aislamiento de Node.js mediante preload y context isolation.

> La activación todavía no valida códigos reales. No existe un servidor de licencias desplegado en esta versión; la interfaz no simula una activación exitosa.

## Requisitos

- Node.js 20 o superior
- npm

## Ejecutar en desarrollo

```bash
npm install
npm start
```

## Crear instalador de Windows

```bash
npm run build:win
```

El instalador se generará en `dist/`.

## Próximas etapas

1. Crear el servidor seguro de licencias y la base de datos.
2. Conectar la pantalla de activación a la API.
3. Registrar modelo del equipo, sistema operativo e identificador aleatorio de instalación.
4. Añadir heartbeat y sincronización de lista asignada.
5. Integrar reproducción de contenido propio o autorizado.

No guardes credenciales de proveedores ni secretos del administrador dentro de la aplicación de escritorio.