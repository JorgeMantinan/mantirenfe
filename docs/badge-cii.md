# Hoja de respuestas — OpenSSF Best Practices (nivel passing)

Cuestionario de67 criterios de bestpractices.dev. Esta hoja es la fuente de
verdad para rellenar el formulario: respuesta + justificación lista para
pegar. Actualizada:2027-01-01.

> ## Decisión tomada (2027-01-02): se MANTIENE PolyForm Noncommercial
>
> El autor eligió explícitamente **no permitir la comercialización** para que
> nadie pueda revender el código ni presentarlo como propio. Esa intención es
> incompatible con una licencia FLOSS/OSI → `floss_license` (MUST) y
> `floss_license_osi` (SUGGESTED) quedan **Unmet — justificados**: «el
> proyecto es no-comercial por diseño; el cuestionario passing aplica solo a
> FLOSS». **El badge passing no se ganará** con esta licencia (y no debe
> reportarse como cumplido).
>
> Aun así se puede **enviar el cuestionario**: quedará en _in progress_, que
> OpenSSF Scorecard cuenta como +2 puntos en `CII-Best-Practices` (0→2). El
> resto de respuestas de esta hoja sirven tal cual.

Convención: **Met** = cumplido · **Met✓** = cumplido con justificación ·
**Pendiente** = requiere acción previa.

## Basics (proyecto)

| #   | Criterio                      | Respuesta               | Evidencia / justificación para pegar                                                                                                            |
| --- | ----------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | description_good              | MUST Met                | Primera frase del README describe el sistema: «Sistema de alertas sobre la red ferroviaria española…» — `README.md`                             |
| 2   | interact                      | MUST Met                | «Contribuir» enlaza CONTRIBUTING.md e Issues en el README — `README.md`                                                                         |
| 3   | contribution                  | MUST Met                | Proceso de contribución documentado — `CONTRIBUTING.md` (URL: `…/blob/main/CONTRIBUTING.md`)                                                    |
| 4   | contribution_requirements     | SHOULD Met              | El mismo CONTRIBUTING describe ramas, PRs, CI y revisión                                                                                        |
| 5   | floss_license                 | MUST ⛔                 | **Bloqueado por licencia** (ver arriba). Con MIT/Apache → Met con URL al LICENSE                                                                |
| 6   | floss_license_osi             | SUGGESTED ⛔            | Igual: MIT/Apache están en la lista OSI                                                                                                         |
| 7   | license_location              | MUST Met                | `LICENSE` en la raíz; README lo enlaza en «Licencia»                                                                                            |
| 8   | documentation_basics          | MUST Met                | `README.md` con comandos, stack, requisitos y despliegue                                                                                        |
| 9   | documentation_interface       | MUST Met✓               | Uso de la app: «Comandos rápidos» y «Puesta en marcha» del README + `LOCAL.md`; API documentada con Swagger (DTOs con `@ApiProperty`)           |
| 10  | sites_https                   | MUST Met                | https://mantirenfe.vercel.app (TLS obligatorio)                                                                                                 |
| 11  | discussion                    | MUST Met                | Issues públicos + **Discussions habilitadas** (2027-01-01)                                                                                      |
| 12  | english                       | SHOULD Met              | Versión en inglés del README: `README.en.md`                                                                                                    |
| 13  | maintained                    | MUST Met                | Commits recientes (Scorecard: Maintained10/10 «30 commits en90 días»)                                                                           |
| 14  | repo_public                   | MUST Met                | Repositorio público en GitHub                                                                                                                   |
| 15  | repo_track                    | MUST Met                | Git en GitHub; historial completo auditable                                                                                                     |
| 16  | repo_interim                  | MUST Met✓               | Cualquier commit es una versión interina descargable (`git checkout`)                                                                           |
| 17  | repo_distributed              | SUGGESTED Met           | Copia completa vía `git clone`                                                                                                                  |
| 18  | version_unique                | MUST **Pendiente**      | Sin releases aún. **Acción:** crear tag `v0.1.0` + GitHub Release (con el CHANGELOG). Se marca Met al publicar el primer release                |
| 19  | version_semver                | SUGGESTED Met           | `version` semver en los `package.json`                                                                                                          |
| 20  | version_tags                  | SUGGESTED **Pendiente** | Igual que18: los tags con el primer release                                                                                                     |
| 21  | release_notes                 | MUST Met                | Notas de cambios en `CHANGELOG.md`                                                                                                              |
| 22  | release_notes_vulns           | MUST Met                | CHANGELOG incluye sección «Seguridad» con enlace al proceso de `SECURITY.md`                                                                    |
| 23  | report_process                | MUST Met                | Issues para defectos/mejoras — `CONTRIBUTING.md` y `SECURITY.md`                                                                                |
| 24  | report_tracker                | SHOULD Met              | GitHub Issues (`has_issues: true`)                                                                                                              |
| 25  | report_responses              | MUST Met✓               | `SECURITY.md` fija compromiso de respuesta en7 días; issues con historial público de respuesta                                                  |
| 26  | enhancement_responses         | SHOULD Met✓             | Proyecto personal sin SLA de respuestas a mejoras; se atienden en Issues según disponibilidad (justificación válida: SHOULD permite justificar) |
| 27  | report_archive                | MUST Met                | Issues y Discussions son el archivo público                                                                                                     |
| 28  | vulnerability_report_process  | MUST Met                | `SECURITY.md` paso a paso                                                                                                                       |
| 29  | vulnerability_report_private  | MUST Met                | Reporte privado de vulnerabilidades activado en GitHub + `SECURITY.md`                                                                          |
| 30  | vulnerability_report_response | MUST Met                | `SECURITY.md`: confirmación en≤7 días y seguimiento hasta resolución                                                                            |

## Build y tests

| #   | Criterio                    | Respuesta      | Evidencia                                                                                                                                          |
| --- | --------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 31  | build                       | MUST Met       | `ci.yml`: `pnpm build` + Docker (imágenes de producción) en verde cada push                                                                        |
| 32  | build_common_tools          | SUGGESTED Met  | Node22 + pnpm (estándar del ecosistema JS)                                                                                                         |
| 33  | build_floss_tools           | SHOULD Met     | pnpm, TypeScript, Vite, Prisma — todo FLOSS                                                                                                        |
| 34  | test                        | MUST Met       | 951 tests unitarios en7 paquetes + e2e                                                                                                             |
| 35  | test_invocation             | SHOULD Met     | `pnpm test` documentado en `CONTRIBUTING.md` y `README.md`                                                                                         |
| 36  | test_most                   | SUGGESTED Met✓ | Cobertura amplia en lógica pura (geometría del mapa, parsers GTFS, auth, worker); la cobertura formal por porcentaje es criterio de nivel superior |
| 37  | test_continuous_integration | SUGGESTED Met  | `ci.yml` ejecuta los tests en cada PR y push                                                                                                       |
| 38  | test_policy                 | MUST Met       | CONTRIBUTING: «los tests nuevos cubren el cambio»                                                                                                  |
| 39  | tests_are_added             | MUST Met       | Mismit evidencia + historial de PRs con tests junto al cambio                                                                                      |
| 40  | tests_documented_added      | SUGGESTED Met  | Tests en el propio código con nombres descriptivos y docstrings                                                                                    |
| 41  | warnings                    | MUST Met       | CI en verde sin warnings de eslint ni `tsc`                                                                                                        |
| 42  | warnings_fixed              | MUST Met       | Los warnings bloquean la CI (job lint)                                                                                                             |
| 43  | warnings_strict             | SUGGESTED Met  | `tsconfig.base.json` con `"strict": true` heredado por todos los paquetes                                                                          |

## Conocimiento de diseño y criptografía

| #   | Criterio                       | Respuesta   | Evidencia                                                                                                                                                                     |
| --- | ------------------------------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 44  | know_secure_design             | MUST Met    | Sección «Criptografía y diseño seguro» de `SECURITY.md`: auth por JWT verificado contra JWKS, validación de entrada en todos los endpoints, rate limiting                     |
| 45  | know_common_errors             | MUST Met✓   | Misma sección: OWASP Top10 cubierto — inyección (Prisma parametrizado), XSS (respuestas JSON + cookies HttpOnly), CSRF (SameSite), DoS (Throttle + auditoría de dependencias) |
| 46  | crypto_published               | MUST Met    | Inventario criptográfico documentado en `SECURITY.md`                                                                                                                         |
| 47  | crypto_call                    | SHOULD Met  | `node:crypto` (randomInt/randomBytes) y Supabase Auth — nunca cripto casera                                                                                                   |
| 48  | crypto_floss                   | MUST Met    | Supabase Auth (GoTrue, FLOSS) y Neon (PostgreSQL)                                                                                                                             |
| 49  | crypto_keylength               | MUST Met✓   | JWT ES256 (curva P-256,256 bits) y TLS ≥128 bits en todos los extremos                                                                                                        |
| 50  | crypto_working                 | MUST Met    | Los JWT se verifican contra el JWKS oficial de Supabase; sin implementación propia                                                                                            |
| 51  | crypto_weaknesses              | SHOULD Met✓ | Los riesgos conocidos (terminación TLS) están delegados a Vercel/Neon, que aplican sus propias actualizaciones                                                                |
| 52  | crypto_pfs                     | SHOULD Met✓ | TLS1.2+ con ECDHE en Vercel, Render y Neon (terminación en sus edge)                                                                                                          |
| 53  | crypto_password_storage        | MUST Met    | Las contraseñas nunca tocan la app: las gestiona Supabase Auth (hash bcrypt)                                                                                                  |
| 54  | crypto_random                  | MUST Met    | `crypto.randomInt`/`randomBytes` en toda la generación de identificadores de sesión — corregido en2026-12 (CodeQL: `Math.random` eliminado del código)                        |
| 55  | delivery_mitm                  | MUST Met    | Todo el tráfico por HTTPS (Vercel → Render → Neon con TLS)                                                                                                                    |
| 56  | delivery_unsigned              | MUST Met✓   | Distribución vía git sobre HTTPS con `pnpm-lock.yaml` (hashes integridad); no hay binarios oficiales firmados porque no se distribuyen ejecutables                            |
| 57  | vulnerabilities_fixed_60_days  | MUST Met    | Dependabot + fixes en el día (p. ej. CVE-2026-113872 de multer y los avisos de qs resueltos en la jornada DevSecOps)                                                          |
| 58  | vulnerabilities_critical_fixed | SHOULD Met✓ | Producción:0 críticos/0 altos con gate en CI; tinypool (dev-only) sin fix en su línea — justificado en `pnpm-workspace.yaml`                                                  |
| 59  | no_leaked_credentials          | MUST Met    | **Secret scanning + push protection activados** en el repo (2026-12-31) + gitgrep de tokens en historial                                                                      |

## Análisis

| #   | Criterio                               | Respuesta      | Evidencia                                                                                                                                                      |
| --- | -------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 60  | static_analysis                        | MUST Met       | CodeQL (SAST) en cada push/PR + eslint + `tsc --noEmit`                                                                                                        |
| 61  | static_analysis_common_vulnerabilities | SUGGESTED Met  | CodeQL con las query packs de seguridad (XSS, inyección, aleatoriedad débil…)                                                                                  |
| 62  | static_analysis_fixed                  | MUST Met       | Los9 hallazgos de CodeQL de la primera corrida:6 corregidos en código y3 descartados como falsos positivos con justificación (0 abiertos)                      |
| 63  | static_analysis_often                  | SUGGESTED Met  | CodeQL corre en cada push y PR                                                                                                                                 |
| 64  | dynamic_analysis                       | SUGGESTED Met  | OWASP ZAP baseline semanal contra producción (`.github/workflows/dast.yml`) + escaneo autenticado del área privada                                             |
| 65  | dynamic_analysis_unsafe                | SHOULD Met✓    | Baseline pasivo cubre cabeceras, cookies, contenido mixto y errores filtrados; el activo pesado se descarta por impacto en la instancia gratuita (justificado) |
| 66  | dynamic_analysis_enable_assertions     | SUGGESTED Met✓ | Los tests usan aserciones (vitest `expect`) en toda la lógica; aplicaciones móviles sin suite nativa de aserciones en CI                                       |
| 67  | dynamic_analysis_fixed                 | MUST Met       | ZAP:0 hallazgos abiertos en el baseline (108 URLs) y el área autenticada se escanea con sus hallazgos registrados como artefacto                               |

## Al enviar

| #   | Criterio        | Respuesta                            |
| --- | --------------- | ------------------------------------ |
| 68  | achieve_passing | MUST → Met al enviar el cuestionario |

## Acciones pendientes antes de enviar

1. **Licencia**: resuelta — se mantiene PolyForm Noncommercial (ver decisión arriba). Los criterios5 y6 se responden **Unmet con justificación**.
2. **⚠️ Tag `v0.1.0` + GitHub Release** (criterios18 y20): lo creo cuando digas — las notas irán con el CHANGELOG ya creado.
3. Enviar el cuestionario igualmente → estado _in progress_ (+2 en Scorecard); si algún día se quisiera _passing_, requeriría licencia FLOSS.
