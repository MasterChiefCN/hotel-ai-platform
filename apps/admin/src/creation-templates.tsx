import { useState } from 'react';
import { Tabs } from 'antd';
import { PageHeading } from './ui';
import VisualFactory from './visual-factory';
import OperationsAdmin from './operations';
export default function CreationTemplates() {
  const [tab, setTab] = useState('image');
  return (
    <>
      <PageHeading
        title="创作模板"
        description="管理图片与运营场景的表单、风格和提示词发布版本。"
      />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        animated={false}
        items={[
          { key: 'image', label: '图片模板', children: <VisualFactory embedded /> },
          { key: 'operations', label: '运营模板', children: <OperationsAdmin /> },
        ]}
      />
    </>
  );
}
