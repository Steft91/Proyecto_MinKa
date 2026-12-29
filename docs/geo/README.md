# Zonas geográficas habilitadas

`la-mena-2-poligono.geojson` contiene dos zonas separadas en un `MultiPolygon`: La Mena 2 y una aproximación del Campus Matriz de la ESPE en Sangolquí. La zona de La Mena 2 conserva el polígono anterior. La geometría del campus es provisional, se trazó alrededor de la ubicación pública del campus y no es el lindero predial oficial; debe reemplazarse con cartografía institucional antes de producción. La ubicación de referencia corresponde al way 268717776 de OpenStreetMap, publicada con coordenadas aproximadas en [Mapcarta](https://mapcarta.com/es/W268717776).

Las dos áreas son independientes: no se habilita la zona que queda entre Quito y Sangolquí. GeoJSON usa coordenadas WGS84 en orden longitud, latitud. La prueba representativa del campus es el punto `(-78.44509, -0.31537)` (orden longitud, latitud), que cae dentro de la zona provisional.

Configura `MINKA_NEIGHBORHOOD_GEOJSON=docs/geo/la-mena-2-poligono.geojson` en la API; también se admite una ruta absoluta. Angular muestra cada zona en su propio mapa esquemático y el servidor es la autoridad para aceptar o rechazar la ubicación. El punto GPS de asistencia sigue usando su regla independiente: radio de 100 m alrededor de cada actividad y precisión de 50 m o mejor.

Antes de producción, consigue y valida el perímetro institucional del Campus Matriz, reemplaza solamente el segundo polígono y conserva pruebas de puntos interiores, bordes y exteriores de ambas zonas. No uses este polígono provisional como evidencia oficial de que una actividad está dentro del predio.

## Verificación enfocada

Las pruebas de `NeighborhoodService` cubren el archivo MultiPolygon real, puntos de las dos zonas, el espacio entre ellas, configuración ausente, polígonos con huecos y distintas geometrías inválidas. El selector Angular cubre mapas únicos y múltiples, coordenadas marcadas, clics, datos degenerados y rutas de éxito/error del GPS.

```bash
npm --workspace apps/api run test:cov -- --coverage.include=src/modules/proposals/neighborhood.service.ts src/modules/proposals/neighborhood.service.spec.ts
npm --workspace apps/web test -- --watch=false --coverage --include src/app/features/proposals/location-picker.component.spec.ts
```

Al 29 de diciembre de 2026, ambos archivos alcanzan 100% de statements, ramas, funciones y líneas en esta cobertura enfocada.
