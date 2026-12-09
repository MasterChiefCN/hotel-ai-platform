import type { VideoTaskView } from '../../../../../../packages/contracts/src/video-tools';

const messages: Readonly<Record<string, string>> = {
  VIDEO_INPUT_IMAGE_REVIEW: '参考图未通过内容审核。请更换参考图后再试。',
  VIDEO_INPUT_IMAGE_PORTRAIT: '参考图可能包含真人肖像。请换一张没有可识别真人的图片后再试。',
  VIDEO_INPUT_IMAGE_COPYRIGHT: '参考图可能涉及版权限制。请尝试更换参考图后重新生成。',
  VIDEO_REVIEW_UNAVAILABLE: '内容审核服务暂时不可用。请稍后再试。',
  VIDEO_IMAGE_UNAVAILABLE: '参考图暂时无法读取。请重新上传后再试。',
  VIDEO_IMAGE_FORMAT: '这张参考图的文件格式无法读取。请换一张其他格式的图片后再试。',
  VIDEO_IMAGE_SIZE: '参考图文件太大。请压缩图片或更换参考图后再试。',
  VIDEO_IMAGE_DIMENSIONS: '参考图的尺寸或宽高比超出支持范围。请更换参考图后再试。',
  REQUEST_TOO_LARGE: '这次提交的参考图总大小超出限制。请压缩图片后再试。',
  VIDEO_TASK_SETTINGS: '当前创作方式不支持这组设置。请调整视频时长或画幅后再试。',
  VIDEO_INVALID_SETTINGS: '本次创作设置未通过校验。请检查参考图、视频时长和画幅后再试。',
  VIDEO_QUEUE_FULL: '视频生成队列已满。请稍后再提交。',
  VIDEO_RATE_LIMITED: '当前视频任务较多。请等已有任务完成或稍后再试。',
  HTTP_429: '视频生成服务当前繁忙。请稍后再试。',
  VIDEO_SERVICE_BUSY: '视频生成服务当前繁忙。请稍后再试。',
  VIDEO_TEMPORARY_LIMIT: '视频服务暂时无法接收新任务。请稍后再试，若仍失败请联系平台。',
  VIDEO_DAILY_QUOTA: '当天的视频生成额度已用完。请等额度恢复后再试。',
  VIDEO_SERVICE_QUOTA: '平台的视频生成额度已达上限。请联系平台处理。',
  VIDEO_SERVICE_UNAVAILABLE: '视频生成服务暂时异常。请稍后再试。',
  VIDEO_CONFIGURATION_ERROR: '视频生成服务暂不可用。请联系平台处理。',
  UNSAFE_URL: '视频生成服务暂不可用。请联系平台处理。',
  REDIRECT_BLOCKED: '视频生成服务暂不可用。请联系平台处理。',
  HTTP_401: '视频生成服务暂不可用。请联系平台处理。',
  HTTP_403: '视频生成服务暂不可用。请联系平台处理。',
  VIDEO_TASK_TIMEOUT: '本次任务等待超时。请稍后重新生成。',
  VIDEO_STORAGE_ERROR: '成片暂时无法保存到素材库。请稍后再试。',
  INVALID_VIDEO_RESULT: '本次生成的视频暂时无法使用。请稍后再试。',
  VIDEO_DOWNLOAD_UNAVAILABLE: '成片暂时无法保存到素材库。请联系平台处理。',
};

export const submissionUnconfirmed = '暂未收到提交结果，请先到创作记录查看。';
export const submissionFailed = '本次任务未提交成功，请重试。';
export const statusUnavailable = '暂时无法获取进度，请稍后刷新这条任务。';

export function videoFailure(task: VideoTaskView): {
  title: string;
  message: string;
  showTaskId?: boolean;
} {
  const fallback = {
    title: '生成失败',
    message: '本次视频未能生成。若再次失败，请联系平台并提供任务编号。',
    showTaskId: true,
  };
  const code = task.errorCode;
  switch (code) {
    case 'VIDEO_SUBMISSION_UNCONFIRMED':
      return {
        title: '提交结果待确认',
        message: '暂时无法确认视频服务是否已接单。若需核对，请联系平台并提供任务编号。',
        showTaskId: true,
      };
    case 'VIDEO_SUBMISSION_FAILED':
      return { title: '提交失败', message: submissionFailed };
    case 'VIDEO_STATUS_UNAVAILABLE':
      return {
        title: '未能获取视频结果',
        message: '本次任务的结果暂未确认。请联系平台并提供任务编号。',
        showTaskId: true,
      };
    case 'VIDEO_TASK_CANCELLED':
      return { title: '任务已取消', message: '本次视频任务已取消。' };
    case 'VIDEO_INPUT_TEXT_REVIEW':
    case 'VIDEO_INPUT_TEXT_VIOLENCE':
    case 'VIDEO_INPUT_TEXT_COPYRIGHT':
    case 'VIDEO_SCRIPT_MISSING': {
      if (task.tool !== 'prompt')
        return { title: '生成失败', message: '当前创作模板未能通过校验。请联系平台处理。' };
      const textMessages = {
        VIDEO_INPUT_TEXT_REVIEW: '提示词未通过内容审核。请调整描述后再试。',
        VIDEO_INPUT_TEXT_VIOLENCE: '提示词可能含有暴力内容。请删改相关描述后再试。',
        VIDEO_INPUT_TEXT_COPYRIGHT: '提示词可能涉及版权限制。请调整相关描述后再试。',
        VIDEO_SCRIPT_MISSING: '请在提示词里写出需要朗读的完整台词，再试一次。',
      };
      return { title: '生成失败', message: textMessages[code] };
    }
    case 'VIDEO_OUTPUT_COPYRIGHT':
    case 'VIDEO_OUTPUT_REVIEW':
    case 'VIDEO_AUDIO_COPYRIGHT':
    case 'VIDEO_AUDIO_REVIEW': {
      const reasons = {
        VIDEO_OUTPUT_COPYRIGHT: '生成的视频可能涉及版权限制。',
        VIDEO_OUTPUT_REVIEW: '生成的视频未通过内容审核。',
        VIDEO_AUDIO_COPYRIGHT: '生成的音频可能涉及版权限制。',
        VIDEO_AUDIO_REVIEW: '生成的音频未通过内容审核。',
      };
      const action =
        task.tool !== 'prompt'
          ? '请尝试更换参考图后重新生成。'
          : task.source === 'text'
            ? '请尝试修改提示词后重新生成。'
            : '请尝试修改提示词或更换参考图，再重新生成。';
      return { title: '生成失败', message: reasons[code] + action };
    }
    case 'VIDEO_TASK_TYPE_MISMATCH':
      return {
        title: '生成失败',
        message:
          task.tool === 'prompt'
            ? '提示词和当前创作方式不匹配。请检查描述和参考素材后再试。'
            : '创作要求和当前视频工具不匹配。请调整创作设置后再试。',
      };
    default:
      return code && Object.hasOwn(messages, code)
        ? { title: '生成失败', message: messages[code]! }
        : fallback;
  }
}
