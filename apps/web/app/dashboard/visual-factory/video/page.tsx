import { redirect } from 'next/navigation';
import { videoWorkspaceHref } from '../paths';

export default async function LegacyVideoRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const view: NonNullable<Parameters<typeof videoWorkspaceHref>[0]> = {};
  for (const key of ['tool', 'history', 'job', 'material'] as const) {
    if (typeof query[key] === 'string') view[key] = query[key];
  }
  redirect(videoWorkspaceHref(view));
}
