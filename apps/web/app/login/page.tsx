import Link from 'next/link';
export default function Login() {
  return (
    <section className="auth">
      <p className="eyebrow">欢迎回来</p>
      <h1>登录 Hotel AI</h1>
      <p role="status">账号服务正在开发，暂未开放登录。</p>
      <form>
        <label>
          邮箱
          <input type="email" autoComplete="email" placeholder="you@example.com" disabled />
        </label>
        <label>
          密码
          <input type="password" autoComplete="current-password" disabled />
        </label>
        <button disabled type="submit">
          登录（即将开放）
        </button>
      </form>
      <Link href="/register">还没有账号？前往注册</Link>
    </section>
  );
}
