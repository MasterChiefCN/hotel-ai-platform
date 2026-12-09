import { z } from 'zod';

const arkError = z.object({ code: z.string(), message: z.string().optional().catch(undefined) });

// Only these fixed codes enter task records. Upstream messages can contain private inputs.
const codes = new Map<string, string>([
  ['SensitiveContentDetected', 'VIDEO_INPUT_TEXT_REVIEW'],
  ['SensitiveContentDetected.SevereViolation', 'VIDEO_INPUT_TEXT_REVIEW'],
  ['SensitiveContentDetected.Violence', 'VIDEO_INPUT_TEXT_VIOLENCE'],
  ['InputTextSensitiveContentDetected', 'VIDEO_INPUT_TEXT_REVIEW'],
  ['InputTextRiskDetection', 'VIDEO_INPUT_TEXT_REVIEW'],
  ['InputTextSensitiveContentDetected.PolicyViolation', 'VIDEO_INPUT_TEXT_COPYRIGHT'],
  ['InputImageSensitiveContentDetected', 'VIDEO_INPUT_IMAGE_REVIEW'],
  ['InputImageRiskDetection', 'VIDEO_INPUT_IMAGE_REVIEW'],
  ['InputImageSensitiveContentDetected.PrivacyInformation', 'VIDEO_INPUT_IMAGE_PORTRAIT'],
  ['InputImageSensitiveContentDetected.PolicyViolation', 'VIDEO_INPUT_IMAGE_COPYRIGHT'],
  ['OutputVideoSensitiveContentDetected', 'VIDEO_OUTPUT_REVIEW'],
  ['OutputVideoSensitiveContentDetected.PolicyViolation', 'VIDEO_OUTPUT_COPYRIGHT'],
  ['OutputAudioSensitiveContentDetected', 'VIDEO_AUDIO_REVIEW'],
  ['OutputAudioSensitiveContentDetected.PolicyViolation', 'VIDEO_AUDIO_COPYRIGHT'],
  ['ContentSecurityDetectionError', 'VIDEO_REVIEW_UNAVAILABLE'],
  ['SpeechContentNotSpecifiedByPrompt', 'VIDEO_SCRIPT_MISSING'],
  ['InvalidImageURL.EmptyURL', 'VIDEO_IMAGE_UNAVAILABLE'],
  ['InvalidImageURL.InvalidFormat', 'VIDEO_IMAGE_FORMAT'],
  ['InvalidParameter.TosURLInvalid', 'VIDEO_IMAGE_UNAVAILABLE'],
  ['InvalidParameter.FormatUnsupported', 'VIDEO_IMAGE_FORMAT'],
  ['InvalidParameter.FileSizeTooLarge', 'VIDEO_IMAGE_SIZE'],
  ['InvalidParameter.TaskTypeMismatch', 'VIDEO_TASK_TYPE_MISMATCH'],
  ['InvalidParameter.TaskTypeConstraint', 'VIDEO_TASK_SETTINGS'],
  ['InvalidParameter.UnsupportedParameter', 'VIDEO_TASK_SETTINGS'],
  ['AuthenticationError', 'VIDEO_CONFIGURATION_ERROR'],
  ['InvalidAccountStatus', 'VIDEO_CONFIGURATION_ERROR'],
  ['AccessDenied', 'VIDEO_CONFIGURATION_ERROR'],
  ['AccountOverdueError', 'VIDEO_CONFIGURATION_ERROR'],
  ['InvalidEndpoint.ClosedEndpoint', 'VIDEO_CONFIGURATION_ERROR'],
  ['OperationDenied.ServiceNotOpen', 'VIDEO_CONFIGURATION_ERROR'],
  ['OperationDenied.ServiceOverdue', 'VIDEO_CONFIGURATION_ERROR'],
  ['InvalidEndpointOrModel.NotFound', 'VIDEO_CONFIGURATION_ERROR'],
  ['InvalidEndpointOrModel.ModelIDAccessDisabled', 'VIDEO_CONFIGURATION_ERROR'],
  ['ModelNotOpen', 'VIDEO_CONFIGURATION_ERROR'],
  ['SetLimitExceeded', 'VIDEO_SERVICE_QUOTA'],
  ['AccountQuotaExceeded', 'VIDEO_SERVICE_QUOTA'],
  ['ModelAccountTpdRateLimitExceeded', 'VIDEO_DAILY_QUOTA'],
  ['ModelAccountConcurrentRequestsLimitExceeded', 'VIDEO_RATE_LIMITED'],
  ['AccountRateLimitExceeded', 'VIDEO_RATE_LIMITED'],
  ['RequestBurstTooFast', 'VIDEO_RATE_LIMITED'],
  ['ServerOverloaded', 'VIDEO_SERVICE_BUSY'],
  ['InternalServiceError', 'VIDEO_SERVICE_UNAVAILABLE'],
  ['ModelLoading', 'VIDEO_SERVICE_UNAVAILABLE'],
  ['NoAvailableService', 'VIDEO_SERVICE_UNAVAILABLE'],
  ['ServiceConnectionRefused', 'VIDEO_SERVICE_UNAVAILABLE'],
]);

export function arkVideoErrorCode(value: unknown): string | undefined {
  const parsed = arkError.safeParse(value);
  if (!parsed.success) return undefined;
  const { code, message } = parsed.data;
  if (code === 'QuotaExceeded') {
    if (message?.startsWith('The request has exceeded the quota.')) return 'VIDEO_QUEUE_FULL';
    if (message?.includes('has exhausted its free trial quota')) return 'VIDEO_SERVICE_QUOTA';
    return 'VIDEO_TEMPORARY_LIMIT';
  }
  if (/^(RateLimitExceeded\.|\w+RateLimitExceeded$)/.test(code)) return 'VIDEO_RATE_LIMITED';
  if (/^InvalidParameter\.(?:Width|Height|PixelCount|AspectRatio)Too(?:Small|Large)$/.test(code))
    return 'VIDEO_IMAGE_DIMENSIONS';
  return (
    codes.get(code) ??
    (/^(?:MissingParameter|InvalidParameter)(?:\.|$)/.test(code)
      ? 'VIDEO_INVALID_SETTINGS'
      : undefined)
  );
}

export function arkVideoHttpErrorCode(body: Buffer): string | undefined {
  try {
    return arkVideoErrorCode(JSON.parse(body.toString('utf8'))?.error);
  } catch {
    return undefined;
  }
}
