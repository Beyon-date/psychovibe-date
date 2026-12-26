/* 留言墙配置：填好下面两项，留言墙才会出现。
 * 1) 在 https://supabase.com 新建一个项目（免费）
 * 2) 把 supabase/schema.sql 全文粘到 SQL Editor 里 Run
 * 3) 到 Project Settings → API，复制 Project URL 和 anon public key 填到下面
 * 4) 到 Authentication → Providers → Email，把 "Confirm email" 关掉
 * 没填的情况：页面照常打开，留言墙位置只显示一行“暂时没开通”。
 */
window.PV_CONFIG = {
  supabaseUrl: '',      /* 形如 https://abcdefghijkl.supabase.co */
  supabaseAnonKey: ''   /* 形如 eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9... */
};
