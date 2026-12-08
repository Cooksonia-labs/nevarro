import { z } from 'zod';

export const RegisterPushTokenBody = z.object({
  token: z.string().min(8).max(512),
  platform: z.enum(['ios', 'android']),
});
export type RegisterPushTokenBody = z.infer<typeof RegisterPushTokenBody>;

export const UnregisterPushTokenBody = z.object({
  token: z.string().min(8).max(512),
});
export type UnregisterPushTokenBody = z.infer<typeof UnregisterPushTokenBody>;

export const UpdateNotificationPreferenceBody = z.object({
  notifyOnNewIssues: z.boolean(),
});
export type UpdateNotificationPreferenceBody = z.infer<typeof UpdateNotificationPreferenceBody>;

/** A browser `PushSubscription` serialized to JSON (`subscription.toJSON()`). */
export const WebPushSubscribeBody = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(256),
  }),
});
export type WebPushSubscribeBody = z.infer<typeof WebPushSubscribeBody>;

export const WebPushUnsubscribeBody = z.object({
  endpoint: z.string().url().max(2048),
});
export type WebPushUnsubscribeBody = z.infer<typeof WebPushUnsubscribeBody>;

export interface NotificationPreferenceResponse {
  notifyOnNewIssues: boolean;
}
