'use client';
import Link from 'next/link';
import type { OperationOutput } from '../../../../../packages/contracts/src/operations';
import { Icon } from '../../ui';
export default function OperationContent({
  output,
  revisionId,
  editing,
  onChange,
  onCopy,
}: {
  output: OperationOutput;
  revisionId: string;
  editing: boolean;
  onChange(output: OperationOutput): void;
  onCopy(text: string): void;
}) {
  return (
    <div className="operation-content">
      {editing ? (
        <label>
          作品标题
          <input
            maxLength={120}
            value={output.title}
            onChange={(e) => onChange({ ...output, title: e.target.value })}
          />
        </label>
      ) : (
        <h2>{output.title}</h2>
      )}
      {!editing && (
        <nav className="operation-content-nav" aria-label="内容章节">
          {output.sections.map((section, index) => (
            <a key={index} href={`#operation-${revisionId}-section-${index}`}>
              {section.heading}
            </a>
          ))}
          {output.timeline.length > 0 && <a href={`#operation-${revisionId}-timeline`}>推广节奏</a>}
          {output.shots.length > 0 && <a href={`#operation-${revisionId}-shots`}>拍摄分镜</a>}
          {output.imageSuggestions.length > 0 && (
            <a href={`#operation-${revisionId}-images`}>配图建议</a>
          )}
        </nav>
      )}
      {output.sections.map((section, i) => (
        <section key={i} className="operation-section" id={`operation-${revisionId}-section-${i}`}>
          {editing ? (
            <>
              <label>
                第 {i + 1} 段标题
                <input
                  aria-label={`第 ${i + 1} 段标题`}
                  maxLength={80}
                  value={section.heading}
                  onChange={(e) =>
                    onChange({
                      ...output,
                      sections: output.sections.map((s, n) =>
                        n === i ? { ...s, heading: e.target.value } : s,
                      ),
                    })
                  }
                />
              </label>
              <label>
                第 {i + 1} 段正文
                <textarea
                  aria-label={`第 ${i + 1} 段正文`}
                  rows={7}
                  maxLength={20000}
                  value={section.body}
                  onChange={(e) =>
                    onChange({
                      ...output,
                      sections: output.sections.map((s, n) =>
                        n === i ? { ...s, body: e.target.value } : s,
                      ),
                    })
                  }
                />
              </label>
            </>
          ) : (
            <>
              <div className="operation-section-heading">
                <h3>{section.heading}</h3>
                <button
                  type="button"
                  className="operation-copy-btn"
                  onClick={() => onCopy(section.body)}
                >
                  <Icon name="copy" size={13} />
                  复制本段
                </button>
              </div>
              <p>{section.body}</p>
            </>
          )}
        </section>
      ))}
      {output.timeline.length > 0 && (
        <section id={`operation-${revisionId}-timeline`}>
          <h3>推广节奏</h3>
          <div className="operation-table">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>安排</th>
                </tr>
              </thead>
              <tbody>
                {output.timeline.map((r, i) => (
                  <tr key={i}>
                    <td>
                      {editing ? (
                        <input
                          aria-label={`节奏 ${i + 1} 时间`}
                          value={r.timing}
                          maxLength={80}
                          onChange={(e) =>
                            onChange({
                              ...output,
                              timeline: output.timeline.map((r, n) =>
                                n === i ? { ...r, timing: e.target.value } : r,
                              ),
                            })
                          }
                        />
                      ) : (
                        r.timing
                      )}
                    </td>
                    <td>
                      {editing ? (
                        <textarea
                          aria-label={`节奏 ${i + 1} 安排`}
                          value={r.action}
                          maxLength={2000}
                          onChange={(e) =>
                            onChange({
                              ...output,
                              timeline: output.timeline.map((r, n) =>
                                n === i ? { ...r, action: e.target.value } : r,
                              ),
                            })
                          }
                        />
                      ) : (
                        r.action
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {output.shots.length > 0 && (
        <section id={`operation-${revisionId}-shots`}>
          <h3>拍摄分镜</h3>
          <div className="operation-table operation-shots">
            <table>
              <thead>
                <tr>
                  <th>镜头</th>
                  <th>时长</th>
                  <th>画面</th>
                  <th>口播</th>
                  <th>拍摄建议</th>
                </tr>
              </thead>
              <tbody>
                {output.shots.map((r, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    {(['duration', 'visual', 'narration', 'advice'] as const).map((key) => (
                      <td key={key}>
                        {editing ? (
                          <textarea
                            aria-label={`镜头 ${i + 1} ${key}`}
                            value={r[key]}
                            maxLength={key === 'duration' ? 40 : key === 'advice' ? 1000 : 2000}
                            onChange={(e) =>
                              onChange({
                                ...output,
                                shots: output.shots.map((r, n) =>
                                  n === i ? { ...r, [key]: e.target.value } : r,
                                ),
                              })
                            }
                          />
                        ) : (
                          r[key]
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {output.imageSuggestions.length > 0 && (
        <section className="operation-image-ideas" id={`operation-${revisionId}-images`}>
          <h3>配图建议</h3>
          {output.imageSuggestions.map((s, i) => (
            <div className="operation-image-idea" key={i}>
              {editing ? (
                <textarea
                  aria-label={`配图建议 ${i + 1}`}
                  value={s}
                  maxLength={1000}
                  onChange={(e) =>
                    onChange({
                      ...output,
                      imageSuggestions: output.imageSuggestions.map((s, n) =>
                        n === i ? e.target.value : s,
                      ),
                    })
                  }
                />
              ) : (
                <>
                  <p>{s}</p>
                  <Link
                    className="operation-image-action"
                    href={`/dashboard/visual-factory?operation=${encodeURIComponent(revisionId)}&idea=${i}`}
                  >
                    去制作配图 →
                  </Link>
                </>
              )}
            </div>
          ))}
        </section>
      )}
      {!editing && output.imageSuggestions.length === 0 && (
        <Link
          className="button outline operation-cover-link"
          href={`/dashboard/visual-factory?operation=${encodeURIComponent(revisionId)}`}
        >
          去视图工厂制作封面 →
        </Link>
      )}
    </div>
  );
}
