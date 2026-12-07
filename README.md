# CodeMaster TV

Aplicación de escritorio para Windows construida con Electron.

## Estado actual — V0.2

- Pantalla de activación por código (requiere API de licencias).
- Navegación de Inicio, Películas, Series y TV en vivo.
- Importación local de listas M3U/M3U8 para pruebas con fuentes propias o autorizadas.
- Búsqueda en el catálogo importado.
- Reproductor integrado con soporte HLS mediante hls.js y formatos compatibles con Chromium.
- Identificador aleatorio de instalación persistente.
- Lectura de fabricante, modelo y datos del sistema mediante systeminformation.
- Sincronización preparada para la futura API; no simula autorizaciones.

**Importante:** el servidor de licencias todavía no está desplegado. La activación remota y la asignación automática de listas no estarán disponibles hasta conectar la API. Usa únicamente listas y fuentes de contenido que tengas autorización para reproducir.

## Requisitos

- Node.js 20 o superior
- npm
- Windows 10/11 para generar y probar el instalador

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

## Próximas tareas de la aplicación

1. Terminar el contrato de API de activación y sincronización.
2. Probar reproducción con listas M3U autorizadas y distintos formatos.
3. Añadir favoritos, categorías y estados de carga/error.
4. Validar el instalador en Windows.

No guardes claves administrativas ni credenciales de proveedores dentro de la aplicación de escritorio.