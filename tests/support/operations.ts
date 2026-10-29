import type { OperationOutput } from '../../packages/contracts/src/operations';
export function operationFixture(storyboard = false, marketing = true): OperationOutput {
  return {
    title: '酒店营销方案',
    sections: [
      {
        heading: '创作正文',
        body: '围绕用户提供的真实房型与早餐信息，介绍酒店周末体验。未提供的活动权益需另行确认。',
      },
    ],
    timeline: marketing ? [{ timing: '预热期', action: '展示实际房型及套餐信息' }] : [],
    shots: storyboard
      ? [
          {
            duration: '0–3秒',
            visual: '展示真实客房',
            narration: '这个周末，把节奏放慢一点。',
            advice: '使用自然光拍摄',
          },
        ]
      : [],
    imageSuggestions: ['使用真实客房照片制作简洁封面'],
  };
}
