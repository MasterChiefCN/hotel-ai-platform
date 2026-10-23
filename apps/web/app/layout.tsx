import type { Metadata } from 'next';
import Link from 'next/link';
import './styles.css';
export const metadata: Metadata = {
  title: 'Hotel AI · 酒店智能运营',
  description: '酒店智能运营平台开发基础',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <header>
          <Link href="/" className="brand">
            Hotel AI<span>酒店智能运营</span>
          </Link>
          <nav aria-label="主导航">
            <Link href="/dashboard">个人中心</Link>
            <Link href="/login">登录</Link>
            <Link href="/register">注册</Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer>Hotel AI · 酒店智能运营平台</footer>
      </body>
    </html>
  );
}
