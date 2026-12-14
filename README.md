# 🎬 Pelis y Series JR

App para el móvil (Android) que identifica series y películas a partir de una **captura de pantalla** (por ejemplo de Instagram) y las guarda en tu lista con:

- Título, año, **película o serie** y **géneros** (drama, bélica, romántica, terror, ciencia ficción…)
- Sinopsis y reparto
- **Temporadas y capítulos por temporada** (series)
- **Plataformas donde verla en España** (suscripción, gratis, alquiler, compra)
- Tu valoración: 👍 me gusta / 👎 no me gusta, ✅ vista / ⏳ no vista, y notas
- Filtros por tipo, género, plataforma, vista/pendiente y valoración

## Cómo funciona

1. Subes la captura (o la **compartes** desde la galería/Instagram con el botón *Compartir → PelisJR*).
2. **Gemini** (IA de Google, nivel gratuito) mira la imagen y, si hace falta, busca en Google para averiguar el título. Si no lo consigue o se acaba el cupo gratis del día, se abre la búsqueda por título para elegirlo a mano.
3. **TMDB** (themoviedb.org) da los datos fiables: géneros, temporadas, capítulos y plataformas (datos de JustWatch).
4. Si se equivoca, en la ficha pulsas **«No es este»** y eliges el correcto.

Todo se guarda **en tu teléfono** (no hay servidor). Puedes exportar/importar una copia desde Ajustes.

## Claves necesarias (una sola vez, en ⚙️ Ajustes)

| Clave | Dónde | Coste |
|---|---|---|
| Google Gemini | https://aistudio.google.com → Get API key (opcional: sin ella se busca a mano) | Gratis (cupo diario) |
| TMDB | https://www.themoviedb.org → crear cuenta → Ajustes → API | Gratis |

## App Android (recomendada)

La app Android hace lo mismo y además:
- Al hacer una captura de pantalla avisa: **«¿Añadir esta captura a PelisJR?»** (Sí / No).
- Cuando el título queda guardado pregunta **«¿Borrar la captura de la galería?»**.

Descarga: https://github.com/Pelis-y-Series-JR/pelis-series-jr/releases/latest/download/PelisJR.apk

Se compila sola con GitHub Actions (`.github/workflows/android.yml`) en cada cambio. La firma usa los
secretos `ANDROID_KEYSTORE_BASE64` y `ANDROID_KEYSTORE_PASSWORD` del repositorio, así las actualizaciones
se instalan encima sin perder datos. Código nativo en `android/app/src/main/java/com/pelisyseriesjr/app/`.

## Instalar como app web

1. Abre la web de la app en **Chrome**.
2. Menú ⋮ → **Añadir a pantalla de inicio / Instalar app**.
3. Ya aparece «PelisJR» en el menú *Compartir* de tus capturas.

## Publicar (GitHub Pages)

Es una web estática sin compilación: Settings → Pages → *Deploy from a branch* → `main` / raíz.
(GitHub Pages gratis requiere repositorio público; las claves NO están en el código, solo en tu móvil.)

## Sincronizar entre dispositivos (GitHub como base de datos)

La lista se puede guardar en un repositorio **privado** (por defecto `Pelis-y-Series-JR/pelis-series-datos`, archivo `lista.json`).
En ⚙️ Ajustes de cada dispositivo se pone un *fine-grained token* con permiso **Contents: Read and write** solo sobre ese repositorio.
Por cada título gana la versión modificada más reciente; los borrados también se sincronizan. Las capturas no se suben.

## Estructura (para ir ampliando)

```
index.html            Pantalla principal
styles.css            Estilos
manifest.webmanifest  Instalación como app + recibir capturas compartidas
sw.js                 Funcionamiento sin conexión y recepción de capturas
js/app.js             Interfaz: lista, filtros, ficha, ajustes
js/identify.js        Reconocimiento de la captura con Gemini gratis (visión + búsqueda en Google)
js/tmdb.js            Datos de TMDB: géneros, temporadas, plataformas
js/db.js              Base de datos local (IndexedDB)
js/sync.js            Sincronización con el repositorio privado de GitHub
js/settings.js        Ajustes (claves, país)
js/vendor/            Capacitor empaquetado para el navegador
```

Cada título es un objeto JSON; para añadir campos nuevos (p. ej. «con quién la vi», puntuación 1–10, listas) basta con añadirlos en `personal` dentro de `js/app.js`.
