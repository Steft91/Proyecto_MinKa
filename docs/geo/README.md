# Zonas geográficas habilitadas

`la-mena-2-poligono.geojson` contiene dos zonas separadas en un `MultiPolygon`: La Mena 2 y una aproximación del Campus Matriz de la ESPE en Sangolquí. La zona de La Mena 2 conserva el polígono anterior. La geometría del campus es provisional, se trazó alrededor de la ubicación pública del campus y no es el lindero predial oficial; debe reemplazarse con cartografía institucional antes de producción. La ubicación de referencia corresponde al way 268717776 de OpenStreetMap, publicada con coordenadas aproximadas en [Mapcarta](https://mapcarta.com/es/W268717776).

Las dos áreas son independientes: no se habilita la zona que queda entre Quito y Sangolquí. GeoJSON usa coordenadas WGS84 en orden longitud, latitud. La prueba representativa del campus es el punto `(-78.44509, -0.31537)` (orden longitud, latitud), que cae dentro de la zona provisional.

Configura `MINKA_NEIGHBORHOOD_GEOJSON=docs/geo/la-mena-2-poligono.geojson` en la API; también se admite una ruta absoluta. Angular muestra cada zona en su propio mapa esquemático y el servidor es la autoridad para aceptar o rechazar la ubicación. El punto GPS de asistencia sigue usando su regla independiente: radio de 100 m alrededor de cada actividad y precisión de 50 m o mejor.

Antes de producción, consigue y valida el perímetro institucional del Campus Matriz, reemplaza solamente el segundo polígono y conserva pruebas de puntos interiores, bordes y exteriores de ambas zonas. No uses este polígono provisional como evidencia oficial de que una actividad está dentro del predio.
