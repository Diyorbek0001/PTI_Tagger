-- Custom group commands configured on the Settings page. When someone types
-- the command in a Telegram group, the bot posts the saved text (for example a
-- list of @usernames to tag a whole team at once).
create table public.telegram_quick_commands (
  id uuid primary key default gen_random_uuid(),
  company_name text not null references public.companies(name) on update cascade on delete cascade,
  command text not null check (command ~ '^[a-z0-9_]{1,32}$'),
  response_text text not null check (length(btrim(response_text)) between 1 and 2000),
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_name, command)
);

create trigger telegram_quick_commands_updated_at before update on public.telegram_quick_commands
for each row execute function public.set_updated_at();
