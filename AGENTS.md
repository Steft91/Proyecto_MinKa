# Trabajo en MinKa

- Consulta `docs/INTEGRACION.md` para ramas cortas, contratos, pruebas y Conventional Commits. Los contratos REST compartidos viven en `packages/contracts`.
- Conserva las bases de los servicios independientes. Identidad es la autoridad del UUID y del estado de cuenta. La API reutiliza el UUID y concilia el estado local. Inscripciones consume la proyección versionada y verifica Identidad antes de operar.
- Prueba cambios de base en PostgreSQL aislado. Usa `migrate deploy` y conserva los volúmenes que contienen evidencia manual. Mantén `.env`, tokens y notas privadas fuera de Git.
- Para arrancar Sprint 4, verifica primero las puertas de Sprint 3 de la guía de integración. La pertenencia a una actividad y la evidencia QR/GPS se validan según HU10; el mapa esquemático de propuestas y el polígono provisional no constituyen evidencia de asistencia. Consulta `docs/geo/README.md`.
