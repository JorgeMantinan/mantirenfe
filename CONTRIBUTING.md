# Contribuir a MantiRenfe

Gracias por tu interés en MantiRenfe. Este documento explica cómo participar:
no hace falta ser un experto, hace falta seguir este proceso para que todo el
mundo entienda de dónde viene cada cambio.

## Flujo de cambios (pull requests)

1. **Baja de `main`**: nunca se trabaja directamente en `main`. Crea una rama
   con un nombre descriptivo, por ejemplo `fix/aviso-mapa` o
   `feat/exportar-csv`.
2. **Haz el cambio** con commits pequeños y con mensajes claros (convención
   Conventional Commits: `feat:`, `fix:`, `chore(docs):`…).
3. **Abre un pull request** contra `main`. Describe _qué_ cambia y _por qué_;
   si arregla un issue, enlázalo (`Fixes #123`).
4. **La CI tiene que estar en verde** antes de merge: lint, typecheck, tests
   (951+), build, auditoría de dependencias, CodeQL, hadolint y las imágenes
   Docker. Un PR en rojo no se mergea.
5. **Revisión**: se aprueba con al menos una revisión distinta del autor. Si
   eres el autor, no puedes aprobar tu propio PR (GitHub lo bloquea) — busca
   una segunda persona o, en cambios pequeños de un solo mantenedor, deja el
   PR abierto unos días para recepción.
6. **Merge con squash**: el PR se fusiona en un solo commit de `main`.

## Qué revisamos en un PR

- Los tests nuevos cubren el cambio (o explican por qué no hace falta).
- No se rompe la API pública ni el contrato de los DTOs.
- Los secrets y credenciales no aparecen jamás en el diff.
- Si toca seguridad (auth, validación de entrada, permisos), se explica el
  porqué en el cuerpo del PR.

## Desarrollo local

```bash
pnpm install          # instala todo el monorepo
pnpm dev              # API + web en local (ver LOCAL.md)
pnpm test             # todos los tests
pnpm lint && pnpm typecheck
```

La demo completa con Postgres y Redis en contenedores está documentada en
`LOCAL.md` (`demo/ejecutar.ps1`).

## Reportar problemas de seguridad

**No abras un issue público.** Sigue el proceso de `SECURITY.md`
(reporte privado de vulnerabilidades en GitHub).

## Licencia

Al contribuir, tus cambios se licencian bajo la misma licencia del proyecto
(ver `LICENSE`).
