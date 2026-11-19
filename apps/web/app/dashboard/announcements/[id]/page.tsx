import '../styles.css';
import AnnouncementDetail from '../detail';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AnnouncementDetail id={id} />;
}
