import Link from 'next/link';
export default function Register() {
  return (
    <section className="auth">
      <p className="eyebrow">开始你的智能运营之旅</p>
      <h1>创建 Hotel AI 账号</h1>
      <p role="status">注册功能将在账号模块完成后开放。</p>
      <form>
        <label>
          邮箱
          <input type="email" autoComplete="email" placeholder="you@example.com" disabled />
        </label>
        <label>
          密码
          <input type="password" autoComplete="new-password" disabled />
        </label>
        <button disabled type="submit">
          注册（即将开放）
        </button>
      </form>
      <Link href="/login">已有账号？前往登录</Link>
    </section>
  );
}
