-- ============================================================
-- psychovibe 留言墙 · 管理员能力升级（幂等，可重复执行）
--   ① 管理员发的留言/评论免审，直接公开
--   ② 审核时可以把留言设为「不公开（hidden）」：只有作者本人和管理员能看到
--      —— 作者仍能看、能评论，管理员可在下面评论，形成一对一的私下对话
--   ③ 配套的读取权限：作者能看到自己的 hidden 留言；管理员本来就能看全部
-- 用法：Supabase → SQL Editor → New query → 整段粘贴 → Run
-- ============================================================

-- ---------- 1. 发帖触发器：管理员免审 ----------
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

-- ---------- 2. 评论触发器：管理员免审 + 不公开帖的私密对话 ----------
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

-- ---------- 3. 读取权限：作者能看到自己「不公开」的留言 ----------
drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts
  for select using (
    status = 'approved'
    or public.pv_is_admin()
    or (status = 'hidden' and user_id = auth.uid())
  );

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
