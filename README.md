# Edificios móvil y Edificios Online

## Qué ZIP corresponde a cada repositorio

- `edificios-movil-voz.zip`: actualizar **andresdiazalvarez/voz**, conservando la dirección `https://andresdiazalvarez.github.io/voz/`. Es Edificios móvil, en caoba oscuro. No subirlo al repositorio Sistemas.
- `edificios-online.zip`: crear un repositorio **edificios-online** y publicar en `https://andresdiazalvarez.github.io/edificios-online/`. Es Edificios Online, en marrón claro.

Descomprimir el ZIP correspondiente y subir **sus archivos interiores a la raíz** del repositorio. Activar GitHub Pages en Settings > Pages > Deploy from a branch > main > / (root). No subir el ZIP como único archivo ni mezclar el contenido de los dos ZIP.

## Actualizar el móvil sin perder los datos

1. Por precaución, descargar un Excel de cada cliente antes de actualizar.
2. Actualizar los archivos del repositorio **voz**, en la misma dirección de siempre.
3. Abrir la app con internet para que actualice sus archivos. Cerrar y volver a abrir si aún muestra la versión anterior.
4. No desinstalar, no borrar los datos del navegador y no cambiar de navegador ni de enlace. El almacenamiento local conserva el nombre histórico `correctivos-db-v1`, su clave `clients-v1` y los identificadores existentes: no se renombran ni se borran.

Las dos versiones tienen icono de edificio, rociador y llama. El icono y nombre instalados pueden tardar en actualizarse según el navegador. La app móvil funciona sin internet después de la primera carga completa.

## Preparar Supabase

1. En tu proyecto Supabase, abrir **SQL Editor**, pegar el archivo `supabase-edificios.sql` y ejecutarlo.
2. El SQL crea solo `edificios_projects`, `edificios_records`, sus funciones `edificios_*` y el depósito privado `edificios-photos`. No modifica BIE, Correctivos, Hidrantes ni Sistemas.
3. En **Authentication > Users**, crear o invitar el usuario que iniciará sesión. Se usa el correo/contraseña de ese usuario de la aplicación, no necesariamente la contraseña de tu cuenta administradora de supabase.com.
4. En el botón **Connect** de tu proyecto, copiar la **Project URL** (`https://...supabase.co`) y una **Publishable key** que empieza por `sb_publishable_`. Las claves también están en **Settings > API Keys**.
5. Introducir estos dos datos en **Conexión Supabase**, tanto en el móvil como en Online. Es el mismo proyecto y la misma clave pública en ambas apps. También pueden rellenarse en `supabase-config.js` antes de subir los ZIP.
6. Nunca pegar `service_role`, `sb_secret_` ni la contraseña de la base de datos. El navegador solo utiliza la clave pública y la sesión individual; los permisos RLS restringen proyectos y fotos al usuario autenticado.

## Proyectos Online

Iniciar sesión. Crear un proyecto con nombre; abrirlo desde su botón. El nombre, Datos 1 y Datos 2 se pueden editar y guardar en la ficha del proyecto. Dentro están los mismos campos, estados Sí/No/OK, GPS, fotos, importación de Excel, descarga de Excel e Informe. El botón Guardar datos permanece accesible al editar.

Eliminar proyecto pide confirmación. La eliminación es solo de ese proyecto y sus fichas. Se intenta limpiar su carpeta de imágenes; si Supabase impide limpiar los objetos, quedan privados y sin acceso desde el proyecto eliminado. Las carpetas de otros proyectos no se tocan.

Online necesita internet para cargar y guardar. Un fallo de conexión no se presenta como un guardado correcto; los campos que estabas editando permanecen en la pantalla para reintentar. Antes de cerrar, comprueba la confirmación de guardado.

## Enviar del móvil a Online

1. Trabajar y guardar las fichas y fotos sin conexión como siempre.
2. Recuperar internet y pulsar **Enviar a Edificios Online** en la pantalla principal del móvil.
3. Iniciar sesión si hace falta. Elegir el listado del móvil y un proyecto Online existente, o escribir el nombre de un proyecto nuevo.
4. Pulsar Revisar transferencia. Se muestra el nombre del proyecto, el resumen y los posibles conflictos. Ningún conflicto se acepta automáticamente: elegir qué valor conservar en cada uno.
5. Pulsar Confirmar transferencia y confirmar expresamente el nombre del proyecto.
6. Esperar al resultado: fichas añadidas, actualizadas y sin cambios. No se necesita un Excel intermedio.

## Traer de Online al móvil

1. Pulsar **Traer de Edificios Online**, iniciar sesión y seleccionar proyecto.
2. Elegir el listado de destino del móvil o crear uno nuevo. La app propone el listado ya vinculado a ese proyecto cuando lo reconoce.
3. Elegir **Rellenar solo campos vacíos** o **Aplicar correcciones del ordenador**.
4. Revisar y resolver los conflictos; comprobar el proyecto y confirmar.
5. Al terminar, las fotos quedan descargadas dentro del almacenamiento del móvil para seguir trabajando sin internet.

## Identificadores, conflictos y fotos

- Cada ficha tiene un ID estable. Las fichas existentes conservan el suyo y las nuevas reciben un UUID. Repetir una transferencia al mismo listado/proyecto no crea otra ficha con el mismo ID.
- No se identifican fichas por nombre, edificio o número de serie: pueden existir varias fichas legítimas con datos similares.
- Las transferencias conservan las fichas que existen solo en uno de los lados. Borrar localmente una ficha no ordena borrarla del otro dispositivo durante una transferencia.
- Se conserva la última base común por proyecto/cuenta en el móvil. Si un campo cambió de forma diferente en ambos lados, se muestra antes de sobrescribir. En la primera transferencia, dos valores distintos y no vacíos del mismo ID también requieren revisión en modo correcciones.
- Los campos vacíos de la primera transferencia no borran datos ya existentes del destino. Con una base común, se detectan también las correcciones que vacían un campo.
- Las fotos se reúnen sin descartar las de ninguno de los lados. Las dos primeras siguen siendo Foto 1 y Foto 2; las adicionales aparecen en la galería. Las fotos no se eliminan del otro lado mediante una transferencia: esto evita pérdidas por sustituciones.
- Datos 1 y Datos 2 se conservan **por fila**, incluso si cambian para un mismo cliente. No se repite el último valor en todo el listado.
- Si otra sesión modifica el proyecto mientras lo estás guardando, Supabase rechaza ese guardado por revisión. Vuelve a abrir el proyecto o repite la transferencia para revisar los datos recientes; nunca hay un reintento que sobrescriba a ciegas.

## Excel e informes

El Excel lleva Cliente, Datos 1 y Datos 2 antes de Edificio, todas las columnas actuales, coordenadas y enlace **Ver ubicación**, fotos incrustadas e ID ficha. Las fotos adicionales se añaden como Foto 3, Foto 4, etc. Los informes asociados a las fichas se conservan en su campo JSON y el botón Informe abre un documento con los campos y las fotos para imprimir o guardar como PDF. Los valores del usuario se insertan como texto, no como código HTML.

Al importar el Excel generado por esta versión, se recuperan los IDs, campos y fotos incrustadas. La importación de Excel sigue añadiendo registros como antes; si reimportas filas con el mismo ID varias veces dentro de un listado, revisa esos duplicados antes de transferir. La transferencia avisa si encuentra IDs repetidos, para no mezclar fichas accidentalmente.

## Privacidad y límites

Las fotos se guardan en un depósito privado de Supabase con rutas usuario/proyecto/hash de contenido. Los enlaces del mapa abren Google Maps; no hay seguimiento en tiempo real. La ubicación se guarda solo al pulsar Añadir ubicación. Las credenciales públicas y la sesión están separadas por ruta de la app; cerrar sesión borra la sesión local, no los datos offline del móvil.

El uso de Supabase depende del plan y límites de tu proyecto. Sin URL, clave pública, usuario y ejecución del SQL no hay conexión real disponible. Las pruebas incluidas usan un servidor compatible de prueba para ejercitar el recorrido y los fallos sin acceder a datos reales; no sustituyen una prueba de despliegue en tu Supabase.

## Pruebas y compilación

`scripts/build-edificios.cjs` genera las dos carpetas desde la misma base y crea los iconos PNG. Requiere Node y sharp. Las pruebas de navegador requieren Playwright/Edge y no modifican el perfil real del usuario. Los SQL deben probarse en tu proyecto antes de usarlo con datos de producción.

Documentación de referencia: [seguridad RLS de Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security), [claves de API](https://supabase.com/docs/guides/api/api-keys), [Storage privado](https://supabase.com/docs/guides/storage/security/access-control).
