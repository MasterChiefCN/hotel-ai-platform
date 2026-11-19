import {
  listingSections,
  type ListingForm,
  type ListingOptimizationField,
} from '../../../../../packages/contracts/src/ota';

export default function ListingAdvice({
  listing,
  original,
  field,
  disabled,
  onApply,
}: {
  listing: ListingForm;
  original?: ListingForm;
  field?: ListingOptimizationField | null;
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
      <h3>AI文案建议</h3>
      <p className="ota-help">本次优化：{scope}</p>
      {(!field || field === 'title') && (
        <>
          <p>原标题：{original?.title}</p>
          <p>建议标题：{listing.title}</p>
        </>
      )}
      {(!field || field === 'description') && (
        <section aria-label="酒店介绍优化建议">
          <h4>酒店介绍</h4>
          <p>{listing.description}</p>
        </section>
      )}
      {sections.map((section) => (
        <section key={section.type} aria-label={listingSections[section.type] + '优化建议'}>
          <h4>{section.title || listingSections[section.type]}</h4>
          <p>{section.description || '暂无描述建议'}</p>
          {section.highlights.length ? (
            <ul aria-label={listingSections[section.type] + '卖点'}>
              {section.highlights.map((highlight, index) => (
                <li key={index}>{highlight}</li>
              ))}
            </ul>
          ) : (
            <p className="ota-help">暂无卖点建议</p>
          )}
        </section>
      ))}
      <button className="secondary-button" disabled={disabled} onClick={onApply}>
        {field ? '采用' + scope + '建议' : '采用到编辑区'}
      </button>
    </div>
  );
}
