import type { Metadata } from 'next';
import Chrome from './chrome';
import './styles.css';
import './auth.css';
import '@hotel/announcement-ui/styles.css';
export const metadata: Metadata = {
  title: '智宿AI · 酒店智能运营',
  description: '连接 AI 能力，探索更高效的酒店运营与创作。',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" data-scroll-behavior="smooth">
      <body>
        <Chrome>{children}</Chrome>
      </body>
    </html>
  );
}
