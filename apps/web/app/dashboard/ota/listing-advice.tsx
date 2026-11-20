import {
  listingSections,
  type ListingForm,
  type ListingOptimizationField,
} from '../../../../../packages/contracts/src/ota';
import { Icon } from '../../ui';

export default function ListingAdvice({
  listing,
  original,
  field,
  applied = false,
  disabled,
  onApply,
}: {
  listing: ListingForm;
  original?: ListingForm;
  field?: ListingOptimizationField | null;
  applied?: boolean;
  disabled: boolean;
  onApply: () => void;
}) {
  const scope =
    field === 'title'
      ? '酒店标题'
      : field === 'description'
        ? '酒店介绍'
        : field
          ? listingSections[field]
          : '整页内容';
  const sections = field
    ? listing.sections.filter((section) => section.type === field)
    : listing.sections;

  return (
    <div className="ota-optimized">
      <div className="ota-optimized-head">
        <h3>AI文案建议</h3>
        <span className="ota-help ota-advice-scope">本次优化：{scope}</span>
      </div>

      {(!field || field === 'title') && (
        <div className="ota-advice-card">
          <p className="ota-advice-old">原标题：{original?.title}</p>
          <p className="ota-advice-new">建议标题：{listing.title}</p>
        </div>
      )}

      {(!field || field === 'description') && (
        <section className="ota-advice-card" aria-label="酒店介绍优化建议">
          <h4>酒店介绍</h4>
          <p>{listing.description}</p>
        </section>
      )}

      {sections.map((section) => (
        <section
          className="ota-advice-card"
          key={section.type}
          aria-label={listingSections[section.type] + '优化建议'}
        >
          <h4>{section.title || listingSections[section.type]}</h4>
          <p>{section.description || '暂无描述建议'}</p>
          {section.highlights.length ? (
            <ul
              className="ota-advice-highlights"
              aria-label={listingSections[section.type] + '卖点'}
            >
              {section.highlights.map((highlight, index) => (
                <li key={index}>{highlight}</li>
              ))}
            </ul>
          ) : (
            <p className="ota-help">暂无卖点建议</p>
          )}
        </section>
      ))}

      <div className="ota-advice-footer">
        <span className="ota-help">
          {applied
            ? '已采用并自动保存至编辑区，可直接点击“生成排版”'
            : '一键采用并自动保存对应文案，保留当前选图、模块启用与长图风格'}
        </span>
        {applied ? (
          <span className="ota-advice-applied" role="status">
            <Icon name="check" size={14} />
            已采用并保存
          </span>
        ) : (
          <button type="button" className="secondary-button" disabled={disabled} onClick={onApply}>
            {field ? '采用' + scope + '建议' : '采用到编辑区'}
          </button>
        )}
      </div>
    </div>
  );
}
