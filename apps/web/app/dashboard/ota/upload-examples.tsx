'use client';
import { useState } from 'react';
import { otaPlatforms, type OtaForm } from '../../../../../packages/contracts/src/ota';
import Modal from '../../modal';
import { Icon } from '../../ui';

const examples = {
  ctrip: { width: 1498, height: 190 },
  meituan: { width: 1212, height: 226 },
  douyin: { width: 2448, height: 310 },
  feizhu: { width: 1342, height: 310 },
};

export default function ReviewUploadExamples({ platform }: { platform: OtaForm['platform'] }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(platform);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <>
      <div className="ota-upload-examples">
        <div className="ota-upload-examples-copy">
          <strong>图片上传示例 · {otaPlatforms[platform]}规范</strong>
          <p>上传包含评分、评价文字和时间的截图，便于AI分析（个人信息可先打码）。</p>
        </div>
        <button
          type="button"
          className="ota-mini-btn ota-example-trigger"
          onClick={() => {
            setSelected(platform);
            setZoom(false);
            setFailed(false);
            setOpen(true);
          }}
        >
          <Icon name="image" size={16} />
          查看示例
        </button>
      </div>
      {open && (
        <Modal
          title="差评截图上传示例"
          className="ota-example-modal"
          onClose={() => setOpen(false)}
        >
          <h2>差评截图上传示例</h2>
          <p className="muted">保留评分、完整评价和时间；姓名、订单号等个人信息可先打码。</p>
          <div className="ota-example-platforms" aria-label="示例平台">
            {Object.entries(otaPlatforms).map(([id, name]) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === selected}
                onClick={() => {
                  setSelected(id as OtaForm['platform']);
                  setZoom(false);
                  setFailed(false);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="ota-example-toolbar">
            <strong>{otaPlatforms[selected]}示例</strong>
            <button
              type="button"
              className="text-button"
              aria-pressed={zoom}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? '适应窗口' : '放大查看'}
            </button>
          </div>
          {failed ? (
            <p role="alert">示例图片加载失败，请关闭后重新打开。</p>
          ) : (
            <div
              className={'ota-example-image' + (zoom ? ' zoom' : '')}
              tabIndex={0}
              aria-label="示例图片，可滚动查看"
            >
              {/* 平台静态示例保持原始尺寸，放大时可滚动查看。 */}
              <img
                key={selected}
                src={'/ota/examples/' + selected + '.png'}
                alt={otaPlatforms[selected] + '差评截图示例'}
                width={examples[selected].width}
                height={examples[selected].height}
                onError={() => setFailed(true)}
              />
            </div>
          )}
          <p className="muted ota-example-caption">
            示例仅供了解截图范围。关闭后上传本次需要处理的真实评价。
          </p>
        </Modal>
      )}
    </>
  );
}
