import { z } from 'zod';
import { ONBOARDING_COMPLETE_STEP } from '../services/onboarding-service.js';

export const OnboardingStepBody = z.object({
  step: z.number().int().min(0).max(ONBOARDING_COMPLETE_STEP),
});
export type OnboardingStepBody = z.infer<typeof OnboardingStepBody>;
