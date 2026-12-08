import { z } from 'zod';

const DAY_OF_WEEK = z.number().int().min(0).max(6);

export const UpdateDigestPreferenceBody = z
  .object({
    enabled: z.boolean().optional(),
    sendHour: z.number().int().min(0).max(23).optional(),
    sendMinute: z.number().int().min(0).max(59).optional(),
    timezone: z.string().min(1).max(64).optional(),
    daysOfWeek: z.array(DAY_OF_WEEK).min(1).max(7).optional(),
    topFiveOnly: z.boolean().optional(),
    includeReadingTime: z.boolean().optional(),
    includeRecommendations: z.boolean().optional(),
    savedWeeklyEnabled: z.boolean().optional(),
    savedWeeklyDay: DAY_OF_WEEK.optional(),
    /**
     * `WHEN_READY` fires the daily digest as soon as the day's expected
     * editions land, or at the deadline below, whichever comes first.
     *
     * Switching modes needs no watermark stamp of the kind
     * `savedWeeklyEnabled` requires: both paths compare against the start of
     * the reader's local day, so a reader who already had today's digest
     * cannot be sent a second one by changing this.
     */
    dailyMode: z.enum(['FIXED', 'WHEN_READY']).optional(),
    dailyDeadlineHour: z.number().int().min(0).max(23).optional(),
    dailyDeadlineMinute: z.number().int().min(0).max(59).optional(),
  })
  .strict();
export type UpdateDigestPreferenceBody = z.infer<typeof UpdateDigestPreferenceBody>;

export interface DigestPreferenceResponse {
  enabled: boolean;
  sendHour: number;
  sendMinute: number;
  timezone: string;
  daysOfWeek: number[];
  topFiveOnly: boolean;
  includeReadingTime: boolean;
  includeRecommendations: boolean;
  nextSendAt: string | null;
  /** Weekly saved-issues email — a separate send sharing this row's clock. */
  savedWeeklyEnabled: boolean;
  savedWeeklyDay: number;
  savedWeeklyNextSendAt: string | null;
  /** How the daily digest picks its moment. */
  dailyMode: 'FIXED' | 'WHEN_READY';
  dailyDeadlineHour: number;
  dailyDeadlineMinute: number;
}

export interface DigestPreviewResponse {
  html: string;
  text: string;
  props: {
    digestDate: string;
    unreadCount: number;
    issueCount: number;
    recommendationCount: number;
  };
}

export interface SavedDigestPreviewResponse {
  html: string;
  text: string;
  props: {
    windowLabel: string;
    issueCount: number;
    totalReadSeconds: number;
  };
}
