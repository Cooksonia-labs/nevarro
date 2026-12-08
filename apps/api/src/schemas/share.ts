import { z } from 'zod';
import {
  DEFAULT_SHARE_EXPIRY_DAYS,
  MAX_EXPIRY_DAYS,
  MIN_EXPIRY_DAYS,
} from '../services/share-service.js';

export const CreateShareBody = z.object({
  issueId: z.string().min(1).max(64),
  expiryDays: z.number().int().min(MIN_EXPIRY_DAYS).max(MAX_EXPIRY_DAYS).optional(),
});
export type CreateShareBody = z.infer<typeof CreateShareBody>;

export const ShareTokenParams = z.object({
  token: z
    .string()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
});
export type ShareTokenParams = z.infer<typeof ShareTokenParams>;

export const ShareImageQuery = z.object({
  u: z.string().min(1).max(2048),
});
export type ShareImageQuery = z.infer<typeof ShareImageQuery>;

export const EmailShareBody = z.object({
  recipientEmail: z.string().email().max(254),
  personalNote: z.string().max(2_000).optional(),
});
export type EmailShareBody = z.infer<typeof EmailShareBody>;

export interface CreateShareResponse {
  token: string;
  url: string;
  expiresAt: string;
  viewCount: number;
  expiryDays: number;
}

export interface PublicShareResponse {
  subject: string;
  receivedAt: string;
  sender: {
    fromName: string;
    fromEmail: string;
    domain: string;
  };
  htmlBody: string;
  viewCount: number;
}

export const DEFAULT_EXPIRY_DAYS = DEFAULT_SHARE_EXPIRY_DAYS;
