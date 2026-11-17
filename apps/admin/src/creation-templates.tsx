import { PageHeading } from './ui';
import VisualFactory from './visual-factory';
export default function CreationTemplates() {
  return (
    <>
      <PageHeading title="创作模板" description="管理图片场景的表单、风格和提示词发布版本。" />
      <VisualFactory embedded />
    </>
  );
}
