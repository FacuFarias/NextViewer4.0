# NextViewer 5.0 Clinical

Visor web DICOM de consulta clínica basado en React, Cornerstone3D y DICOMweb.
Esta rama deriva de NextViewer 4.0, pero no contiene flujos de entrenamiento de
IA, segmentación, persistencia de anotaciones ni un servicio propio de informes.

> Uso previsto: consulta y revisión clínica. No está validado como estación de
> diagnóstico primario.

## Alcance

- Acceso del personal mediante Keycloak OIDC Authorization Code + PKCE.
- Enlaces restringidos para pacientes mediante `share_token` de NextRIS.
- CT, MR, CR, DX, MG, US, XA, RF, NM, PT, SC y OT.
- Stack, multiframe y MPR para CT/MR con geometría válida.
- Window/level, pan, zoom, scroll, inversión, longitud, ángulo, bidireccional,
  ROI circular/rectangular y flecha.
- Mediciones y caché de imágenes únicamente en memoria durante la sesión.
- Presentation States GSPS por imagen/fotograma, guardados mediante STOW-RS sin modificar los píxeles originales.
- Hanging protocols globales por modalidad y protocolos personales persistidos
  en NextRIS para el personal autenticado.

Quedan fuera de esta versión DICOM SR, SEG, PDF encapsulado, video, informes y
comparación simultánea de múltiples estudios.

## Rutas

- `/viewer?StudyInstanceUIDs=<UID>`: contrato compatible con NextRIS.
- `/viewer?StudyInstanceUIDs=<UID>&share_token=<token>`: enlace para paciente.
- `/viewer/<UID>`: ruta interna alternativa.
- `/callback`: retorno OIDC.
- `/set-token.html?handoff_code=<CODE>&study_uid=<UID>`: handoff opaco de un
  solo uso y 60 segundos. El código se intercambia por sesiones DICOM y
  NextViewer, que permanecen únicamente en `sessionStorage`.
- `/set-token.html?access_token=<JWT>&study_uid=<UID>`: compatibilidad temporal
  con el puente legado; sus parámetros también se eliminan de inmediato.
- `/healthz`: healthcheck del contenedor.

Se acepta exactamente un Study Instance UID por enlace. La raíz no muestra ni
consulta el listado general de pacientes.

## Desarrollo y validación

```bash
cd dicom-viewer
npm ci
npm test
npm run lint
npm run build
```

La configuración de producción se genera al iniciar el contenedor desde las
variables documentadas en `dicom-viewer/.env.example`; ninguna credencial se
compila en el frontend.

Las pruebas incluyen fixtures sintéticos y anónimos de metadata para CR, RF,
NM, PT, SC, multiframe, JPEG Lossless, JPEG-LS, JPEG 2000 y RLE. No contienen
datos de pacientes ni sustituyen la prueba visual de decodificación con DICOM
anonimizados aprobados para validación clínica.

## Datos del overlay y Link de scroll

Arriba a la izquierda, en lugar del nacimiento, se muestra la edad DICOM `Patient Age (0010,1010)` de
la imagen/estudio. Si falta, se calcula desde nacimiento y fecha del estudio
visualizado, también en los previos; no se usa la fecha actual. Abajo a la
derecha aparecen `Series Number (0020,0011)` y `Series Description (0008,103E)`.

El botón «Link» permite elegir el compañero del viewport activo y enlazar o
desenlazar su scroll. Cada viewport tiene un compañero como máximo. Los
indicadores «Link ↔ Vn» identifican ambos extremos, incluso con overlays ocultos.
El enlace es bidireccional para rueda, arrastre de scroll y navegación por
instancia. No sincroniza Window/Level ni convierte al compañero en viewport activo.

En RM se crean parejas automáticamente entre series distintas del mismo
estudio con referencia espacial común, planos paralelos y cobertura solapada,
sin conflictos de región anatómica o lateralidad en los tags disponibles.
Se selecciona el corte de posición física más cercana, aunque el orden y el
número de imágenes difieran. Series sin geometría suficiente, temporales o
multiframe requieren enlace manual; sin coordenadas compatibles, el enlace
manual conserva el desplazamiento relativo desde las imágenes elegidas.
Se respetan los límites de cada serie y se evita propagar eventos de retorno.

Desenlazar deshabilita el enlace automático de esa pareja mientras conserve
sus series. Reemplazar una serie elimina enlaces obsoletos y reevalúa los
defaults; cambiar el layout o abrir otro estudio reinicia las preferencias de
enlace de la sesión. Los previos se pueden enlazar manualmente.

## Identificación de estudios previos

Cada viewport con una serie de otro Study Instance UID muestra un marco
naranja grueso y un aviso rojo compacto con «ESTUDIO PREVIO», «NO ES EL ESTUDIO
ACTUAL», la fecha y la descripción del estudio. La comparación usa el estudio
abierto desde NextRIS y no la serie seleccionada; otra serie del estudio
actual no genera la advertencia. El aviso sigue visible al hacer scroll,
cambiar el viewport activo u ocultar los overlays con `O`, y también aparece
en cada reconstrucción MPR. Se superpone en la parte inferior central y no
intercepta las herramientas del mouse. Tanto el aviso como el marco se dibujan
sin modificar el tamaño ni la posición del viewport o del canvas.

## Carga progresiva de series

Al mostrar una serie se cargan en segundo plano todas sus instancias y
fotogramas, sin tener que recorrerla. Se priorizan las imágenes cercanas al
corte actual y se comparten hasta cuatro cargas simultáneas entre los
viewports. Los marcadores se actualizan cuando las imágenes llegan a caché;
una descarga fallida no interrumpe las restantes. Seleccionar de nuevo la
serie permite reintentar las imágenes que falten.

Al reemplazar una serie, cambiar de estudio o de layout, o cerrar el visor,
se descartan las cargas pendientes correspondientes. Las peticiones ya
iniciadas pueden terminar. Se conserva el límite de memoria de Cornerstone:
las series que lo superen pueden perder imágenes de caché, que se vuelven a
solicitar al visualizarlas.

## Window/Level por viewport

Los ajustes de Window Width y Window Level, mediante controles, presets o
mouse, se conservan al recorrer las instancias y fotogramas de la serie.
Cada viewport mantiene sus propios valores y el overlay refleja el ajuste
real del mouse. Un ajuste manual tiene prioridad sobre los Presentation States
automáticos de las siguientes imágenes; seleccionar un PR explícitamente
permite aplicar su ventana. «Restablecer vista» recupera la ventana original
de la imagen activa. Cargar otra serie o cambiar el layout inicia una ventana
nueva con los valores de la serie.

## Notas del técnico

El primer viewport clínico muestra `Additional Patient History (0010,21B0)`
como «Notas:», debajo de los datos del paciente, arriba a la izquierda. Usa el
mismo estilo de los demás tags y muestra el texto completo con ajuste de línea,
sin recuadro ni controles de expansión. En MPR aparece en el stack principal.
El atajo `O` oculta también estas notas.

Se prioriza el atributo de la imagen activa, coincidiendo con el modal de tags.
Si falta, se usa el atributo del estudio solicitado mediante QIDO-RS o el
primer valor no vacío de las instancias cargadas del mismo estudio
mediante QIDO/WADO-RS. No se muestran marcadores cuando no hay texto ni se usan
las notas internas de NextRIS como sustituto.

La respuesta de `/api/viewer/session/exchange` incluye `clinicalAccess`, que se
conserva al renovar el token DICOM. Las notas se muestran para personal de
NextRIS identificado explícitamente y para usuarios autenticados directamente
por Keycloak. Se ocultan para pacientes del portal, enlaces compartidos y
handoffs heredados sin identificación del tipo de acceso.

## Inspección de tags DICOM

En el acceso clínico, `Configuración y herramientas → Ver DICOM tags` abre un
modal con los atributos de la imagen del viewport seleccionado. Incluye tags
estándar, privados, campos vacíos y todos los elementos de las secuencias, con
su ruta de origen. Permite buscar por tag, nombre o valor y recorrer resultados
en páginas de 100 atributos. Los atributos binarios se identifican sin descargar
sus píxeles. El modal se cierra con Escape, el botón de cierre o el fondo.

Se consulta la metadata completa de la instancia al abrir el modal; las
consultas se cancelan al cerrarlo. El botón no aparece en accesos de pacientes
ni enlaces compartidos. No requiere cambios en NextRIS ni migraciones.

## Hanging protocols

Los defaults versionados son CT/MR con MPR y fallback stack, CR/DX frontal y
lateral, MG RCC–LCC / RMLO–LMLO, y `1×1` para las modalidades restantes. El
editor se abre desde `Herramientas → Hanging protocols` como panel superpuesto
desde la izquierda. Los protocolos personales guardan sólo layout y reglas de
matching; no guardan window/level, cámara, inversión, mediciones ni herramienta
activa.

NextRIS expone bajo `/api/viewer/` el intercambio y renovación de sesión y el
CRUD de protocolos. La migración requerida es
`deployment/migrations/20260816_hanging_protocols.sql`. Las credenciales
técnicas se configuran mediante `VIEWER_KEYCLOAK_*`; no están embebidas en el
frontend ni en el backend.

Los Presentation States se guardan únicamente para personal autenticado. La
visualización desde enlaces compartidos permanece desactivada por defecto y
puede habilitarse en el contenedor con `PRESENTATION_STATE_SHARE_ENABLED=true`.

## Despliegue y rollback

El servicio Compose `nextviewer5-clinical` escucha solamente en
`127.0.0.1:30001`. El proxy HTTPS público `clinicacp.ddns.net:3000` apunta a ese
puerto. El visor anterior permanece ejecutándose en `127.0.0.1:30000`.

Rollback inmediato:

1. Establecer `VIEWER_HANDOFF_MODE=legacy` en el `.env` de NextRIS y reiniciar
   `nextris-backend.service`.
2. Cambiar en `/etc/nginx/sites-enabled/clinicacp` el upstream del bloque que
   escucha en `3000` de `127.0.0.1:30001` a `127.0.0.1:30000`.
3. Ejecutar `sudo nginx -t && sudo systemctl reload nginx`.

En este despliegue también quedó una copia previa exacta en
`/etc/nginx/sites-available/clinicacp.pre-nextviewer5`.

El rollback no requiere detener ni reconstruir ninguno de los dos visores.
