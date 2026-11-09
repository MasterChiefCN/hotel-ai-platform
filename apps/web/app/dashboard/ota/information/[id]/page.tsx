import OtaInformationPage from '../../information';
import '../../styles.css';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OtaInformationPage id={id} />;
}
