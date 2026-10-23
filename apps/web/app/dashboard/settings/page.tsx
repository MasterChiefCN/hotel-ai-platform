'use client';
import { PageHeading } from '../../ui';
import { useDashboard } from '../shell';
import AccountSecurity from '../security';
export default function Settings() {
  const { user, refresh } = useDashboard();
  return (
    <section>
      <PageHeading title="账号设置" description="管理个人信息、登录密码与设备会话。" />
      <AccountSecurity user={user} onRefresh={() => void refresh()} />
    </section>
  );
}
