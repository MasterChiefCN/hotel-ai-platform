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
      </div>
      <div className="operation-outline-canvas">
        <div className="operation-outline-sheet">
          <div className="operation-outline-meta">
            <BrandMark size={24} />
            <span className="operation-outline-scene">{template?.name ?? '内容方案'}</span>
          </div>
          <h3>{topic.trim() || '从你的创作主题开始'}</h3>
          <p>以下为模板章节，尚未生成内容。</p>
          <ol>
            {template?.sections.map((section, index) => (
              <li key={index}>
                <span className="operation-outline-index">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <strong>{section}</strong>
                <Icon name="document" size={15} />
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="operation-outline-note">
        <Icon name="edit" size={16} />
        <p>生成后可以免费手动编辑，也可以基于任意版本继续调整。</p>
      </div>
    </div>
  );
}
