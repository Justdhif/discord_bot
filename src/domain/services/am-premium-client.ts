export interface AmPremiumSendLinkResult {
  success: boolean;
  message: string;
}

export interface AmPremiumVerifyInput {
  link: string;
  email?: string | null;
}

export interface AmPremiumVerifyResult {
  success: boolean;
  isPremium: boolean;
  message: string;
}

export interface AmPremiumClient {
  sendLink(email: string): Promise<AmPremiumSendLinkResult>;
  verifyLink(input: AmPremiumVerifyInput): Promise<AmPremiumVerifyResult>;
}
