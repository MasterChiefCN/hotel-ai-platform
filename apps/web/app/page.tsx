import Link from 'next/link';
export default function Home() {
  return (
    <section className="hero">
      <p className="eyebrow">为酒店管理者与从业者打造</p>
      <h1>
        让每一家酒店
        <br />
        拥有智能运营助手。
      </h1>
      <p className="intro">从 OTA 运营到营销策划，将酒店经验与 AI 能力连接起来。</p>
      <div className="actions">
        <Link className="button" href="/register">
          创建账号
        </Link>
        <Link className="secondary" href="/login">
          已有账号，去登录 →
        </Link>
      </div>
      <aside>账号、工作空间与酒店成员管理已开放；OTA 运营和营销工具将逐步接入。</aside>
    </section>
  );
}
