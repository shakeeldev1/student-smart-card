import { OtpPurpose } from '../../auth/enums/otp-purpose.enum';

export interface MailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
}

export interface SendMailOptions {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  attachments?: MailAttachment[];
}

/** Details shared by the admin alert and the payer emails for a payment. */
export interface PaymentNotice {
  /** Name of the account/contact the email is about (the payer). */
  payerName: string;
  payerEmail: string | null;
  applicantNames: string[];
  /** Total fee in PKR. */
  amount: number;
  reference: string | null;
  reason: string | null;
}

export type ApplicationDecision = 'approved' | 'rejected' | 'changes_requested';

/** An applicant-facing outcome of a review (application, registration, etc.). */
export interface ApplicationDecisionNotice {
  name: string;
  /** Lowercase label used in the copy, e.g. "Student Smart Card application". */
  applicationLabel: string;
  decision: ApplicationDecision;
  /** Admin's note: the rejection reason, or what needs changing. */
  reason: string | null;
}

export interface EmailProvider {
  sendOtpEmail(to: string, code: string, purpose: OtpPurpose): Promise<void>;
  sendCardVerificationEmail(
    to: string,
    studentName: string,
    cardNumber: string,
    code: string,
  ): Promise<void>;
  sendStudentSetupEmail(
    to: string,
    studentName: string,
    setupLink: string,
  ): Promise<void>;
  sendAccountSetupEmail(
    to: string,
    name: string,
    roleLabel: string,
    setupLink: string,
    isReset?: boolean,
  ): Promise<void>;
  sendPaymentLinkEmail(
    to: string,
    name: string,
    trackLink: string,
    feeLabel?: string,
  ): Promise<void>;
  sendMail(options: SendMailOptions): Promise<void>;
  sendPaymentProofReceivedToAdmin(notice: PaymentNotice): Promise<void>;
  sendPaymentProofReceivedToPayer(
    to: string,
    notice: PaymentNotice,
  ): Promise<void>;
  sendPaymentConfirmedToPayer(to: string, notice: PaymentNotice): Promise<void>;
  sendPaymentRejectedToPayer(to: string, notice: PaymentNotice): Promise<void>;
  sendApplicationDecisionEmail(
    to: string,
    notice: ApplicationDecisionNotice,
  ): Promise<void>;
}

export const EMAIL_SERVICE = 'EMAIL_SERVICE';
