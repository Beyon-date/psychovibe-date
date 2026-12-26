-- ============================================================
-- psychovibe 留言墙 · Supabase 建库脚本
-- 用法：Supabase 控制台 → 左侧 SQL Editor → New query → 整段粘贴 → Run
-- 重复执行安全（幂等）。
-- ============================================================

-- ---------- 0. 基础 ----------
create extension if not exists pgcrypto;

-- ---------- 1. 用户资料表 ----------
-- 账号由 Supabase Auth 负责（昵称+密码 → 内部合成邮箱），这里只存昵称与管理员标记。
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  nickname    text not null unique,
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);
-- 昵称限制：1-20 字符
alter table public.profiles drop constraint if exists profiles_nickname_check;
alter table public.profiles add constraint profiles_nickname_check
  check (char_length(btrim(nickname)) between 1 and 20);
-- 禁止用名称冒充
alter table public.profiles drop constraint if exists profiles_nickname_reserved;
alter table public.profiles add constraint profiles_nickname_reserved
  check (lower(btrim(nickname)) not in ('admin','管理员','审核员','系统','官方'));
create unique index if not exists profiles_nickname_lower_idx on public.profiles (lower(btrim(nickname)));

-- ---------- 2. 帖子 ----------
create table if not exists public.posts (
  id            bigserial primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  nickname      text not null default '',
  body          text not null,
  status        text not null default 'pending',
  reject_reason text,
  created_at    timestamptz not null default now(),
  reviewed_at   timestamptz
);
alter table public.posts drop constraint if exists posts_status_check;
alter table public.posts add constraint posts_status_check
  check (status in ('pending','approved','rejected','hidden'));
alter table public.posts drop constraint if exists posts_body_len;
alter table public.posts add constraint posts_body_len
  check (char_length(btrim(body)) between 1 and 600);
create index if not exists posts_status_time_idx on public.posts (status, created_at desc);
create index if not exists posts_user_time_idx on public.posts (user_id, created_at desc);

-- ---------- 3. 评论 ----------
create table if not exists public.comments (
  id            bigserial primary key,
  post_id       bigint not null references public.posts(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  nickname      text not null default '',
  body          text not null,
  status        text not null default 'pending',
  reject_reason text,
  created_at    timestamptz not null default now(),
  reviewed_at   timestamptz
);
alter table public.comments drop constraint if exists comments_status_check;
alter table public.comments add constraint comments_status_check
  check (status in ('pending','approved','rejected','hidden'));
alter table public.comments drop constraint if exists comments_body_len;
alter table public.comments add constraint comments_body_len
  check (char_length(btrim(body)) between 1 and 200);
create index if not exists comments_post_idx on public.comments (post_id, status, created_at);
create index if not exists comments_status_time_idx on public.comments (status, created_at);

-- ---------- 4. 预插入触发器 ----------
-- 作用：① 昵称强制取 profiles（防伪造）；② 状态强制 pending（不能自己给自己过审）；
--       ③ 字数与频率限制；④ 记录写死的 created_at。
create or replace function public.pv_guard_post() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  nick text;
  adm  boolean;
  recent int;
  uid  uuid := coalesce(new.user_id, auth.uid());
begin
  if uid is null then
    raise exception '抱歉，请先登录再发帖';
  end if;
  select nickname, coalesce(is_admin, false) into nick, adm
    from public.profiles where id = uid;
  if nick is null then
    raise exception '还没建好资料，请重新登录一次';
  end if;

  if char_length(btrim(coalesce(new.body,''))) < 1 then
    raise exception '正文不能为空';
  end if;
  if char_length(new.body) > 600 then
    raise exception '正文最多 600 字';
  end if;

  select count(*) into recent
    from public.posts
   where user_id = uid and created_at > now() - interval '1 hour';
  if recent >= 5 then
    raise exception '同一账号一小时内最多发 5 条，过一会儿再来';
  end if;

  new.user_id   := uid;
  new.nickname  := nick;
  new.reject_reason := null;
  if adm then
    new.status      := 'approved';   -- 管理员免审
    new.reviewed_at := now();
  else
    new.status      := 'pending';
    new.reviewed_at := null;
  end if;
  new.created_at := now();
  return new;
end $$;

create or replace function public.pv_guard_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  nick text;
  adm  boolean;
  recent int;
  uid  uuid := coalesce(new.user_id, auth.uid());
  pstatus text;
  powner  uuid;
begin
  if uid is null then
    raise exception '抱歉，请先登录再评论';
  end if;
  select nickname, coalesce(is_admin, false) into nick, adm
    from public.profiles where id = uid;
  if nick is null then
    raise exception '还没建好资料，请重新登录一次';
  end if;
  if char_length(btrim(coalesce(new.body,''))) < 1 then
    raise exception '评论不能为空';
  end if;
  if char_length(new.body) > 200 then
    raise exception '评论最多 200 字';
  end if;

  select count(*) into recent
    from public.comments
   where user_id = uid and created_at > now() - interval '1 hour';
  if recent >= 20 then
    raise exception '评论太频繁了，过一会儿再来';
  end if;

  select p.status, p.user_id into pstatus, powner
    from public.posts p where p.id = new.post_id;
  if pstatus is null then
    raise exception '这条留言不存在';
  end if;

  -- 公开帖：人人可评；不公开帖：只有作者本人和管理员能评（私密对话）
  if not (pstatus = 'approved'
          or (pstatus = 'hidden' and (powner = uid or adm))) then
    raise exception '这条留言不在可评论状态';
  end if;

  new.user_id   := uid;
  new.nickname  := nick;
  new.reject_reason := null;
  -- 管理员、以及不公开帖的作者本人 → 免审直接显示；其余人进待审
  if adm or (pstatus = 'hidden' and powner = uid) then
    new.status      := 'approved';
    new.reviewed_at := now();
  else
    new.status      := 'pending';
    new.reviewed_at := null;
  end if;
  new.created_at := now();
  return new;
end $$;

drop trigger if exists trg_pv_guard_post on public.posts;
create trigger trg_pv_guard_post before insert on public.posts
  for each row execute function public.pv_guard_post();

drop trigger if exists trg_pv_guard_comment on public.comments;
create trigger trg_pv_guard_comment before insert on public.comments
  for each row execute function public.pv_guard_comment();

-- ---------- 5. 辅助函数：是不是管理员 ----------
create or replace function public.pv_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;
revoke all on function public.pv_is_admin() from public;
grant execute on function public.pv_is_admin() to anon, authenticated;

-- ---------- 6. 行级权限（RLS） ----------
alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.comments enable row level security;

-- profiles
drop policy if exists profiles_read_self on public.profiles;
create policy profiles_read_self on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.pv_is_admin());

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
  for insert to authenticated
  with check (id = auth.uid() and is_admin = false);

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.pv_is_admin())
  with check (id = auth.uid() or public.pv_is_admin());

-- posts
drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts
  for select using (
    status = 'approved'
    or public.pv_is_admin()
    or (status = 'hidden' and user_id = auth.uid())
  );

drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists posts_update_admin on public.posts;
create policy posts_update_admin on public.posts
  for update to authenticated
  using (public.pv_is_admin()) with check (public.pv_is_admin());

drop policy if exists posts_delete_admin on public.posts;
create policy posts_delete_admin on public.posts
  for delete to authenticated using (public.pv_is_admin());

-- comments
drop policy if exists comments_read on public.comments;
create policy comments_read on public.comments
  for select using (
    public.pv_is_admin()
    or user_id = auth.uid()
    or (status = 'approved' and exists (
          select 1 from public.posts p
           where p.id = comments.post_id and p.status = 'approved'))
    or exists (
          select 1 from public.posts p
           where p.id = comments.post_id and p.status = 'hidden' and p.user_id = auth.uid())
  );

drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists comments_update_admin on public.comments;
create policy comments_update_admin on public.comments
  for update to authenticated
  using (public.pv_is_admin()) with check (public.pv_is_admin());

drop policy if exists comments_delete_admin on public.comments;
create policy comments_delete_admin on public.comments
  for delete to authenticated using (public.pv_is_admin());

-- ---------- 7. 列级授权（anon 只能读，不能写） ----------
grant usage on schema public to anon, authenticated;
grant select on public.posts to anon, authenticated;
grant select on public.comments to anon, authenticated;
grant insert, update, delete on public.posts to authenticated;
grant insert, update, delete on public.comments to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ============================================================
-- 8. 审核员（管理员）怎么设
--    ① 用你想当管理员的名字，在网站 / 留言墙 上正常注册一次（昵称+密码）；
--    ② 回到这里执行：
--         update public.profiles set is_admin = true where nickname = '你的昵称';
--    ③ 到 /admin.html 用同一个昵称+密码登录即可进入审核台。
-- ============================================================

-- 查看当前状态（可选）
-- select nickname, is_admin, created_at from public.profiles order by created_at;
