import DashboardShell from './shell';
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardShell adminUrl={process.env.ADMIN_ORIGIN}>{children}</DashboardShell>;
}
