-- =====================================================================
-- Esquema COMPLETO de la base de datos de GymWeb (Supabase / PostgreSQL)
--
-- Para un proyecto de Supabase NUEVO: ejecutar este archivo en el SQL Editor y después
-- baja_usuarios.sql (función para eliminar cuentas). Nada más.
-- Para un proyecto que ya existía: ver seguridad_sesion2.sql (los cambios de la sesión 2).
--
-- Copiado del proyecto real el 2026-12-15. Si cambias la base de datos, actualiza este archivo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Usuarios (socios, administradores y la cuenta del escáner)
-- ---------------------------------------------------------------------
create table if not exists public.users (
  id                   uuid primary key default gen_random_uuid(),
  email                varchar(255) not null,
  password_hash        varchar(255) not null,          -- bcrypt; nunca la contraseña
  nombre               varchar(100) not null,
  telefono             varchar(20),
  username             varchar(255),
  rol                  varchar(20) default 'user',
  activo               boolean default true,            -- false = no puede entrar ni usar su QR
  qr_code              varchar(255),                    -- UUID aleatorio; lo que se escanea en recepción
  created_at           timestamptz default now(),
  -- Perfil y facturación (antes edicion_perfil.sql)
  direccion            text,
  nombre_fiscal        text,
  nif_cif              text,
  direccion_cobro      text,
  -- RGPD: qué versión de la política aceptó y cuándo (antes rgpd.sql)
  politica_version     text,
  politica_aceptada_en timestamptz,
  -- Sesiones: al cambiar la contraseña se incrementa y los tokens anteriores dejan de valer
  token_version        integer not null default 0,

  constraint users_email_key    unique (email),
  constraint users_username_key unique (username),
  constraint users_qr_code_key  unique (qr_code),
  constraint users_rol_check    check (rol in ('user', 'admin', 'scanner'))
);

-- ---------------------------------------------------------------------
-- Entradas y salidas del gimnasio
-- ---------------------------------------------------------------------
create table if not exists public.entries (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid references public.users (id) on delete cascade,
  entrada_timestamp timestamptz not null default now(),
  salida_timestamp  timestamptz,                         -- null = sigue dentro
  created_at        timestamptz default now()
);

create index if not exists idx_entries_user_id  on public.entries (user_id);
create index if not exists idx_entries_entrada  on public.entries (entrada_timestamp);
-- Una sola entrada abierta (sin salida) por usuario: evita dobles escaneos simultáneos
create unique index if not exists entries_one_open_per_user on public.entries (user_id) where salida_timestamp is null;

-- ---------------------------------------------------------------------
-- Auditoría: quién cambió qué campos de qué cuenta (solo nombres de campo, no valores)
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id         uuid primary key default gen_random_uuid(),
  actor_id   text not null,
  target_id  text not null,
  action     text not null,
  fields     jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Seguridad
-- La aplicación solo accede desde el servidor con la clave service_role.
-- RLS activado SIN políticas = con la clave pública no se puede leer ni escribir nada.
-- Además se quitan todos los permisos a los roles públicos (segunda barrera).
-- ---------------------------------------------------------------------
alter table public.users     enable row level security;
alter table public.entries   enable row level security;
alter table public.audit_log enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, public;

-- La aplicación no usa GraphQL
drop extension if exists pg_graphql;
