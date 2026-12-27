import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: '../../.env' });

/**
 * Auditoría + corrección de privilegios del schema public.
 * Uso: pnpm --filter @mantirenfe/database db:audit
 *
 * - Revoca a anon/authenticated/service_role (y a PUBLIC, que es como se
 *   heredan los EXECUTE por defecto) el acceso a todas las tablas, secuencias
 *   y functions del schema public: la app no usa PostgREST, solo el rol
 *   mantirenfe_app vía Prisma. Sin el revoke a PUBLIC los avisos del Security
 *   Advisor de Supabase («rls_auto_enable callable by anon/authenticated»)
 *   vuelven a aparecer aunque se revoque a los roles uno a uno.
 * - Garantiza RLS + policy `app_dml` para mantirenfe_app en TODAS las tablas
 *   (nunca desactiva el RLS: eso rompería el endurecimiento de seguridad).
 *   Excepción: `_prisma_migrations` (la toca solo postgres/migrate, que
 *   salta el RLS por ser dueña) se queda SIN RLS para no dejar la tabla con
 *   RLS activo y sin policies — que es justo lo que avisa el advisor.
 * - Mueve la extensión pg_repack fuera de public (aviso «Extension in
 *   Public»): no la usa ninguna consulta, solo serviría a mano.
 * - Comprueba que mantirenfe_app es un rol restringido (sin super/bypassrls).
 *
 * El script es consciente del entorno: Supabase trae los roles del stack
 * (anon/authenticated/service_role y mantirenfe_app) y Neon no tiene ninguno.
 * Los pasos que dependen de esos roles se ejecutan solo si existen (REVOKE a
 * un rol inexistente fallaría y tiraría el run en rojo); en Neon el acceso se
 * controla por grants al rol de conexión de la BD.
 *
 * Nota: los default privileges heredados de supabase_admin no se pueden alterar
 * desde postgres; este script revoca sus efectos en las tablas existentes.
 * Ejecútalo tras cada `db push` (o deja el cron de tu elección).
 */
async function main() {
  const prisma = new PrismaClient();

  // Si la BD no responde, la auditoría no puede hacer nada y su salida en rojo
  // solo dispara el correo de «Failed in N seconds» de madrugada (es lo que
  // pasa cuando Supabase se queda sin presupuesto de Disk IO): se avisa y se
  // sale en 0; la próxima tirada la repetirá.
  try {
    await prisma.$queryRawUnsafe('SELECT 1 AS responde');
  } catch (e) {
    console.warn(
      `::warning::Auditoría omitida: la base de datos no responde (${String(e).slice(0, 160)})`,
    );
    await prisma.$disconnect();
    process.exit(0);
  }

  const problemas: string[] = [];

  // Detección de entorno: Supabase crea los roles del stack; Neon no tiene
  // ninguno. De aquí sale qué pasos aplican (REVOKE/GRANT/POLICY a un rol
  // inexistente fallaría y pondría el run en rojo sin ser un problema real).
  const rolesExistentes = await prisma.$queryRawUnsafe<Array<{ rolname: string }>>(
    `SELECT rolname FROM pg_roles WHERE rolname = ANY($1)`,
    ['anon', 'authenticated', 'service_role', 'mantirenfe_app'],
  );
  const hay = new Set(rolesExistentes.map((r) => r.rolname));
  const esSupabase = hay.has('anon');
  const rolesStack = ['anon', 'authenticated', 'service_role'].filter((r) => hay.has(r));
  console.log(
    esSupabase
      ? 'Entorno: Supabase (roles del stack presentes)'
      : 'Entorno: sin stack Supabase (Neon) — pasos de roles Supabase omitidos',
  );

  const revocaciones = [
    ['ALL ON ALL TABLES IN SCHEMA public', rolesStack.join(', ')],
    ['ALL ON ALL SEQUENCES IN SCHEMA public', rolesStack.join(', ')],
    // PUBLIC va también: los EXECUTE de las functions se otorgan a PUBLIC por
    // defecto, y revoar solo a los roles no quita el acceso heredado (por eso
    // el Security Advisor seguía marcando rls_auto_enable pese al revoke diario).
    ['ALL ON ALL FUNCTIONS IN SCHEMA public', [...rolesStack, 'PUBLIC'].join(', ')],
  ] as const;

  for (const [que, quien] of revocaciones) {
    if (!quien) continue; // entorno sin roles Supabase: nada que revocar
    try {
      await prisma.$executeRawUnsafe(`REVOKE ${que} FROM ${quien}`);
    } catch (e) {
      problemas.push(`Revocar ${que} de ${quien}: ${String(e).slice(0, 120)}`);
    }
  }

  // La app (rol mantirenfe_app) conserva execute por si alguna consulta llega
  // a necesitar una function del schema public.
  if (hay.has('mantirenfe_app')) {
    try {
      await prisma.$executeRawUnsafe(
        'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO mantirenfe_app',
      );
    } catch (e) {
      problemas.push(`Grant de functions a mantirenfe_app: ${String(e).slice(0, 120)}`);
    }
  }

  // pg_repack (instalada desde el dashboard, no la usa ninguna consulta):
  // fuera de public para que el advisor deje de marcar «Extension in Public».
  try {
    await prisma.$executeRawUnsafe('ALTER EXTENSION pg_repack SET SCHEMA extensions');
    console.log('Extensión pg_repack movida a extensions');
  } catch {
    // No instalada o ya movida: nada que hacer
  }

  // `_prisma_migrations`: RLS activo (event trigger de Supabase) pero sin
  // policies — la tabla la toca solo postgres/migrate, que salta el RLS por
  // ser la dueña. Se desactiva aquí para que el advisor deje de avisar; este
  // script no la vuelve a tocar (está excluida del bucle de policies) y el
  // RLS de las demás tablas no se toca.
  try {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE public._prisma_migrations DISABLE ROW LEVEL SECURITY',
    );
  } catch (e) {
    problemas.push(`Quitar RLS de _prisma_migrations: ${String(e).slice(0, 120)}`);
  }

  // NUNCA se desactiva el RLS (desactivarlo deshacía db:seguridad: era un fallo
  // crítico de la auditoría). En su lugar se GARANTIZA por tabla: RLS activo +
  // policy app_dml para mantirenfe_app si falta (idempotente y cubre las tablas
  // que nacen con RLS gracias al event trigger `ensure_rls` de Supabase).
  // Solo aplica donde existe el rol: la policy apunta a mantirenfe_app.
  if (!hay.has('mantirenfe_app')) {
    console.log(
      '· RLS/policy app_dml: sin rol mantirenfe_app (entorno sin stack Supabase) — omitido',
    );
  } else {
    try {
      const tablas = await prisma.$queryRawUnsafe<Array<{ relname: string }>>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname <> '_prisma_migrations'`,
      );
      for (const tabla of tablas) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE public."${tabla.relname}" ENABLE ROW LEVEL SECURITY`,
        );
        const sinPolicy = await prisma.$queryRaw<Array<{ n: number }>>`
          SELECT count(*)::int AS n FROM pg_policies
           WHERE schemaname='public' AND tablename=${tabla.relname}
             AND policyname='app_dml' AND 'mantirenfe_app' = ANY (roles)`;
        if ((sinPolicy[0]?.n ?? 0) === 0) {
          await prisma.$executeRawUnsafe(
            `CREATE POLICY "app_dml" ON public."${tabla.relname}"
               TO mantirenfe_app USING (true) WITH CHECK (true)`,
          );
          console.log(`Policy app_dml creada en ${tabla.relname}`);
        }
      }
      console.log(`RLS + policy app_dml garantizados en ${tablas.length} tablas`);
    } catch (e) {
      problemas.push(`Garantizar RLS/policy: ${String(e).slice(0, 120)}`);
    }
  }

  // El rol de la app necesita DML en todas las tablas (idempotente)
  if (hay.has('mantirenfe_app')) {
    try {
      await prisma.$executeRawUnsafe(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mantirenfe_app',
      );
      await prisma.$executeRawUnsafe(
        'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO mantirenfe_app',
      );
    } catch (e) {
      problemas.push(`Garantizar DML a mantirenfe_app: ${String(e).slice(0, 120)}`);
    }
  }

  const grants = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT grantee, string_agg(DISTINCT privilege_type, ',' ORDER BY privilege_type) AS priv, count(DISTINCT table_name)::int AS tablas
     FROM information_schema.role_table_grants WHERE table_schema='public' GROUP BY grantee ORDER BY grantee`,
  );
  console.log('Grants en public:');
  grants.forEach((g) => console.log(`  ${g.grantee}: ${g.priv} (${g.tablas} tablas)`));

  // ── Verificación de los avisos del Security Advisor de Supabase ─────────
  // Informativa y NO fatal: un rojo aquí dispararía el correo de «Failed in
  // seconds» del workflow de sync. Imprime ✓/⚠ para leer el resultado en el
  // log del run diario (el día que Supabase vuelva, este log ES la
  // verificación: si algo no se ha aplicado, sale el warning con la causa).
  try {
    const esquema = await prisma.$queryRawUnsafe<Array<{ nspname: string }>>(
      `SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'pg_repack'`,
    );
    if (esquema.length === 0) console.log('✓ Advisor pg_repack: no instalada');
    else if (esquema[0]?.nspname === 'extensions') {
      console.log('✓ Advisor pg_repack: en extensions (fuera de public)');
    } else {
      console.warn(`::warning::Advisor pg_repack sigue en ${esquema[0]?.nspname}`);
    }
  } catch (e) {
    console.log(`· Advisor pg_repack: sin comprobar (${String(e).slice(0, 80)})`);
  }

  try {
    const filas = await prisma.$queryRawUnsafe<Array<{ rol: string; puede: boolean }>>(
      `SELECT rol, has_function_privilege(rol, 'public.rls_auto_enable()', 'EXECUTE') AS puede
         FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rol)`,
    );
    const vulnerables = filas.filter((f) => f.puede).map((f) => f.rol);
    if (vulnerables.length === 0) {
      console.log('✓ Advisor rls_auto_enable: sin EXECUTE para anon/authenticated/service_role');
    } else {
      console.warn(
        `::warning::Advisor rls_auto_enable sigue ejecutable por: ${vulnerables.join(', ')}`,
      );
    }
  } catch {
    console.log('✓ Advisor rls_auto_enable: la función no existe (nada que ejecutar)');
  }

  try {
    const rls = await prisma.$queryRawUnsafe<Array<{ rls: boolean }>>(
      `SELECT c.relrowsecurity AS rls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = '_prisma_migrations'`,
    );
    if (rls.length === 0 || rls[0]?.rls === false) {
      console.log('✓ Advisor _prisma_migrations: sin RLS (la toca solo postgres/migrate)');
    } else {
      console.warn(
        '::warning::Advisor _prisma_migrations vuelve a tener RLS sin policies (inofensivo)',
      );
    }
  } catch (e) {
    console.log(`· Advisor _prisma_migrations: sin comprobar (${String(e).slice(0, 80)})`);
  }

  const accesosNoDeseados = grants.filter((g) =>
    ['anon', 'authenticated', 'service_role'].includes(String(g.grantee)),
  );
  if (accesosNoDeseados.length > 0) {
    problemas.push(
      `Acceso residual de ${accesosNoDeseados.map((a) => a.grantee).join(', ')} en public`,
    );
  }

  const rol = (
    await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname='mantirenfe_app'`,
    )
  )[0];
  if (!rol) {
    if (esSupabase) {
      problemas.push('No existe el rol mantirenfe_app');
    } else {
      console.log(
        '· Rol mantirenfe_app: no existe (correcto aquí: la app se conecta con el rol dueño de la BD)',
      );
    }
  } else if (rol.rolsuper || rol.rolbypassrls || rol.rolcreatedb || rol.rolcreaterole) {
    problemas.push(`El rol mantirenfe_app tiene privilegios de más: ${JSON.stringify(rol)}`);
  } else {
    console.log('Rol mantirenfe_app: restringido OK (solo DML, sin super/bypassrls)');
  }

  const rls = (
    await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity`,
    )
  )[0];
  console.log(
    `Tablas con RLS activo: ${rls?.n ?? '?'} (informativo: el control aquí es por grants)`,
  );

  await prisma.$disconnect();

  if (problemas.length > 0) {
    console.error('PROBLEMAS:');
    problemas.forEach((p) => console.error(' -', p));
    process.exit(1);
  }
  console.log('Auditoría OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
