-- Cambios de la sesión 2 de seguridad (2026-12-15) para un proyecto de Supabase que YA existía.
-- Ya aplicados en el proyecto real como tres migraciones:
--   seguridad2_limpieza_y_token_version, seguridad2_quitar_permisos_publicos, seguridad2_desactivar_graphql
-- Un proyecto nuevo no lo necesita: schema.sql ya lo incluye.

-- Tabla de cuotas sin uso (estaba vacía) y restricción de rol duplicada
drop table if exists public.memberships;
alter table public.users drop constraint if exists chk_rol_usuario;

-- Versión de sesiones: al cambiar la contraseña se incrementa y los tokens anteriores dejan de valer
alter table public.users add column if not exists token_version integer not null default 0;

-- Quitar todos los permisos a los roles públicos (la app solo usa service_role desde el servidor)
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, public;

-- La aplicación no usa GraphQL
drop extension if exists pg_graphql;
