import type { OperationTemplate } from '../../../../../packages/contracts/src/operations';
import { BrandMark, Icon } from '../../ui';

export default function OperationOutline({
  template,
  topic,
}: {
  template?: OperationTemplate;
  topic: string;
}) {
  return (
    <div className="operation-outline panel">
      <div className="operation-panel-heading">
        <div>
          <span className="operation-eyebrow">内容结构</span>
          <h2>你将得到什么</h2>
        </div>
        <span className="operation-badge">结构预览</span>
      </div>
      <div className="operation-outline-sheet">
        <BrandMark size={30} />
        <span className="operation-eyebrow">{template?.name ?? '内容方案'}</span>
        <h3>{topic.trim() || '从你的创作主题开始'}</h3>
        <p>以下为模板章节，尚未生成内容。</p>
        <ol>
          {template?.sections.map((section, index) => (
            <li key={index}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <strong>{section}</strong>
              <Icon name="document" size={16} />
            </li>
          ))}
        </ol>
      </div>
      <div className="operation-outline-note">
        <Icon name="edit" size={18} />
        <p>生成后可以免费手动编辑，也可以基于任意版本继续调整。</p>
      </div>
    </div>
  );
}
